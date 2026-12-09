import { createServerClient, type CookieMethodsServer } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

import { academyLocaleHeaders } from '@/i18n/server/academy-locale-header';
import { publicConfig } from '@/lib/config';
import { withRequestPath } from '@/lib/session/request-path';
import { isResumablePath, resumeHref } from '@/lib/session/resume-path';
import {
  SESSION_RENEWAL_HEADER,
  isAuthSessionGone,
  isSessionRenewal,
  renewalOutcome,
  renewalSafeFetch,
  type RenewalOutcome,
} from '@/lib/supabase/session-state';

type SetAllCookies = Parameters<NonNullable<CookieMethodsServer['setAll']>>;

export async function updateSupabaseSession(request: NextRequest, academySlug: string | null) {
  // What the session renewal wrote: the response carries it to the browser,
  // and `request.cookies` to the render.
  const written: { cookies: SetAllCookies[0]; headers: SetAllCookies[1] } = { cookies: [], headers: {} };
  // What Supabase answered this request's last renewal, if it sent one.
  const renewal: { outcome: RenewalOutcome | null } = { outcome: null };
  const respond = (renewalUnanswered = false) => {
    const forwarded = withRequestPath(
      academyLocaleHeaders(request.headers, academySlug),
      request.nextUrl,
    );
    forwarded.delete(SESSION_RENEWAL_HEADER);
    if (renewalUnanswered) forwarded.set(SESSION_RENEWAL_HEADER, 'unanswered');
    const response = NextResponse.next({ request: { headers: forwarded } });
    for (const { name, value, options } of written.cookies) {
      response.cookies.set(name, value, options);
    }
    for (const [name, value] of Object.entries(written.headers)) {
      response.headers.set(name, value);
    }
    return response;
  };
  const supabase = createServerClient(
    publicConfig.supabaseUrl,
    publicConfig.supabasePublishableKey,
    {
      global: { fetch: recordingRenewal(renewal) },
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookiesToSet, headers) => {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });
          written.cookies.push(...cookiesToSet);
          Object.assign(written.headers, headers);
        },
      },
    },
  );

  const { data, error } = await supabase.auth.getClaims();
  if (!data?.claims && isAuthSessionGone(error)) {
    return signedOutPageLoad(request) ? resumeRedirect(request, respond()) : respond();
  }
  // Signed in, or Supabase could not answer. When it was this request's
  // renewal that went unanswered — whether or not the access token is still
  // valid — the render must not try again.
  return respond(renewal.outcome === 'unanswered');
}

/** `renewalSafeFetch`, noting what each session renewal got back. */
function recordingRenewal(renewal: { outcome: RenewalOutcome | null }): typeof fetch {
  return async (input, init) => {
    if (!isSessionRenewal(input)) return renewalSafeFetch(input, init);
    try {
      const response = await renewalSafeFetch(input, init);
      renewal.outcome = renewalOutcome(response.status);
      return response;
    } catch (error) {
      renewal.outcome = 'unanswered';
      throw error;
    }
  };
}

/**
 * A browser opening a protected page as a whole document.
 *
 * Only a document load. Next hides its router headers from the proxy and
 * presents a client navigation or a prefetch as the page address itself, so
 * the proxy cannot tell those apart; redirecting them would start a sign-in
 * for every link a signed-out page prefetches. They render, and the read
 * helper sends the visitor on when — and only if — they navigate.
 */
function signedOutPageLoad(request: NextRequest): boolean {
  if (request.method !== 'GET') return false;
  if (request.headers.get('sec-fetch-dest') !== 'document') return false;
  return isResumablePath(request.nextUrl.pathname);
}

function resumeRedirect(request: NextRequest, refreshed: NextResponse) {
  const { pathname, search } = request.nextUrl;
  const redirect = NextResponse.redirect(
    new URL(resumeHref(`${pathname}${search}`), publicConfig.siteUrl),
  );
  // A refresh that failed (`refresh_token_not_found`) deletes the auth cookies
  // on `refreshed`; the redirect has to carry those deletions too.
  for (const cookie of refreshed.cookies.getAll()) redirect.cookies.set(cookie);
  redirect.headers.set('Cache-Control', 'private, no-store');
  return redirect;
}
