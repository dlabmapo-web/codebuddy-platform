import { expect, test, type APIRequestContext, type APIResponse, type Browser, type Page } from "@playwright/test";
import { routes } from "../../packages/web/src/lib/routes";

/**
 * "Page not found" only for a page that is not there.
 *
 * Production, 2026-12-09: Studio pages answered "Page not found" after quick
 * refreshes (the account check's rate limit) and after a sign-out in another
 * browser (a global sign-out ended every session of the account). This suite
 * runs the fix end to end on the isolated harness: a production build, the
 * DLab OS and Supabase double, disposable Postgres and Redis.
 *
 * No browser here follows a redirect to DLab OS itself: Playwright cannot
 * reroute a redirect hop, so each DLab hand-off is read with `maxRedirects: 0`
 * and the browser is sent to the local OS double, as `web-courses.spec.ts` does.
 */

const provider = `http://127.0.0.1:${Number(process.env.COVE_DLAB_TEST_PROVIDER_PORT ?? 4320)}`;
const studio = `http://127.0.0.1:${Number(process.env.COVE_DLAB_TEST_WEB_PORT ?? 3309)}`;
const api = `http://127.0.0.1:${Number(process.env.COVE_DLAB_TEST_API_PORT ?? 4319)}`;
type Fixture = { id: string; academy: { id: string; slug: string }; username?: string };
type Room = { materialId: string; courseId: string; classes: Array<{ id: string }> };

const notFound = /^(Page not found|This academy is not available|페이지를 찾을 수 없습니다)$/;
const sessionEnded = /Your session ended\. Sign in to continue\.|로그인이 만료되었습니다/;
/** What a browser sends for a page load; a router fetch sends `empty`. */
const pageLoad = { "sec-fetch-dest": "document" };

test.beforeEach(async ({ context }) => {
  // Belt and braces: nothing in this suite may reach the real DLab OS.
  await context.route("https://os.dlabcampus.com/**", (route) => route.abort());
});

async function fixture(request: APIRequestContext, role: string, extra: object = {}): Promise<Fixture> {
  const response = await request.post(provider + "/fixtures", { data: { role, ...extra } });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

/**
 * One request as this browser would send it, without following its redirect.
 *
 * The production build marks Cove's cookies `Secure`. Chromium sends those to
 * http://127.0.0.1, but Playwright's request client keeps them for https and
 * localhost, so the browser's whole jar goes along explicitly.
 */
async function hop(page: Page, path: string, headers: Record<string, string> = pageLoad) {
  const jar = (await page.context().cookies()).filter((c) => c.domain === "127.0.0.1");
  const cookie = jar.map((c) => `${c.name}=${c.value}`).join("; ");
  return page.request.get(new URL(path, studio).href, { headers: { ...headers, ...(cookie ? { cookie } : {}) }, maxRedirects: 0 });
}

/** A DLab OS sign-in, starting from `start` (a Cove `/sso/start` address). */
async function enter(page: Page, value: Fixture, start = "/sso/start") {
  const response = await hop(page, start, {});
  expect(response.status(), await response.text()).toBe(302);
  const target = new URL(response.headers().location!);
  expect(target.origin).toBe("https://os.dlabcampus.com");
  target.searchParams.set("fixture", value.id);
  await page.goto(provider + "/os/authorize?" + target.searchParams);
}

async function signedIn(browser: Browser, value: Fixture) {
  const context = await browser.newContext({ baseURL: studio, viewport: { width: 1440, height: 1000 } });
  await context.route("https://os.dlabcampus.com/**", (route) => route.abort());
  const page = await context.newPage();
  await enter(page, value);
  await expect(page).toHaveURL(new RegExp('/academy/' + value.academy.slug + '(?:/|$)'));
  return page;
}

/** One DLab academy with a problem in a class: its Manager, Team Lead, Teacher and student. */
async function academy(browser: Browser, request: APIRequestContext) {
  const author = await fixture(request, "lab_head");
  const learner = await fixture(request, "student", { parentFixtureId: author.id });
  const lead = await fixture(request, "instructor", { parentFixtureId: author.id });
  const tutor = await fixture(request, "tutor", { parentFixtureId: author.id });
  // The seed reads each account's membership, made by its first sign-in.
  const [manager, student, teamLead, teacher] = await Promise.all([author, learner, lead, tutor].map((value) => signedIn(browser, value)));
  const seeded = await request.post(`${provider}/fixtures/${author.id}/classroom`, {
    data: { studentFixtureId: learner.id, teacherFixtureId: tutor.id, emptyWork: true },
  });
  expect(seeded.ok(), await seeded.text()).toBe(true);
  const room = (await seeded.json()) as Room;
  const slug = author.academy.slug;
  const problem = routes.academyLearnExercise(slug, room.materialId, { classId: room.classes[0]!.id });
  return { author, learner, manager: manager!, student: student!, teamLead: teamLead!, teacher: teacher!, room, slug, problem };
}

/** A Cove cookie's value as the server wrote it (Next stores values URI-encoded). */
async function cookie(page: Page, name: string) {
  const found = (await page.context().cookies()).find((c) => c.name === name);
  return found && decodeURIComponent(found.value);
}

/** Where a redirect points, absolute (Next writes a same-origin `Location` as a path). */
function location(response: APIResponse) {
  return new URL(response.headers().location!, studio).href;
}

async function signedInHere(page: Page) {
  return (await page.context().cookies()).some((c) => /auth-token/.test(c.name));
}

/** This browser's Supabase session cookie: a `base64-` JSON value, split into numbered chunks when long. */
async function sessionCookie(page: Page) {
  const chunk = (name: string) => Number(/\.(\d+)$/.exec(name)?.[1] ?? -1);
  const parts = (await page.context().cookies())
    .filter((c) => c.domain === "127.0.0.1" && /^sb-[^.]+-auth-token(?:\.\d+)?$/.test(c.name))
    .sort((a, b) => chunk(a.name) - chunk(b.name));
  const encoded = parts.map((c) => c.value).join("");
  expect(encoded.startsWith("base64-"), "a Supabase session cookie").toBe(true);
  const json = Buffer.from(encoded.slice("base64-".length), "base64url").toString();
  return { parts, json, expiresAt: (JSON.parse(json) as { expires_at: number }).expires_at };
}

/**
 * Moves this browser's session expiry to `seconds` from now: in the past, as
 * after an hour away, the next read must renew it; within auth-js's 90-second
 * margin, it renews early while the token still works. Only `expires_at`
 * changes, to a time of the same width, so every chunk keeps its length.
 */
async function expireSession(page: Page, seconds = -60) {
  const { parts, json } = await sessionCookie(page);
  const aged = json.replace(/"expires_at":\d{10}/, `"expires_at":${Math.floor(Date.now() / 1000) + seconds}`);
  expect(aged).not.toBe(json);
  const value = "base64-" + Buffer.from(aged).toString("base64url");
  let offset = 0;
  await page.context().addCookies(parts.map((c) => ({ ...c, value: value.slice(offset, (offset += c.value.length)) })));
  expect(offset).toBe(value.length);
}

test("quick refreshes never answer Page not found, for any staff role", async ({ browser, request }) => {
  const { manager, teamLead, teacher, slug, problem } = await academy(browser, request);
  for (const [role, page] of [["Manager", manager], ["Team Lead", teamLead], ["Teacher", teacher]] as const) {
    for (const path of [routes.academyLearnCourses(slug), problem]) {
      await page.goto(path);
      const startedAt = Date.now();
      for (let load = 1; load <= 12; load += 1) {
        await page.reload({ waitUntil: "load" });
        await expect(page.getByRole("heading", { name: notFound }), `${role} ${path}, load ${load}`).toHaveCount(0);
      }
      console.info(`RESUME_E2E ${role} ${path}: 12 loads in ${((Date.now() - startedAt) / 1000).toFixed(1)} s`);
      await expect(page).toHaveURL(studio + path);
    }
  }
});

test("signed out, a password user signs in and lands on the page they opened", async ({ page, request }) => {
  const legacy = await fixture(request, "MANAGER", { legacy: true });
  const opened = routes.academyLearnCourses(legacy.academy.slug) + "?view=resume-check";

  await page.goto(opened);
  await expect(page).toHaveURL(/\/login\?reason=session$/);
  await expect(page.getByText(sessionEnded)).toBeVisible();
  expect(await cookie(page, "cove_return_to")).toBe(opened);

  const password = page.getByLabel(/^(Password|비밀번호)$/i, { exact: true });
  // Confirm hydration through a client interaction before filling controlled inputs.
  await expect(async () => {
    if ((await password.getAttribute("type")) !== "text") await page.getByRole("button", { name: "Show password", exact: true }).click();
    await expect(password).toHaveAttribute("type", "text");
  }).toPass({ timeout: 15_000 });
  await page.getByRole("textbox", { name: /ID|아이디|username/i }).fill(legacy.username!);
  await password.fill("LocalLegacyTest123!");
  await page.getByRole("button", { name: /^(Log in|로그인|Sign in)$/i }).click();

  await expect(page).toHaveURL(studio + opened);
  await expect(page.getByRole("heading", { name: notFound })).toHaveCount(0);
  expect(await cookie(page, "cove_return_to")).toBeUndefined();
});

test("a DLab student whose session ended goes back through DLab OS to the same problem", async ({ browser, request }) => {
  const { learner, student, problem } = await academy(browser, request);
  await student.goto(problem);
  await expect(student.getByRole("heading", { name: notFound })).toHaveCount(0);
  expect(await cookie(student, "cove_sign_in_via")).toBe("dlab");
  // Off the app first: the open problem would notice its session is gone and
  // start its own DLab sign-in, cutting across the one this test follows.
  await student.goto("about:blank");

  // What a failed refresh leaves behind (`refresh_token_not_found`): no auth
  // cookies, while Cove's note of how this browser signs in remains.
  const keep = (await student.context().cookies()).filter((c) => !/auth-token/.test(c.name));
  await student.context().clearCookies();
  await student.context().addCookies(keep);

  // The proxy sends a signed-out page load to sign in again…
  const load = await hop(student, problem);
  expect(load.status()).toBe(307);
  const resume = location(load);
  expect(resume).toBe(`${studio}/auth/resume?to=${encodeURIComponent(problem)}`);
  // …which, for a browser that signed in through DLab OS, means DLab OS again.
  const handOff = await hop(student, resume);
  expect(handOff.status()).toBe(302);
  const start = location(handOff);
  expect(start).toBe(`${studio}/sso/start?return_to=${encodeURIComponent(problem.split("?")[0]!)}`);

  await enter(student, learner, start);
  // Back on the problem, in the class it was opened from.
  await expect(student).toHaveURL(studio + problem);
  await expect(student.getByRole("heading", { name: notFound })).toHaveCount(0);
  expect(await cookie(student, "cove_return_to")).toBeUndefined();
});

test("a session the API ended sends the reader to sign in, never to Page not found", async ({ browser, request }) => {
  const { author, manager, problem } = await academy(browser, request);
  await manager.goto(problem);
  await expect(manager.getByRole("heading", { name: notFound })).toHaveCount(0);
  const via = (await manager.context().cookies()).find((c) => c.name === "cove_sign_in_via")!;
  // Off the app first: an open page notices an ended session by itself (its
  // own API call is refused) and resumes before this test's page load.
  await manager.goto("about:blank");

  // Cove's DLab session record is gone (TOKEN_INVALID), while Supabase still
  // accepts the browser's token: the proxy lets the load through, the page's
  // reads are refused.
  const ended = await request.post(`${provider}/fixtures/${author.id}/end-dlab-session`);
  expect((await ended.json()).ended).toBeGreaterThan(0);
  // Without the DLab note the browser stays on this machine: the login form.
  await manager.context().clearCookies({ name: "cove_sign_in_via" });
  await manager.goto(problem);
  await expect(manager).toHaveURL(/\/login\?reason=session$/);
  await expect(manager.getByText(sessionEnded)).toBeVisible();
  expect(await cookie(manager, "cove_return_to")).toBe(problem);
  expect(await signedInHere(manager)).toBe(false);

  // With it, the same resume goes back through DLab OS to the problem.
  await manager.context().addCookies([via]);
  const handOff = await hop(manager, `/auth/resume?to=${encodeURIComponent(problem)}`);
  const start = location(handOff);
  expect(start).toBe(`${studio}/sso/start?return_to=${encodeURIComponent(problem.split("?")[0]!)}`);
  await enter(manager, author, start);
  await expect(manager).toHaveURL(studio + problem);
  await expect(manager.getByRole("heading", { name: notFound })).toHaveCount(0);
});

test("a click on an ended session signs in again and returns to the clicked page", async ({ browser, request }) => {
  const { author, manager, room, slug } = await academy(browser, request);
  await manager.goto(routes.academyLearnCourses(slug));
  // A Manager's Courses page is a table; each row opens its course.
  const course = manager.getByRole("row", { name: /SSO Python classroom/ }).getByRole("link", { name: "Open", exact: true });
  await expect(course).toBeVisible();
  const target = (await course.getAttribute("href"))!;
  expect(target).toBe(routes.academyLearnCourse(slug, room.courseId));

  await manager.context().clearCookies({ name: "cove_sign_in_via" });
  // Keep the open page's own API calls from noticing the ended session first
  // (they would resume by themselves): the click is what must find it.
  await manager.route(`${api}/**`, (route) => route.abort());
  await request.post(`${provider}/fixtures/${author.id}/end-dlab-session`);
  // A soft navigation: the router's fetch is redirected to the resume address,
  // which hands the router a page load of its own.
  await course.click();
  await expect(manager).toHaveURL(/\/login\?reason=session$/);
  await expect(manager.getByText(sessionEnded)).toBeVisible();
  expect(await cookie(manager, "cove_return_to")).toBe(target);
});

test("a router fetch of the resume address neither signs out nor stores a page", async ({ browser, request }) => {
  const tutor = await fixture(request, "tutor");
  const page = await signedIn(browser, tutor);
  const courses = routes.academyLearnCourses(tutor.academy.slug);
  // A prefetch that met an ended session on another tab, say.
  const routerFetch = { rsc: "1", "sec-fetch-dest": "empty" };
  const asked = await hop(page, `/auth/resume?to=${encodeURIComponent(courses)}`, routerFetch);
  // Next sends an RSC request without its cache-busting `_rsc` parameter
  // back for one; the router follows that hop.
  expect(asked.status()).toBe(307);
  expect(new URL(location(asked)).searchParams.has("_rsc")).toBe(true);
  const fetched = await hop(page, location(asked), routerFetch);
  expect(fetched.status()).toBe(204);
  expect(await cookie(page, "cove_return_to")).toBeUndefined();
  expect(await cookie(page, "cove_resume_attempt")).toBeUndefined();
  expect(await signedInHere(page)).toBe(true);
  await page.goto(courses);
  await expect(page).toHaveURL(studio + courses);
});

test("a stale resume link leaves a signed-in reader signed in, on the page it names", async ({ browser, request }) => {
  const tutor = await fixture(request, "tutor");
  const page = await signedIn(browser, tutor);
  const courses = routes.academyLearnCourses(tutor.academy.slug);
  // An old tab's redirect, the back button, or a shared link, while this
  // browser's session is fine: the API still accepts it, so nothing ends.
  await page.goto(`/auth/resume?to=${encodeURIComponent(courses)}`);
  await expect(page).toHaveURL(studio + courses);
  await expect(page.getByRole("heading", { name: notFound })).toHaveCount(0);
  expect(await signedInHere(page)).toBe(true);
  expect(await cookie(page, "cove_return_to")).toBeUndefined();
  expect(await cookie(page, "cove_resume_attempt")).toMatch(/^kept\.[a-f0-9]{32}$/);
  // Signed in to the server too, not just holding cookies.
  await page.reload();
  await expect(page).toHaveURL(studio + courses);
  await expect(page.getByRole("button", { name: "My page", exact: true })).toBeVisible();
});

test("a session renewal Supabase cannot answer keeps the reader signed in", async ({ browser, request }) => {
  const tutor = await fixture(request, "tutor");
  const page = await signedIn(browser, tutor);
  const courses = routes.academyLearnCourses(tutor.academy.slug);
  await page.goto(courses);
  const renewals = (status: number) => request.post(`${provider}/fixtures/${tutor.id}/renewal-failure`, { data: { status } });

  for (const status of [503, 429, 507]) {
    // Supabase stops answering this account's renewals; then its token ages out.
    expect((await renewals(status)).ok()).toBe(true);
    await expireSession(page);
    const startedAt = Date.now();
    await page.reload();
    // A failure the reader can retry, on the same page: neither a sign-in nor "Page not found".
    const retry = page.getByRole("button", { name: /Try again/ });
    await expect(retry, `renewal ${status}`).toBeVisible({ timeout: 120_000 });
    console.info(`RESUME_E2E renewal ${status}: Try again after ${((Date.now() - startedAt) / 1000).toFixed(1)} s`);
    await expect(page).toHaveURL(studio + courses);
    await expect(page.getByRole("heading", { name: notFound })).toHaveCount(0);
    expect(await cookie(page, "cove_return_to")).toBeUndefined();
    // The session is still in this browser, unrenewed.
    expect((await sessionCookie(page)).expiresAt).toBeLessThan(Date.now() / 1000);

    // Supabase answers again: Try again renews the session and shows the page.
    expect((await renewals(0)).ok()).toBe(true);
    await retry.click();
    await expect(retry).toHaveCount(0, { timeout: 60_000 });
    await expect(page).toHaveURL(studio + courses);
    await expect(page.getByRole("button", { name: "My page", exact: true })).toBeVisible();
    await expect.poll(async () => (await sessionCookie(page)).expiresAt).toBeGreaterThan(Date.now() / 1000);
  }
});

test("an early renewal Supabase cannot answer is tried once a page load, and the page still opens", async ({ browser, request }) => {
  const tutor = await fixture(request, "tutor");
  const page = await signedIn(browser, tutor);
  const courses = routes.academyLearnCourses(tutor.academy.slug);
  await page.goto(courses);
  // Only this page load reaches the server: each prefetch would renew too.
  await page.route("**/*", (route) => (route.request().headers()["next-router-prefetch"] ? route.abort() : route.continue()));
  const renewals = (status: number) => request.post(`${provider}/fixtures/${tutor.id}/renewal-failure`, { data: { status } });
  const sent = async () => (await (await request.get(`${provider}/fixtures/${tutor.id}/renewal-failure`)).json()) as { server: number; browser: number };

  expect((await renewals(503)).ok()).toBe(true);
  // Inside auth-js's renewal margin, while the access token still works.
  await expireSession(page, 45);
  const startedAt = Date.now();
  await page.reload();
  // The page opens on the still-valid token: no error, no sign-in.
  await expect(page.getByRole("button", { name: "My page", exact: true })).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole("button", { name: /Try again/ })).toHaveCount(0);
  await expect(page).toHaveURL(studio + courses);
  const { server } = await sent();
  console.info(`RESUME_E2E early renewal: page in ${((Date.now() - startedAt) / 1000).toFixed(1)} s, ${server} server renewal requests`);
  // One proxy retry loop sends at most eight; the render no longer adds its own.
  expect(server).toBeGreaterThan(0);
  expect(server).toBeLessThanOrEqual(8);
  expect((await renewals(0)).ok()).toBe(true);
});

test("an open exercise page stays put through a renewal Supabase cannot answer", async ({ browser, request }) => {
  const { learner, student, problem } = await academy(browser, request);
  await student.goto(problem);
  await expect(student.getByRole("heading", { name: notFound })).toHaveCount(0);
  await expect(student.locator(".monaco-editor").first()).toBeVisible();
  // Anything that would take the student off the page they are watched on.
  const left: string[] = [];
  student.on("framenavigated", (frame) => {
    if (frame === student.mainFrame()) left.push(frame.url());
  });
  student.on("request", (sentRequest) => {
    if (sentRequest.url().includes("/auth/resume")) left.push(sentRequest.url());
  });
  const renewals = (status: number) => request.post(`${provider}/fixtures/${learner.id}/renewal-failure`, { data: { status } });
  const sent = async () => (await (await request.get(`${provider}/fixtures/${learner.id}/renewal-failure`)).json()) as { browser: number };

  expect((await renewals(503)).ok()).toBe(true);
  await expireSession(student);
  // The help control asks the API again when the window regains focus; the
  // call needs the session renewed first.
  await student.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(async () => (await sent()).browser, { timeout: 30_000 }).toBeGreaterThan(0);
  // auth-js retries the renewal for about 25 seconds before the call goes on.
  await student.waitForTimeout(35_000);
  expect(left).toEqual([]);
  await expect(student).toHaveURL(studio + problem);
  expect((await sessionCookie(student)).expiresAt).toBeLessThan(Date.now() / 1000);

  // Supabase answers again: the next renewal succeeds, on the same page.
  expect((await renewals(0)).ok()).toBe(true);
  await student.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(async () => (await sessionCookie(student)).expiresAt, { timeout: 100_000 }).toBeGreaterThan(Date.now() / 1000);
  expect(left).toEqual([]);
});

test("a DLab sign-in that keeps failing stops at the login form instead of looping", async ({ browser, request }) => {
  const tutor = await fixture(request, "tutor");
  const page = await signedIn(browser, tutor);
  const resume = `/auth/resume?to=${encodeURIComponent(routes.academyLearnCourses(tutor.academy.slug))}`;
  // Only the two visits below may resume. An open Studio page would notice the
  // ended session and resume for its own page, replacing the attempt they share.
  await page.goto("about:blank");
  // An ended session: a live one goes straight back to its page.
  expect((await (await request.post(`${provider}/fixtures/${tutor.id}/end-dlab-session`)).json()).ended).toBeGreaterThan(0);

  const first = await hop(page, resume);
  expect(location(first)).toContain(`${studio}/sso/start?return_to=`);
  // Back within a minute for the same page: DLab OS did not help.
  const second = await hop(page, resume);
  expect(location(second)).toBe(`${studio}/login?reason=session`);
});

test("signing out in one browser leaves the same account signed in elsewhere", async ({ browser, request }) => {
  const tutor = await fixture(request, "tutor");
  // One after the other: two first-ever sign-ins of one new DLab account at
  // the same instant race in provisioning, which is not what this checks.
  const first = await signedIn(browser, tutor);
  const second = await signedIn(browser, tutor);
  const courses = routes.academyLearnCourses(tutor.academy.slug);
  await first.goto(courses);

  await second.getByRole("button", { name: "My page", exact: true }).click();
  await second.getByRole("menuitem", { name: "Sign out", exact: true }).click();
  await expect(second).toHaveURL(/\/login$/);
  expect(await cookie(second, "cove_sign_in_via")).toBeUndefined();

  // The double ends a session as Supabase does: its token stops passing
  // `/auth/v1/user` at once. A global sign-out sent the first browser to sign in.
  for (let load = 0; load < 3; load += 1) {
    await first.reload();
    await expect(first).toHaveURL(studio + courses);
    await expect(first.getByRole("heading", { name: notFound })).toHaveCount(0);
  }
});

test("a real refusal still answers Page not found", async ({ browser, request }) => {
  const tutor = await fixture(request, "tutor");
  const page = await signedIn(browser, tutor);
  // The platform console, for an account that is not an operator.
  await page.goto("/admin/academies");
  await expect(page.getByRole("heading", { name: notFound })).toBeVisible();
  // An academy this account does not belong to.
  const other = await fixture(request, "lab_head");
  await page.goto(routes.academyLearnCourses(other.academy.slug));
  await expect(page.getByRole("heading", { name: notFound })).toBeVisible();
  // Neither refusal ended the session.
  expect(await signedInHere(page)).toBe(true);
});
