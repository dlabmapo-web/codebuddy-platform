import { resumeHref } from './resume-path';

/**
 * Leave a page whose session has ended, once, for the way back in.
 *
 * Separate from `isSessionEnded` because the two are different kinds of thing:
 * one is a question about an error, the other moves the browser. Keeping the
 * predicate free of that is what lets it be tested as the pure function it is.
 *
 * `/auth/resume` ends the dead session in this browser only, remembers this
 * page and sends the reader to the right sign-in: DLab OS when that is how this
 * browser signed in, the login form otherwise. It used to call `logoutAction`,
 * whose global sign-out ended the account's sessions in every other browser.
 *
 * `ending` is never cleared. A page in flight usually has several requests
 * running, and a lapsed session fails all of them within the same tick;
 * without the flag the reader gets a handful of concurrent redirects racing.
 * The document is being replaced, so there is nothing to reset it for.
 */
let ending = false;

export async function endSession(): Promise<void> {
  if (ending) return;
  ending = true;
  window.location.assign(
    resumeHref(`${window.location.pathname}${window.location.search}`),
  );
}
