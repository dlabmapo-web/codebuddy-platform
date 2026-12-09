import type { AuthMeResponse } from '@cove/shared';
import { cookies } from 'next/headers';

import { returnPathAllowed, resumeTarget } from './resume-path';

/** The page a signed-out visitor opened, kept while they sign in. */
export const RETURN_COOKIE = 'cove_return_to';
/** Set by a DLab OS sign-in, so an ended session goes back through DLab. */
export const SIGN_IN_VIA_COOKIE = 'cove_sign_in_via';
/** The last automatic DLab resume; a second one for the same page stops. */
export const RESUME_ATTEMPT_COOKIE = 'cove_resume_attempt';

const secure = () => process.env.NODE_ENV === 'production';

export function returnCookie(path: string) {
  return {
    name: RETURN_COOKIE,
    value: path,
    httpOnly: true,
    secure: secure(),
    sameSite: 'lax' as const,
    path: '/',
    maxAge: 15 * 60,
  };
}

export function signInViaDlabCookie() {
  return {
    name: SIGN_IN_VIA_COOKIE,
    value: 'dlab',
    httpOnly: true,
    secure: secure(),
    sameSite: 'lax' as const,
    path: '/',
    maxAge: 180 * 24 * 60 * 60,
  };
}

export function resumeAttemptCookie(value: string) {
  return {
    name: RESUME_ATTEMPT_COOKIE,
    value,
    httpOnly: true,
    secure: secure(),
    sameSite: 'lax' as const,
    path: '/',
    maxAge: 60,
  };
}

/**
 * A cookie's deletion, for a route handler's response.
 *
 * `Max-Age=0` alone does not survive: when the route also writes through
 * `cookies()` (the Supabase client does), Next parses the response's
 * Set-Cookie headers again and drops falsy attributes, so the deletion turns
 * into an empty session cookie. An `Expires` in the past survives that.
 */
export function expiredCookie<T extends { name: string }>(cookie: T) {
  return { ...cookie, value: '', maxAge: 0, expires: new Date(0) };
}

/** The stored return path, validated again: a cookie is still input. */
export async function storedReturnPath(): Promise<string | null> {
  return resumeTarget((await cookies()).get(RETURN_COOKIE)?.value);
}

/**
 * Where a just-signed-in account goes back to, or null for its usual home.
 *
 * The cookie is consumed either way, so a path refused once is not offered to
 * the next sign-in in this browser.
 */
export async function consumeReturnPath(
  account: Pick<AuthMeResponse, 'user'>,
): Promise<string | null> {
  const jar = await cookies();
  const path = resumeTarget(jar.get(RETURN_COOKIE)?.value);
  if (jar.has(RETURN_COOKIE)) jar.delete(RETURN_COOKIE);
  return path && returnPathAllowed(path, account) ? path : null;
}

/** The sign-in hints an explicit sign-out must not leave behind. */
export async function clearSignInHints(): Promise<void> {
  const jar = await cookies();
  for (const name of [RETURN_COOKIE, SIGN_IN_VIA_COOKIE, RESUME_ATTEMPT_COOKIE]) {
    if (jar.has(name)) jar.delete(name);
  }
}
