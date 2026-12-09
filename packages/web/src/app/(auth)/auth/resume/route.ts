import { createHash } from 'node:crypto';

import { safeDlabReturnTo } from '@cove/shared';
import { cookies } from 'next/headers';
import type { NextRequest } from 'next/server';

import { authResponse, dlabEnabled } from '@/lib/dlab-sso';
import { getAccount } from '@/lib/orpc-server';
import { isSessionEnded } from '@/lib/session/expired-session';
import {
  RESUME_ATTEMPT_COOKIE,
  SIGN_IN_VIA_COOKIE,
  expiredCookie,
  resumeAttemptCookie,
  returnCookie,
} from '@/lib/session/return-cookie';
import {
  isDocumentRequest,
  pathnameOf,
  resumeTarget,
} from '@/lib/session/resume-path';
import { createClient } from '@/lib/supabase/server';

/**
 * The one way back in after a session ends.
 *
 * Everything that finds a session over — the proxy on a page load, a server
 * read, a browser request — sends the visitor here with the page they were
 * on. This checks that the session really is over, ends it in this browser,
 * remembers the page, and chooses the sign-in: DLab OS for a browser that
 * last signed in through it, the login form for everyone else. Every sign-in
 * completion reads the page back and returns there.
 */
export async function GET(request: NextRequest) {
  // A router fetch (a client navigation, or a prefetched redirect being
  // followed) must not act: it could not follow DLab's cross-origin redirect,
  // and a prefetch must not start a sign-in. A response without a body makes
  // Next's router load this same address as a whole page, which then acts.
  if (!isDocumentRequest(request.headers)) {
    return new Response(null, {
      status: 204,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }

  const target = resumeTarget(request.nextUrl.searchParams.get('to'));
  const jar = await cookies();
  const attempt = attemptKey(target);

  // Only an ended session ends here. This address is also reached while the
  // session is fine — a stale redirect from an old tab, the back button, a
  // link from another site — and while the API cannot answer. Those go back
  // to the page, still signed in. A second visit for the same page within a
  // minute means the page keeps refusing; then sign in again, never loop.
  const session = await sessionState();
  const keptBefore = jar.get(RESUME_ATTEMPT_COOKIE)?.value === `kept.${attempt}`;
  if (session !== 'ended' && !keptBefore) {
    const response = authResponse(target ?? '/');
    response.cookies.set(resumeAttemptCookie(`kept.${attempt}`));
    console.info('[auth-resume]', { via: 'kept', session });
    return response;
  }

  const supabase = await createClient();
  // Local only: the session is already over, and a global sign-out here would
  // end this account's sessions in every other browser too.
  await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);

  const viaDlab = jar.get(SIGN_IN_VIA_COOKIE)?.value === 'dlab' && dlabEnabled();
  const loopBroken = viaDlab && jar.get(RESUME_ATTEMPT_COOKIE)?.value === attempt;
  const dlabReturn = target ? safeDlabReturnTo(pathnameOf(target)) : null;

  const destination = viaDlab && !loopBroken
    ? dlabReturn
      ? `/sso/start?return_to=${encodeURIComponent(dlabReturn)}`
      : '/sso/start'
    : '/login?reason=session';
  const response = authResponse(destination);
  if (target) response.cookies.set(returnCookie(target));
  else response.cookies.set(expiredCookie(returnCookie('')));
  if (viaDlab && !loopBroken) response.cookies.set(resumeAttemptCookie(attempt));

  console.info('[auth-resume]', {
    via: viaDlab && !loopBroken ? 'dlab' : 'login',
    loopBroken,
  });
  return response;
}

/**
 * Whether this browser's session is over, by the API's own check: `auth.me`
 * runs the same token and DLab session checks as every other read, so it
 * agrees with whatever sent the visitor here. 'unknown' when Supabase or the
 * API could not answer.
 */
async function sessionState(): Promise<'alive' | 'ended' | 'unknown'> {
  try {
    await getAccount();
    return 'alive';
  } catch (error) {
    return isSessionEnded(error) ? 'ended' : 'unknown';
  }
}

function attemptKey(target: string | null): string {
  return createHash('sha256').update(target ?? '/').digest('hex').slice(0, 32);
}
