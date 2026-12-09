# No false "Page not found" in Cove Studio

**Date:** 2026-12-09 (Asia/Seoul)

**Status:** Proposed, awaiting review. Section 4 and the Studio part of
section 6 are already on branch `fix/v2-academy-refresh-not-found` (commits
`7411f765` and `1bd3e082`, not pushed).

## Decision

"Page not found" means one thing: the page does not exist, or the API refused
this account explicitly. The rest of the design follows from that:

- A signed-out visitor is sent to sign in, then returned to the page they
  opened.
- A failed check (a rate limit, timeout, restart or server fault) shows the
  error page, and its **Try again** works.
- Signing out ends the session in the current browser only.

Each rule is enforced once, in one of three places:

- the proxy
- one shared helper for server reads
- the sign-in and sign-out actions

No rule lives in a page. The design covers password, social and DLab OS
sign-in, every academy role, and platform admins.

## Evidence

| Observation | Result |
| --- | --- |
| Local production build, Manager, Courses page refreshed quickly | The 7th load showed "Page not found". Each load sends 24 prefetch requests, and each server render, prefetches included, calls the account check (`auth.me`) once. `auth.me` allows 60 calls per user per minute. |
| Same build with section 4 | 13 loads in 14 s, none failed. With only the web half, the 7th load showed the error page instead, and Try again recovered it after the rate-limit window. |
| Production, 2026-12-09 10:27 KST | A problem that had opened earlier answered HTTP 200 with "Page not found", and so did the academy home and Courses. `/` redirected to `/login`: the browser had been signed out. |
| Supabase Auth logs, 09:29–10:29 KST | Three `refresh_token_not_found` failures, at 09:41, 10:03 and 10:25. Ten `logout` events, between 10:02 and 10:20. Two of the failures came less than six minutes after a sign-out. |
| Supabase session settings | Single session per user is off. There is no session time-box and no inactivity timeout. Access tokens last 3,600 s. Refresh-token reuse detection is on, with a 10 s reuse interval. Supabase itself does not end these sessions. |
| `logoutAction` ([actions.ts](../../../packages/web/src/app/(auth)/actions.ts)) | Calls `supabase.auth.signOut()`. auth-js 2.110.8 defaults that call to `scope: 'global'`, which ends every session of the account in every browser. Other browsers keep working until their access token expires, up to an hour later, and then their refresh fails. That is why the failures look random. |
| `endSession()` ([end-session.ts](../../../packages/web/src/lib/session/end-session.ts)) | When a browser request finds the session ended, it calls the same `logoutAction`, so it also signs out globally. |
| Academy guard ([academy-route.ts](../../../packages/web/src/lib/academy-route.ts)) | A signed-out visitor and a failed account check both end in `notFound()`. |
| DLab sessions ([dlab-policy.service.ts](../../../packages/api/src/integrations/dlab/dlab-policy.service.ts)) | Every authenticated call checks the Redis record `cove:dlab:session:<id>`, which has a 30-day TTL. If the record is missing or the directory generation has changed, the API answers `TOKEN_INVALID`, and today the page shows "Page not found". Production Redis persists data (AOF on a volume, `noeviction`), so a deploy does not end DLab sessions. |
| Code audit | About 25 server reads treat every error as `null` and then call `notFound()`. Section 3 lists them. |

**In scope:**

- the academy guard and the reads behind it
- every `notFound()` reached from a catch-all
- the session-ended path for password, social and DLab users
- sign-out scope
- error-page retry
- the `auth.me` budget

**Out of scope:**

- a "sign out of all devices" control
- signing out of DLab OS itself
- the content-rendering issue seen on 2026-12-09: a stray `**`, and a first
  paint that briefly left out part of a problem statement
- the PostgREST log noise

## Alternatives considered

| Option | Decision |
| --- | --- |
| One rule, enforced in the proxy, one read helper and the auth actions | **Recommended.** No page carries its own copy of the fix, so the next new page cannot bring the bug back. |
| Patch the pages that have been reported | Rejected. About 25 sites share the pattern, and new pages copy it. |
| A smarter not-found page that re-checks and retries | Rejected. It hides the cause, returns the wrong outcome, and still cannot tell a failed check from a missing page. |

## Design

### 1. The rule

A server render that reads data for a page ends in exactly one of three ways:

| What happened | Outcome |
| --- | --- |
| A malformed route parameter (for example, an id that is not a UUID, which the API rejects with HTTP 400), an explicit API refusal or absence (`isExplicitAccessDeniedError` in [api-errors.ts](../../../packages/web/src/lib/api-errors.ts)), or any other 403 or 404 that carries an API error code | `notFound()` |
| The session has ended (`isSessionEnded` in [expired-session.ts](../../../packages/web/src/lib/session/expired-session.ts): HTTP 401 with `AUTHENTICATION_REQUIRED`, `TOKEN_INVALID` or `STUDENT_SESSION_EXPIRED`) | Redirect to `/auth/resume?to=<this path>` (section 2) |
| Anything else: 429, 5xx, a network failure, a timeout, `STUDENT_SESSION_UNAVAILABLE` | Rethrow to the nearest error boundary |

Role gates computed from an identity the guard has already resolved, such as
`if (!canManageAcademySettings(roles)) notFound()`, count as refusals and stay
as they are. A signed-in non-admin still gets 404 on `/admin`.

### 2. Session ended: one way back in

#### Protected paths

The rule covers these paths:

- `/academy/<slug>` and below
- `/admin` and below
- `/account`
- `/studio/academies/<academyId>` and below (the legacy redirector)

#### `GET /auth/resume?to=<path>`

This is a new route handler, `src/app/(auth)/auth/resume/route.ts`, and the
only place that decides how a person signs in again.

**Top-level document loads only.** The handler acts only when the browser
loads it as a page (`Sec-Fetch-Dest: document`; when a client sends no Fetch
Metadata headers, it acts when the `RSC` header is absent). Any other request
gets **204** and has no side effects. Next's router answers a response without
a body by loading the same URL as a full page (`fetch-server-response.js`).
So when a client navigation or a prefetched redirect reaches this URL, the
work happens exactly once, on that full load. Without this rule, a router
fetch could start a DLab redirect that the browser then blocks as
cross-origin.

On a document load, the handler does five things in order:

1. **Validate `to`.**
   - It must be one of the protected paths.
   - It must pass the `safeReturnPath` checks in
     [resume-path.ts](../../../packages/web/src/lib/session/resume-path.ts):
     it starts with a single `/`, has no backslashes and no control
     characters.
   - `safeReturnPath` gains a `keepQuery` option, so `?classId=` survives. The
     limit for this use is 1,024 characters. A `#` fragment is dropped.
     `ResumePrompt` keeps calling the helper without the option.
   - Anything else becomes "no path".
2. **Check that the session is over.** This address is also reached while
   the session is fine: a stale redirect from an old tab, the back button, a
   link from another site, or a moment when Supabase or the API cannot
   answer. The handler asks `auth.me` (`getAccount`), which runs the same
   token and DLab session checks as every other read. Unless the answer is
   "session ended" (section 1), the person goes back to `to`, or `/`, still
   signed in, and the handler sets `cove_resume_attempt=kept.<hash of the
   path>` for 60 s. A second visit for the same path within that minute means
   the page keeps sending them here, so it goes on to sign in again instead of
   looping.
3. **End the dead session locally.** Call `signOut({ scope: 'local' })` and
   ignore its errors, so stale auth cookies cannot leave the browser half
   signed in.
4. **Remember the path.** Store it in the cookie `cove_return_to`: HttpOnly,
   Secure, SameSite=Lax, `Path=/`, 15 minutes. A route handler deletes it
   with an `Expires` in the past as well as `Max-Age=0` (`expiredCookie`):
   when the route also writes through `cookies()`, Next rewrites its
   Set-Cookie headers and drops `Max-Age=0`, which would leave an empty
   session cookie.
5. **Choose the sign-in.** Go to DLab only when all of these hold:
   - the browser holds `cove_sign_in_via=dlab`
   - `DLAB_SSO_ENABLED` is on
   - no resume for this path started in the last 60 s

   In that case, set `cove_resume_attempt` (60 s, holding a hash of the path)
   and redirect to `/sso/start`. Add `?return_to=<pathname>` only for an
   `/academy/` path, because DLab's `return_to` accepts nothing else (see
   "DLab sign-in" below). Everyone else goes to `/login?reason=session`.

`cove_resume_attempt` breaks loops. If DLab sign-in fails or loops, the second
attempt for the same path lands on the login page, where the DLab button still
works, instead of redirecting again.

#### Who sends people to `/auth/resume`

- **The proxy** ([proxy.ts](../../../packages/web/src/lib/supabase/proxy.ts)),
  for top-level document loads only. After `getClaims()`, if there are no
  valid claims, Supabase refused the session, the path is protected and the
  request has `Sec-Fetch-Dest: document`, it redirects to
  `/auth/resume?to=<pathname+search>`. Any cookie deletions Supabase issued,
  for example after `refresh_token_not_found`, are copied onto the redirect.
  - "Refused" (`isAuthSessionGone` in
    [session-state.ts](../../../packages/web/src/lib/supabase/session-state.ts))
    means no session at all, or a 4xx answer other than 408 and 429. A
    renewal Supabase could not answer (a 5xx, a network failure, a timeout, a
    rate limit) never redirects: see "A renewal Supabase cannot answer".
  - The proxy cannot tell a prefetch from a navigation: Next hides
    `next-router-prefetch` and the other router headers from the proxy, and
    presents a router fetch as if it were the page URL (Next docs, `proxy.md`,
    "RSC requests and rewrites").
  - So it leaves every router fetch alone, and it keeps refreshing sessions
    for those fetches as it does today. Skipping the refresh would let a
    render rotate a refresh token whose replacement it cannot store.
- **The read helper** (section 3), for everything else: client navigations,
  prefetches, and a session that Supabase accepts but the API rejects, such
  as an ended DLab session. It calls `redirect('/auth/resume?to=…')`.
  - A prefetched redirect does nothing until the person actually navigates.
    Then the router follows it, receives 204, and loads the page in full.
  - So prefetches never set the return path or start a DLab sign-in.
- **`endSession()`** in the browser. It stops calling `logoutAction` and
  assigns `/auth/resume?to=<location.pathname+search>`. It keeps its
  existing once-only flag.

The proxy already passes request headers to server components; for example,
it sets `x-cove-studio-academy` in
[academy-locale-header.ts](../../../packages/web/src/i18n/server/academy-locale-header.ts).
It now also sets `x-cove-path` to the pathname and search it sees. That URL is
already normalized, so it never contains Next's internal `_rsc` parameter. The
proxy replaces any `x-cove-path` value sent by the client, as it does for the
locale hint, and `/auth/resume` validates the path again anyway. A
`currentPath()` helper reads the header.

#### A renewal Supabase cannot answer

An access token lasts an hour; the next read after that renews it with the
refresh token. When Supabase cannot answer that renewal, the session is not
over, and nothing may sign the person out:

- **auth-js keeps the session through a network failure and the 5xx
  statuses it lists as retryable** (500-504 and 520-530), retrying with
  backoff for up to about 25 s. It treats every other error as a refusal —
  429, 408 and 507 included — and deletes a session whose access token has
  expired.
- **`renewalSafeFetch`** (session-state.ts) is the `global.fetch` of all three
  Supabase clients: the proxy's, the server's and the browser's. It reports a
  429, a 408 or any 5xx answer to a refresh-token grant as a 503, so auth-js
  keeps the session and retries. A rate-limited password sign-in still
  answers 429.
- **The proxy renews; nothing after it renews again.** The proxy lets the
  request through (above) and notes what Supabase answered each renewal it
  sent (`renewalOutcome`: renewed, refused, or unanswered — a 408, 429, 5xx
  or network failure). When its renewal went unanswered, it tells the render
  with the request header `x-cove-session-renewal: unanswered`, whether or
  not the access token is still valid: auth-js renews early, inside a
  90-second margin before expiry, so a renewal can fail while the token still
  works. The proxy removes that header from every client request, on every
  surface it matches. A request whose claims check failed without a renewal
  gets no header. The page still waits for the proxy's one renewal and its
  retries: inside the early margin, with Supabase down, a page load took
  27 s in the e2e (8 renewal requests) although the token still worked.
  Failing fast while the token is valid would remove that wait; it is not
  part of this change.
- **The render reads the session without renewing it** when the header is
  set: `createSessionReader` (server.ts) answers its own renewal requests
  with a 429 that auth-js does not retry and writes no cookies, so a
  still-valid token is used as it is and an expired one reads as "not over".
  A second renewal would wait out auth-js's retries again (the error page
  took 55 s instead of about 28 s in the e2e), send more requests to a
  Supabase that is already failing, and, if it succeeded, rotate a refresh
  token that a server component cannot store in the browser. Sign-out keeps
  using `createClient`, so it still deletes the session.
- **`getSessionAccessToken`** in
  [orpc-server.ts](../../../packages/web/src/lib/orpc-server.ts) is the token
  every server read sends: the API client, `getAccount`, and the explanation,
  lesson-media and manual readers. It throws a 503 without a code when the
  renewal went unanswered and the token has expired. Going on without a token
  would make the API answer "authentication required", which reads as an
  ended session. The 503 goes through `refuse` to the error page and its Try
  again. It is read once per request (`cache`).
- **`browserAccessToken`** in
  [client.ts](../../../packages/web/src/lib/supabase/client.ts) is the same for
  the browser: the RPC client and the upload and export helpers take their
  token from it. It throws a 503 when Supabase could not answer the renewal,
  where they used to call the API without a token. That call answered 401,
  which `query.ts` reads as an ended session and answers with `endSession()`:
  an open page — a student watched in Live monitoring — left for sign-in over
  a passing outage. The 503 is a failure the page retries.

#### Signing in again

| Sign-in | What changes |
| --- | --- |
| Password (`loginAction`) | Two destinations still come first: a pending invitation (`cove_invitation`), and `/welcome` for an account with no username. Otherwise, use `cove_return_to` if it is allowed for this account (rules below), clear the cookie, and redirect there. If it is not allowed, use `authDestination` as today. It also clears `cove_sign_in_via`: this browser now signs in with a password, so its next resume must not start DLab sign-in. |
| Social (`/auth/callback`) | Same as password, `cove_sign_in_via` included. A callback that fails after the code exchange signs out locally, as `loginAction` does when it gets no session. |
| DLab (`/sso/start`, `/sso/callback`) | See below. |

**DLab sign-in:**

- `/sso/start` uses `return_to` from its own query. When there is none, it uses
  the pathname from `cove_return_to`, but only if it is an `/academy/` path.
- The API already accepts a return path only inside the user's own academies,
  and falls back to their academy otherwise (`activate` in
  [dlab-sso.service.ts](../../../packages/api/src/integrations/dlab/dlab-sso.service.ts)).
  A stale link therefore cannot break DLab sign-in.
- In `/sso/callback`, when the approved destination's pathname matches the
  stored path's pathname, use the stored path with its query. Then clear the
  cookie.
- On success, set `cove_sign_in_via=dlab`: HttpOnly, SameSite=Lax, 180 days.
  This sits alongside the cookies the callback already clears
  (`2026-10-16-dlab-os-sso-connection-design.md`, §9.3).
- HQ admins keep landing on `/admin/academies`. DLab's contract fixes that
  destination (`2026-10-21-dlab-os-automatic-student-staff-sso-design.md`), so
  an HQ admin who was on a deeper `/admin` page returns to the console, not to
  that page.

**When a return path is allowed for an account.** One of these must hold:

- It is under `/academy/<slug>`, and the account has an ACTIVE membership in
  that academy.
- It is under `/studio/academies/<academyId>`, and the account has an ACTIVE
  membership in that academy.
- It is under `/admin`, and the account is a platform admin.
- It is `/account`.

The DLab callback already applies the academy rule. Because of these rules, a
person who signs in as a different account never lands on a stranger's
academy URL.

**This is a redirect, not an offer.** `ResumePrompt` only offers the way back,
because it was written for the retired inactivity sign-out, where a student
came back later for something else. Here, the person has just opened that
page.

#### The login page

With `?reason=session`, the login page shows "Your session ended. Sign in to
continue." in Korean, English and Vietnamese (`auth` namespace). The DLab
button is unchanged: it links to `/sso/start`, which picks up the stored path.

### 3. One helper for server reads

Add `src/lib/route-read.ts`:

```ts
/** Never returns: resume sign-in, 404, or rethrow, per section 1. */
export async function refuse(error: unknown): Promise<never>;
/** `await read`, applying `refuse` to a failure. */
export function readOrRefuse<T>(read: Promise<T>): Promise<T>;
/** `await read`, or `null` when the answer is a refusal or absence; anything else goes to `refuse`. */
export function readOrAbsent<T>(read: Promise<T>): Promise<T | null>;
```

`refuse` reads the path from `currentPath()`.

A session can end between the academy check and the page's own read. The
material pages answer "This activity is not available" through
`isMaterialUnavailable` ([material-read.ts](../../../packages/web/src/lib/material-read.ts)),
which reads any 401 as a refusal. It now leaves a session-ended error
(section 1) to the caller, and the exercise, course, live and student-work
pages pass it to `refuse`, which sends the person to sign in again.

**Pages that keep their own answer to a failed read** — a "no access" or
"load failed" state, or their own 404 — call `resumeIfSessionEnded(error)`
first in the catch. The API refuses a request whose session ended with codes
that `isAccessDeniedError` and `isExplicitAccessDeniedError` also count as "no
access" (`AUTHENTICATION_REQUIRED`, `TOKEN_INVALID`), so a session that ended
while the page loaded read as a refusal. 23 server pages did this, among them
the staff course page Managers, Team Leads and Teachers open from Courses,
and four that answered 404 (library updates, class progress, Students, and
analytics). The guard spec now also fails on a server read that asks those
predicates without a session check.

`readOrAbsent` is for a page
that does something of its own with an absence before its 404, such as
redirecting to an exercise's new place. The helpers replace the catch-all at
these sites:

| Area | Sites |
| --- | --- |
| Academy guard ([academy-route.ts](../../../packages/web/src/lib/academy-route.ts)) | `resolveAcademyRoute`: the account check, already fixed for outages, gains the session-ended redirect. Also `activeSupportGrant`, `inspectAcademyRoute`, `lobbyAcademy`, `currentSlugFor` and `resolvePlatformAcademyRoute`. The applicant lobby (`lobby/lobby-chrome.tsx`) gets the fix through `lobbyAcademy`. |
| Studio frame | `(framed)/_components/studio-chrome.tsx`: the account read goes to `refuse`, where any failure used to redirect to `/login`. Its support-grant read may fail only when the account already has a membership here. |
| My classes | `learn/classes/page.tsx`: an ended session goes to `refuse` instead of showing a sign-out card. |
| Classroom | [classroom-page.tsx](../../../packages/web/src/components/classroom/classroom-page.tsx): `getClassroom` and `getExerciseBootstrap`. The manual read answers 404 only when a workspace was read and it is not practice. The explanation, PDF and video reads no longer answer 404 when the server read comes back empty: the page renders, and its client component reads the material itself. |
| Teaching | `teach/classes/[classId]/page.tsx`, `teach/classes/[classId]/tests/page.tsx`, `teach/classes/[classId]/tests/[lectureId]/page.tsx`, `teach/classes/[classId]/students/[membershipId]/submissions/[submissionId]/page.tsx` |
| People and points | `students/[membershipId]/page.tsx`, `staff/[membershipId]/page.tsx`, `points/students/[membershipId]/page.tsx` |
| Content | `content/courses/[courseId]/lectures/[lectureId]/exercises/[materialId]/page.tsx`. Its "exercise moved" redirect runs only after an explicit not-found answer. |
| My Page | `(studio)/account/page.tsx`. Today any failure, an outage included, redirects to `/login`. |
| Legacy links | `(compatibility)/studio/academies/[academyId]/[[...legacyPath]]/page.tsx`. Today any failure redirects to `/login`. |
| Platform console: layout | `admin/layout.tsx` (`readPlatformRole`). A signed-in non-admin still gets 404; an outage rethrows. |
| Platform console: pages | `admin/users/[userId]`, `admin/audit/[entryId]`, `admin/access/[grantId]` and `admin/access/new`. Under `admin/academies/[academySlug]`: the page itself, `classes`, `classes/[classId]`, `courses`, `courses/[courseId]`, its exercise page and `points/students/[membershipId]`. |
| Platform console: library | `admin/content/library/[courseId]/lectures/[lectureId]/exercises/[materialId]` |

**Sites that already follow the rule stay as they are,** for example:

- `teach/analytics`
- `teach/students`
- `teach/classes/[classId]/progress`
- `learn/courses/[courseId]`
- `admin/content/library/_lib/require-library.ts`
- `admin/academies/[academySlug]/settings/points`, whose two reads feed the
  form and never reach `notFound()`

A read whose failure only degrades a panel, such as `.catch(() => null)`
feeding an optional list, stays as it is as long as its result never reaches
`notFound()`.

The comment on `admin/academies/[academySlug]/page.tsx` justifies its
catch-all by not wanting to tell "no such academy" from "you may not see it".
The API's explicit codes already give both the same answer, so the comment is
rewritten to state the new rule.

### 4. The account-check budget (done)

- A browser calling the API directly keeps 60 `auth.me` calls a minute.
- Calls that carry the BFF secret, which are the web server's own renders, get
  a per-user budget of 1,200 a minute.
- A transient failure of the check now rethrows instead of answering 404.

Both changes are on the branch, with specs.

### 5. Sign-out ends this browser only

- `logoutAction` calls `signOut({ scope: 'local' })`. It also clears
  `cove_sign_in_via` and `cove_return_to`, so after an explicit sign-out, the
  next visit asks how to sign in instead of starting DLab sign-in
  automatically.
- These stay as they are, on purpose:
  - a password reset still signs out everywhere
    ([password-reset.ts](../../../packages/web/src/app/(auth)/_lib/password-reset.ts))
  - a password change still signs out the account's other sessions
    ([change-password.ts](../../../packages/web/src/components/studio/profile/my-page/change-password.ts))

### 6. Error pages that recover

- `(studio)/error.tsx` already calls `retry()`, which fetches the page again
  (on the branch). `reset()` only re-rendered the failed result.
- `(platform)/error.tsx`, `(auth)/error.tsx` and `global-error.tsx` move to
  `retry()` too.

### 7. Observability

- `refuse` logs one line when it rethrows: `[route-read] read failed { code, status }`.
  It logs no user data.
- `/auth/resume` logs `[auth-resume] { via: 'dlab' | 'login', loopBroken }`,
  or `[auth-resume] { via: 'kept', session: 'alive' | 'unknown' }` when the
  session was not over.

With these, a production incident shows up in the web container log with its
cause, instead of as an unexplained 404.

### 8. Database statements

No read path changes. The proxy makes no new API or database reads.
`/auth/resume` makes one `auth.me` call per visit to check the session: an
existing endpoint, with its existing statements, on a rare path. The allowed-path check uses the account that sign-in already fetches
(`auth.bootstrap` in `landingPath`, and `auth.me` in the callbacks). Commit
messages state "No read path changed".

## Acceptance checks

1. A Manager, Team Lead, Teacher and platform admin each refresh Courses and a
   problem page 12 times in 15 s. None of them sees "Page not found".
2. Force a 429, or stop the API, during a render. The error page appears, and
   Try again recovers once the API answers.
3. While signed out, open a problem URL. The login page shows the
   session-ended note. After a password sign-in, the person lands on that exact
   URL, query included.
4. A DLab user (Manager, Team Lead, Teacher or Student) whose session has
   ended opens a problem URL. They return to that problem through DLab without
   seeing Cove's login form.
5. Remove a DLab user's session record, or change their directory generation.
   The next page sends them to DLab sign-in, not to 404.
6. Make DLab sign-in fail twice for the same path. It stops at the login page,
   with no redirect loop.
7. Sign in to the same account in two browsers, then sign out in one. The
   other stays signed in past an access-token refresh, and Supabase logs no
   `refresh_token_not_found`.
8. Use a return path into an academy the new account does not belong to. It is
   ignored, and the person lands on their own home.
9. Use `to=//evil.example`, `to=/\evil`, `to=https://…`, a path outside the
   protected list, or a path longer than 1,024 characters. Each one is
   ignored, and the person lands on their default destination.
10. A signed-in non-admin still gets 404 on `/admin`. An unknown academy slug
    and an unpublished problem still answer as they do today.
11. In a signed-out browser, hover links so they prefetch, then click one.
    `cove_return_to` is set once, for the clicked page, and at most one DLab
    sign-in starts.
12. While signed in, open `/auth/resume?to=<a page>`. The person lands on that
    page, still signed in.
13. Make Supabase answer a session renewal with a 503, then with a 429, after
    the access token expired. The person stays on the page, sees the error
    page with Try again, and keeps their session; Try again shows the page
    once Supabase answers again.
14. End the session after the academy check passes but before the problem's
    own read, or a staff course's. The person goes to sign in again, not to
    "This activity is not available" or "unavailable".
15. A student's exercise page stays open while Supabase cannot answer the
    renewal of an expired session: its API calls fail and retry, and it never
    leaves for sign-in. It renews once Supabase answers.
16. A renewal that fails while the token still works (inside auth-js's early
    margin) is tried once per page load, by the proxy, and the page opens.

## Verification

- **Unit specs:**
  - `route-read`: each row of the rule
  - the `/auth/resume` handler: path validation, document-only side effects,
    the DLab choice, the loop breaker and local sign-out
  - the proxy: a document redirect, router fetches passed through, cookie
    deletions carried over, `x-cove-path` replaced
  - each sign-in path: consuming the return cookie and keeping the priority
    order
  - `logoutAction`: sign-out scope and cookie clearing
  - the guard backstop
  - `session-state`: which errors mean Supabase refused the session, and
    `renewalSafeFetch` on a renewal and on a password sign-in
  - `orpc-server`: a renewal Supabase could not answer is a 503, a refused
    one reads as signed out
  - `/auth/resume` again: a live or unknown session goes back to the page,
    and the second visit within a minute goes on to sign in
  - `material-read`, the exercise page and the staff course page: a
    session-ended 401 goes to sign in, not to "This activity is not
    available" or "unavailable"
  - `browserAccessToken`: an unanswered renewal fails the call as a 503
  - `resumeIfSessionEnded`, and the guard that every server read with its
    own refusal answer checks for an ended session first
- **A guard spec** (`src/lib/route-read.guard.spec.ts`) that fails when a file
  under `src/app`, `src/components` or `src/lib` swallows a failed read into
  `notFound()`: a `catch` that calls it, or a read caught as `null` that later
  reaches it. Its allow-list is empty. On the source before this change it
  reports 25 sites.
- **Local production-build e2e** on the isolated harness
  (`e2e/specs/session-resume.spec.ts`, run with
  `COVE_E2E_CONFIG=e2e/session-resume.playwright.config.ts
  COVE_WEB_COURSES_PRODUCTION=1 packages/api/scripts/test-web-courses.sh`):
  - checks 1 (Manager, Team Lead and Teacher), 3, 4 (a student and a Manager),
    5, 6, 7, 10, 11, 12, 13 (503, 429 and 507), 15 and 16
  - DLab fixtures `lab_head`, `instructor`, `tutor` and a student, plus a
    password Manager
  - the double's `/auth/v1/logout` honours Supabase's `scope`,
    `POST /fixtures/:id/end-dlab-session` removes Cove's DLab session record,
    and `POST /fixtures/:id/renewal-failure { status }` makes Supabase answer
    that account's renewals with `status` until it is cleared with `0`; `GET`
    on it counts the renewals Cove's server and the browser sent meanwhile
  - checks 2, 8, 9 and 14 are covered by the unit specs above
- **Builds:** `next build`, the web and API type-checks, and the affected unit
  suites.
- **After release:**
  - watch the Supabase Auth logs: `refresh_token_not_found` should stop
    following sign-outs
  - check the web container log for `[route-read]` and `[auth-resume]` lines
  - re-run the read-only production check from 2026-12-09

## Rollout

- One release: no migration, no new environment variable, and no Supabase
  setting change.
- Sessions that exist at release keep working.
- Browsers whose session an earlier global sign-out already ended reach the
  sign-in page on their next visit instead of "Page not found".
- `ResumePrompt` keeps reading any old `sessionStorage` entry. The new return
  path is a redirect and does not use it.
