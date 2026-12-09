import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import type { ContractRouterClient } from '@orpc/contract';
import type { AppContract, AuthMeResponse } from '@cove/shared';
import { cookies, headers } from 'next/headers';
import { cache } from 'react';

import { ApiError } from '@/lib/api-errors';
import { publicConfig } from '@/lib/config';
import { createClient, createSessionReader } from '@/lib/supabase/server';
import { SESSION_RENEWAL_HEADER, isAuthSessionGone } from '@/lib/supabase/session-state';

export function createServerORPCClient(
  accessToken?: string,
  forwardedClientAddress?: string,
  forwardViewRole = true,
): ContractRouterClient<AppContract> {
  const link = new RPCLink({
    // Server renders can call the API on the private container network. Keep
    // this runtime-only setting out of publicConfig and browser bundles.
    url: process.env.INTERNAL_API_RPC_URL?.trim() || publicConfig.apiUrl,
    headers: async () => {
      const headers: Record<string, string> = {};
      const token = accessToken ?? await getSessionAccessToken();
      if (token) headers.Authorization = `Bearer ${token}`;
      // Which academy role a platform operator is viewing as. Console-owned
      // administration opts out below; academy-owned diagnostic routes keep
      // forwarding it so server render and browser refetch agree.
      if (forwardViewRole) {
        const viewRole = (await cookies()).get('cove_view_role')?.value;
        if (viewRole) headers['X-Cove-View-Role'] = viewRole;
      }

      const bffSecret = process.env.BFF_SHARED_SECRET;
      if (bffSecret) {
        headers['X-Cove-Bff-Secret'] = bffSecret;
        if (forwardedClientAddress) {
          headers['X-Cove-Client-Ip'] = forwardedClientAddress;
        }
      }
      return headers;
    },
  });
  return createORPCClient(link);
}

/**
 * The console's API client.
 *
 * Console-owned academy editors use the platform Manager permission set and
 * must be independent of a role-view cookie left by an earlier diagnostic.
 */
export function createPlatformServerORPCClient(): ContractRouterClient<AppContract> {
  return createServerORPCClient(undefined, undefined, false);
}

/**
 * The signed-in account, fetched once per request.
 *
 * `auth.me` is the most-called endpoint in the app and, before this, only one
 * of its callers was memoised. Rendering a single studio page asked for the
 * same account three times over three separate round trips — the academy
 * layout, the page, and the shell each fetching it — mostly in sequence, on the
 * critical path of every navigation. `cache` collapses them: the first caller
 * in a request pays, every later one gets the same promise.
 *
 * The session token is read here and handed to the client, rather than left
 * for the link to resolve lazily. A layout and a page render in parallel, and
 * resolving the token inside the link can lose the request context — which
 * fails *open*, sending an unauthenticated call that answers as though nobody
 * were signed in. The academy layout worked around that locally; this is the
 * same fix in the one place every caller shares.
 *
 * Throws when there is no session, so a caller that treats an unreadable
 * account as signed-out keeps its existing `try`/`catch` or `.catch(() => null)`.
 * That error carries `AUTHENTICATION_REQUIRED`, the code the API gives a
 * request without a token, so a caller that must tell "signed out" from "the
 * check failed" can ask `isExplicitAccessDeniedError` about either.
 */
/**
 * An academy's feature switches, fetched once per request.
 *
 * The studio frame reads them to draw its navigation, and the settings pages
 * read them again for their own decisions; within one render that was the
 * same API call twice. A failure reaches every caller, each of which keeps
 * its own fallback.
 */
export const getAcademyFeatures = cache((academyId: string) =>
  createServerORPCClient().academyFeatures.list({ academyId }),
);

export const getAccount = cache(async (): Promise<AuthMeResponse> => {
  const token = await getSessionAccessToken();
  if (!token) {
    throw new ApiError('No authenticated session', 401, [], 'AUTHENTICATION_REQUIRED');
  }
  return createServerORPCClient(token).auth.me({});
});

/**
 * This request's access token, or null when nobody is signed in.
 *
 * Throws when Supabase could not answer while renewing the session (a 5xx, a
 * rate limit, a network failure). Going on without the token would have the
 * API answer "authentication required", which reads as a session that ended
 * and sends the person to sign in again over a passing outage. The error is a
 * 503 without a code, which the route-read helper passes to the error page
 * and its Try again.
 *
 * When the proxy's renewal for this request went unanswered, the session is
 * read without renewing it again (see `SESSION_RENEWAL_HEADER`): a token that
 * is still valid is used, an expired one is that 503. Otherwise it is read
 * once per request: every API read of a page asks for it, and each new
 * Supabase client renews an expired session by itself, retrying a failed
 * renewal for up to 25 seconds.
 *
 * Every server read that sends the session to the API takes its token from
 * here, so none of them renews behind the proxy's back.
 */
export const getSessionAccessToken = cache(async (): Promise<string | null> => {
  const unanswered = (await headers()).get(SESSION_RENEWAL_HEADER) === 'unanswered';
  const supabase = unanswered ? await createSessionReader() : await createClient();
  const { data, error } = await supabase.auth.getSession();
  if (data.session?.access_token) return data.session.access_token;
  if (error && !isAuthSessionGone(error)) {
    throw new ApiError('The session could not be renewed', 503);
  }
  return null;
});
