import { isAuthRetryableFetchError } from '@supabase/supabase-js';

/**
 * Whether Supabase's answer means the session is over, rather than that
 * Supabase did not answer.
 *
 * Over: no session at all, or one Supabase refused (`refresh_token_not_found`,
 * `session_not_found` and its other 4xx answers). Not over: a network failure
 * or a 5xx (auth-js reports both as `AuthRetryableFetchError`), a rate limit
 * (429) or a timeout (408). Those keep the session, and the next request asks
 * again. An error without a status counts as not over, so an unexpected
 * failure never signs anyone out.
 *
 * The proxy, the server's API client and `/auth/resume` share this, so they
 * never disagree about whether to send someone to sign in.
 */
export function isAuthSessionGone(error: unknown): boolean {
  if (!error) return true;
  if (isAuthRetryableFetchError(error)) return false;
  const status = (error as { status?: unknown }).status;
  if (status === 408 || status === 429) return false;
  return typeof status === 'number' && status >= 400 && status < 500;
}

/**
 * Set by the proxy on the request it forwards when it tried to renew the
 * session and Supabase did not answer (`unanswered`).
 *
 * The render then reads the session without renewing it (see
 * `createSessionReader`): the access token if it is still valid, or a 503 once
 * it has expired. A second renewal would wait out auth-js's retries again
 * (about 25 seconds), send more requests to a Supabase that is already failing
 * them, and, if it succeeded, rotate a refresh token that a server component
 * cannot store. The proxy removes any value a client sends.
 */
export const SESSION_RENEWAL_HEADER = 'x-cove-session-renewal';

/** What a session renewal got back from Supabase. */
export type RenewalOutcome = 'renewed' | 'refused' | 'unanswered';

/**
 * `fetch` for Supabase clients that hold a user's session: a session renewal
 * that meets a rate limit (429), a timeout (408) or any server error is
 * reported as a 503.
 *
 * auth-js keeps a session through a network failure and through the 5xx
 * statuses it lists as retryable (500-504, 520-530), and tries the renewal
 * again. It reads every other failure as Supabase refusing the session, 507
 * and 429 included, and deletes the session once its access token has
 * expired. None of those refuse anything: many students behind one school
 * address renewing at once can meet Supabase's per-address limit, and each
 * would be signed out. Only the renewal is changed; a 429 on sign-in or
 * anything else stays as it is.
 */
export const renewalSafeFetch: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  if (!unanswered(response.status) || response.status === 503) return response;
  if (!isSessionRenewal(input)) return response;
  return new Response(response.body, {
    status: 503,
    statusText: 'Session renewal deferred',
    headers: response.headers,
  });
};

/**
 * `fetch` that answers a session renewal itself, without sending it: for a
 * request whose renewal the proxy could not get answered.
 *
 * The answer is a 429, which auth-js does not retry. With a still-valid
 * access token it keeps the session and returns it; with an expired one it
 * returns no session and the 429, which `isAuthSessionGone` reads as "not
 * over". Its attempt to delete the expired session must be ignored by the
 * client's cookie writer (see `createSessionReader`).
 */
export const deferredRenewalFetch: typeof fetch = async (input, init) => {
  if (!isSessionRenewal(input)) return fetch(input, init);
  return Response.json(
    { code: 'over_request_rate_limit', msg: 'Session renewal deferred to the next request' },
    { status: 429 },
  );
};

/** How a renewal response reads: renewed, refused by Supabase, or not answered. */
export function renewalOutcome(status: number): RenewalOutcome {
  if (status >= 200 && status < 300) return 'renewed';
  return unanswered(status) ? 'unanswered' : 'refused';
}

function unanswered(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

export function isSessionRenewal(input: RequestInfo | URL): boolean {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const url = new URL(raw);
  return url.pathname.endsWith('/auth/v1/token') && url.searchParams.get('grant_type') === 'refresh_token';
}
