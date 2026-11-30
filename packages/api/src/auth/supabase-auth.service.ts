import { DlabPolicyService } from "../integrations/dlab/dlab-policy.service.js";
import { DlabError } from "../integrations/dlab/dlab-error.js";

import { HttpStatus, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  isPlaceholderAddress,
  parseUsername,
  type JoinRequestKind,
} from "@cove/shared";

import { AppException } from "../common/app-exception.js";
import type { ApiEnvironment } from "../config/env.schema.js";
import type { SupabaseIdentity } from "./auth.types.js";
import type { DlabEligibilityRead } from '../integrations/dlab/dlab-eligibility-read.js';

export type PasswordIdentityStatus = "present" | "absent" | "unavailable";

@Injectable()
export class SupabaseAuthService {
  private readonly client: SupabaseClient;
  private readonly authUrl: string;
  private readonly authKey: string;

  constructor(config: ConfigService<ApiEnvironment, true>, private readonly dlab?: DlabPolicyService) {
    this.authUrl = config.get("SUPABASE_URL", { infer: true }).replace(/\/$/, "") + "/auth/v1";
    this.authKey = config.get("SUPABASE_SECRET_KEY", { infer: true });
    this.client = createClient(
      config.get("SUPABASE_URL", { infer: true }),
      config.get("SUPABASE_SECRET_KEY", { infer: true }),
      { auth: { autoRefreshToken: false, persistSession: false } },
    );
  }

  /** User-scoped provider requests: never use admin.updateUserById for email,
   * which would skip ownership confirmation. Never share a mutable session. */
  private async updateIdentity(token: string, path: string, method: string, body?: object) {
    let response: Response;
    try {
      response = await fetch(`${this.authUrl}${path}`, {
        method,
        headers: { apikey: this.authKey, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new AppException("PROFILE_SECURITY_CHANGE_FAILED", HttpStatus.BAD_GATEWAY);
    }
    if (!response.ok) {
      if (response.status === 429) throw new AppException("RATE_LIMITED", HttpStatus.TOO_MANY_REQUESTS);
      throw new AppException("PROFILE_SECURITY_CHANGE_FAILED", HttpStatus.BAD_GATEWAY);
    }
  }

  async requestEmailChange(token: string, email: string): Promise<void> {
    if (this.dlab) await this.assertLocalIdentity((await this.verifyAccessToken(token)).authUserId);
    await this.updateIdentity(token, "/user", "PUT", { email });
  }

  async unlinkProvider(token: string, authUserId: string, provider: string): Promise<void> {
    await this.assertLocalIdentity(authUserId);
    const { data, error } = await this.client.auth.getUser(token);
    if (error || !data.user || data.user.id !== authUserId) {
      throw new AppException("TOKEN_INVALID", HttpStatus.UNAUTHORIZED);
    }
    const identities = data.user.identities ?? [];
    const identity = identities.find((item) => item.provider === provider && item.provider !== "email");
    if (!identity || identities.length < 2) {
      throw new AppException("PROFILE_LAST_IDENTITY_REQUIRED", HttpStatus.CONFLICT);
    }
    // Supabase independently enforces ownership and the last-identity guard,
    // including concurrent unlink attempts from another browser tab.
    await this.updateIdentity(token, `/user/identities/${encodeURIComponent(identity.identity_id)}`, "DELETE");
  }

  async verifyAccessToken(token: string): Promise<SupabaseIdentity> {
    const identity = await this.verifyTokenClaims(token);
    try { await this.dlab?.assertSession(identity); }
    catch (error) {
      if (!(error instanceof DlabError)) throw error;
      if (error.getStatus() === 401) throw new AppException('TOKEN_INVALID', HttpStatus.UNAUTHORIZED);
      if (error.getStatus() === 403) throw new AppException('USER_SUSPENDED', HttpStatus.FORBIDDEN);
      throw new AppException('STUDENT_SESSION_UNAVAILABLE', HttpStatus.SERVICE_UNAVAILABLE);
    }
    return identity;
  }

  /** `authUserId` (the token's own account) limits change notices to ones
   * about this account or about everyone; the periodic check is unchanged. */
  watchAccessToken(token: string | (() => string), invalid: () => void, authUserId?: string): () => void {
    const current = typeof token === 'string' ? () => token : token;
    let stopped = false;
    const check = () => {
      const checked = current();
      void this.verifyAccessToken(checked).catch(() => {
        if (stopped) return;
        if (current() === checked) invalid();
        else check(); // A policy change can race a successful token rotation.
      });
    };
    const unwatch = this.dlab?.watch(check, authUserId);
    const timer = setInterval(check, 10_000);
    timer.unref();
    return () => { stopped = true; clearInterval(timer); unwatch?.(); };
  }

  async dlabAcademyIds(authUserId: string): Promise<string[] | null> {
    const allowed = await this.dlab?.eligible(authUserId);
    return allowed ? allowed.bindings.map(b => b.membership.academyId) : null;
  }
  /** The same answer for DLAB facts an account read already embedded. */
  dlabAcademyIdsFrom(read: DlabEligibilityRead | null): string[] | null {
    const allowed = this.dlab?.decide(read);
    return allowed ? allowed.bindings.map(b => b.membership.academyId) : null;
  }
  async isDlabManaged(authUserId: string) { return Boolean(await this.dlab?.managed(authUserId)); }
  async assertLocalIdentity(authUserId: string) { await this.dlab?.forbidMutation(authUserId); }

  /** Only the trusted activation endpoint may use claims without session activation. */
  async verifyTokenClaims(token: string): Promise<SupabaseIdentity> {
    const { data, error } = await this.client.auth.getClaims(token);
    const claims = data?.claims;

    if (error || !claims || typeof claims.sub !== "string") {
      throw new AppException("TOKEN_INVALID", HttpStatus.UNAUTHORIZED);
    }

    const metadata = isRecord(claims.user_metadata)
      ? claims.user_metadata
      : {};
    const appMetadata = isRecord(claims.app_metadata)
      ? claims.app_metadata
      : {};
    const email = typeof claims.email === "string"
      ? claims.email.trim().toLowerCase()
      : null;
    const emailVerified = claims.email_verified === true ||
      metadata.email_verified === true ||
      metadata.email_confirmed === true;

    return {
      authUserId: claims.sub,
      sessionId: firstUuid(claims.session_id),
      accessTokenExpiresAt: claims.exp * 1000,
      email,
      // Decided here, from the address itself, so no caller has to know what a
      // generated address looks like in order to avoid displaying one.
      emailIsPlaceholder: isPlaceholderAddress(email),
      emailVerified: email !== null && emailVerified,
      // User metadata is client-writable, so this is untrusted input and is
      // revalidated here rather than trusted as a stored value.
      username: parseUsername(metadata.username),
      displayName: firstString(metadata.full_name, metadata.name),
      avatarUrl: firstUrl(metadata.avatar_url, metadata.picture),
      provider: firstString(appMetadata.provider),
      requestedAcademyId: firstUuid(metadata.requested_academy_id),
      requestedKind: parseRequestedKind(metadata.requested_kind),
    };
  }

  /**
   * Creates a confirmed password identity for an account with no email.
   *
   * `email_confirm: true` is not a trick. There is nothing to confirm — the
   * address is generated and resolves nowhere — and an unconfirmed identity
   * would make `emailVerified` false in every token, which makes
   * `ensureSignupRequest` skip the academy join request and strands the
   * student on `/welcome` with no way forward.
   *
   * Metadata carries the same three keys the browser signup writes, so
   * `bootstrap` claims the username and creates the join request through
   * exactly the path it already uses.
   */
  async createStudentUser(input: {
    email: string;
    password: string;
    username: string;
    displayName: string;
    requestedAcademyId: string;
  }): Promise<{ authUserId: string }> {
    const { data, error } = await this.client.auth.admin.createUser({
      email: input.email,
      password: input.password,
      email_confirm: true,
      user_metadata: {
        username: input.username,
        full_name: input.displayName,
        requested_academy_id: input.requestedAcademyId,
        // A student account is created by the API rather than by the browser,
        // so the kind is stated here rather than read from a form.
        requested_kind: "STUDENT",
      },
    });
    if (error || !data?.user) {
      throw new AppException("SIGNUP_STUDENT_FAILED", HttpStatus.BAD_GATEWAY);
    }
    return { authUserId: data.user.id };
  }

  async createDlabUser(id: string, email: string, name: string): Promise<void> {
    const found = await this.client.auth.admin.getUserById(id);
    if (found.data?.user) {
      if (found.data.user.id !== id || found.data.user.email !== email || found.data.user.app_metadata?.dlab_managed !== true) throw new DlabError('identity_conflict', 409);
      return;
    }
    if (found.error && found.error.status !== 404 && found.error.code !== 'user_not_found') throw new DlabError('auth_provider_unavailable', 503);
    const { data, error } = await this.client.auth.admin.createUser({ id, email, email_confirm: true, app_metadata: { dlab_managed: true }, user_metadata: { full_name: name } });
    if (error || data.user?.id !== id) throw new DlabError('auth_provisioning_failed', 503);
  }

  async dlabTokenHash(authUserId: string, email: string): Promise<string> {
    const { data, error } = await this.client.auth.admin.generateLink({ type: 'magiclink', email });
    if (error || data.user?.id !== authUserId || !data.properties?.hashed_token) throw new DlabError('session_bridge_failed', 503);
    return data.properties.hashed_token;
  }

  /**
   * Removes an auth identity.
   *
   * Only ever called to undo a `createStudentUser` whose Cove-side transaction
   * failed. A Supabase identity with no Cove row is the orphan state that
   * leaves somebody authenticated with nowhere to land and unable to sign up
   * again, and this is the one moment it can still be avoided.
   */
  async deleteUser(authUserId: string): Promise<void> {
    await this.client.auth.admin.deleteUser(authUserId);
  }

  /**
   * Sets a new password on an account, as a manager issuing one to a student.
   *
   * Deliberately does not revoke the account's existing sessions. A child
   * working through a problem should not be thrown out of it because an office
   * computer clicked a button; the new password is for the next sign-in.
   */
  async setPassword(authUserId: string, password: string): Promise<void> {
    await this.assertLocalIdentity(authUserId);
    const { error } = await this.client.auth.admin.updateUserById(authUserId, {
      password,
    });
    // Supabase's own policy refusing the value — too weak, too common. Now
    // that a manager chooses the password, this is the refusal they will
    // actually meet, and "passwords can only be issued to students" would
    // send them looking for a permissions problem that is not there.
    if (error && (error.code === "weak_password" || error.status === 422)) {
      throw new AppException(
        "STUDENT_PASSWORD_REJECTED",
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    if (error) {
      throw new AppException(
        "STUDENT_CREDENTIAL_TARGET_INVALID",
        HttpStatus.BAD_GATEWAY,
      );
    }
  }

  /**
   * What sign-in methods this account actually has.
   *
   * Read from Supabase rather than inferred in the browser: an OAuth-only
   * account has no password to change, and My Page must not render a form
   * that fails only after the person has typed a new password twice.
   *
   * A failure here is reported as "no identities known" rather than thrown.
   * The security section degrades to read-only status; the rest of My Page has
   * nothing to do with Supabase and must still load.
   */
  async describeIdentities(
    authUserId: string,
  ): Promise<{ providers: string[]; hasPasswordIdentity: boolean }> {
    const empty = { providers: [], hasPasswordIdentity: false };
    if (await this.isDlabManaged(authUserId)) return { providers: ["dlab"], hasPasswordIdentity: false };
    try {
      const { data, error } = await this.client.auth.admin.getUserById(
        authUserId,
      );
      if (error || !data?.user) return empty;
      const providers = (data.user.identities ?? [])
        .map((identity) => identity.provider)
        .filter((provider): provider is string => Boolean(provider));
      return {
        providers: providers.filter((provider) => provider !== "email"),
        hasPasswordIdentity: providers.includes("email"),
      };
    } catch {
      return empty;
    }
  }

  /**
   * Whether an auth user can recover an email/password credential.
   *
   * Unlike `describeIdentities`, this preserves provider unavailability. My
   * Page may safely degrade to read-only identity copy, but password recovery
   * must alert when an outage would silently suppress every legitimate email.
   */
  async passwordIdentityStatus(
    authUserId: string,
  ): Promise<PasswordIdentityStatus> {
    if (await this.isDlabManaged(authUserId)) return "absent";
    try {
      const { data, error } = await this.client.auth.admin.getUserById(
        authUserId,
      );
      if (error) {
        return error.status === 404 || error.code === "user_not_found"
          ? "absent"
          : "unavailable";
      }
      if (!data?.user) return "unavailable";
      return (data.user.identities ?? []).some(
        (identity) => identity.provider === "email",
      )
        ? "present"
        : "absent";
    } catch {
      return "unavailable";
    }
  }

  /**
   * Asks Supabase to send a recovery email, and reports only whether the call
   * itself completed.
   *
   * The caller passes a real address for an account that can recover and a
   * synthetic one for every other case, so this must behave identically for
   * both: no branch here may depend on whether the address belongs to anyone.
   * The client is the secret-key client, which neither persists nor refreshes
   * a session, so the requester's browser gains no PKCE state from a recovery
   * request.
   */
  async sendPasswordRecoveryEmail(
    email: string,
    redirectTo: string,
    captchaToken?: string,
  ): Promise<{ delivered: boolean }> {
    try {
      const { error } = await this.client.auth.resetPasswordForEmail(email, {
        redirectTo,
        ...(captchaToken ? { captchaToken } : {}),
      });
      return { delivered: !error };
    } catch {
      return { delivered: false };
    }
  }
}

/**
 * The Student/Staff choice, from client-writable metadata.
 *
 * Anything that is not one of the two answers becomes null, which the caller
 * reads as STUDENT — the narrower shape. Nothing downstream is authorized by
 * this, so an unrecognised value costs an applicant nothing but the wrong
 * empty navigation.
 */
function parseRequestedKind(value: unknown): JoinRequestKind | null {
  return value === "STUDENT" || value === "STAFF" ? value : null;
}

function firstUuid(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(value)
    ? value.toLowerCase()
    : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function firstUrl(...values: unknown[]): string | null {
  const value = firstString(...values);
  if (!value) return null;
  try {
    return new URL(value).toString();
  } catch {
    return null;
  }
}
