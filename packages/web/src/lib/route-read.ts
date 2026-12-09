import { headers } from 'next/headers';
import {
  notFound,
  redirect,
  RedirectType,
  unstable_rethrow,
} from 'next/navigation';

import { isExplicitAccessDeniedError, toApiError } from '@/lib/api-errors';
import { isSessionEnded } from '@/lib/session/expired-session';
import { requestPathHeader } from '@/lib/session/request-path';
import { resumeHref } from '@/lib/session/resume-path';

/** The page this render is for, from the proxy; null outside a proxied route. */
export async function currentPath(): Promise<string | null> {
  return (await headers()).get(requestPathHeader);
}

/**
 * What a failed server read means for the page. Never returns.
 *
 * - The session has ended: sign in again and come back here.
 * - The API refused this account, or says the thing does not exist: 404.
 * - The API rejected the request as malformed (HTTP 400): the URL is wrong,
 *   because a page read is built from its route parameters. 404.
 * - Anything else (a rate limit, a timeout, an API restart) is a failure, not
 *   an answer, and goes to the error boundary, whose Try again reads again.
 *
 * "Page not found" used to be the answer to every one of these, which told
 * members their academy did not exist whenever a check failed.
 */
export async function refuse(error: unknown): Promise<never> {
  // `redirect()` and `notFound()` raised inside the read are answers already.
  unstable_rethrow(error);
  await resumeIfSessionEnded(error);
  if (isAbsent(error)) notFound();
  const { code, status } = toApiError(error);
  console.error('[route-read] read failed', { code, status });
  throw error;
}

/**
 * Sends the reader to sign in again, and back to this page, when `error` says
 * the session has ended; otherwise returns and the page handles the error.
 *
 * For a page that keeps its own answer to a failed read — a "no access" or
 * "load failed" state, its own 404 — rather than handing the error to
 * `refuse`. Call it first in the catch: the API answers an ended session with
 * the same codes it uses to refuse access (`AUTHENTICATION_REQUIRED`,
 * `TOKEN_INVALID`), and a session that ends while the page loads would
 * otherwise read as "you may not see this".
 */
export async function resumeIfSessionEnded(error: unknown): Promise<void> {
  if (isSessionEnded(error)) {
    redirect(resumeHref(await currentPath()), RedirectType.replace);
  }
}

/** `await read`, answering a failure with `refuse`. */
export async function readOrRefuse<T>(read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch (error) {
    return refuse(error);
  }
}

/**
 * `await read`, or null when the API answers that the thing is not there.
 *
 * For a page that does something of its own with an absence — follows an
 * exercise that moved, tries the next source — before it gives up with 404.
 * The session ending and every failure are still handled by `refuse`.
 */
export async function readOrAbsent<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (error) {
    unstable_rethrow(error);
    if (!isSessionEnded(error) && isAbsent(error)) return null;
    return refuse(error);
  }
}

/**
 * An answer that the page is not there for this account: 404.
 *
 * - a refusal the API named (`isExplicitAccessDeniedError`)
 * - any 403 or 404 that carries the API's own error code, such as
 *   `SUPPORT_GRANT_NOT_FOUND`: the API decided, nothing failed on the way
 * - a request it rejected as malformed (400), built from a wrong URL
 *
 * An untyped 403 or 404 is not counted: a proxy or a restarting API answers
 * those too, and calling that "not found" is the bug this file exists to end.
 */
function isAbsent(error: unknown): boolean {
  if (isExplicitAccessDeniedError(error)) return true;
  const { code, status } = toApiError(error);
  return status === 400 || (code !== null && (status === 403 || status === 404));
}
