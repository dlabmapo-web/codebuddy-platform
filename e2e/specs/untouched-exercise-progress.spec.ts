import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { routes } from '../../packages/web/src/lib/routes';
import { visibleCode } from '../support/classroom-live';

const studio = `http://127.0.0.1:${process.env.COVE_DLAB_TEST_WEB_PORT ?? 3309}`;
const provider = `http://127.0.0.1:${process.env.COVE_DLAB_TEST_PROVIDER_PORT ?? 4320}`;
const rpcUrl = `http://127.0.0.1:${process.env.COVE_DLAB_TEST_API_PORT ?? 4319}/api/rpc`;
const solution = 'print(20 + 22)';
const submittedTitle = 'Print 42';

type Fixture = { id: string; academy: { id: string; slug: string } };

async function fixture(request: APIRequestContext, role: string, parentFixtureId?: string): Promise<Fixture> {
  const response = await request.post(`${provider}/fixtures`, { data: { role, parentFixtureId } });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

async function signIn(page: Page, who: Fixture) {
  await page.context().addCookies([{ name: 'i18next', value: 'en', url: studio }]);
  const start = await page.request.get(`${studio}/sso/start`, { maxRedirects: 0 });
  expect(start.status()).toBe(302);
  const authorize = new URL(start.headers().location!);
  authorize.searchParams.set('fixture', who.id);
  await page.goto(`${provider}/os/authorize?${authorize.searchParams}`);
  const academyPath = routes.academy(who.academy.slug);
  await expect(page).toHaveURL(({ pathname }) => pathname === academyPath || pathname.startsWith(`${academyPath}/`));
}

async function rpc(page: Page, procedure: string, input: unknown) {
  const cookies = (await page.context().cookies()).filter(({ name }) => /auth-token(?:\.\d+)?$/.test(name));
  const encoded = cookies.sort((a, b) => a.name.localeCompare(b.name)).map(({ value }) => value).join('');
  const { access_token: token } = JSON.parse(Buffer.from(encoded.replace(/^base64-/, ''), 'base64url').toString());
  const response = await page.request.post(`${rpcUrl}/${procedure}`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { json: input },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).json;
}

// The fixture provider requires disposable localhost PostgreSQL. Never run the
// student, class, or exercise setup against the standard shared dev project.
test.skip(!process.env.COVE_DLAB_TEST_DATABASE_URL, 'Requires the isolated local DLAB fixture provider.');

for (const untouched of [
  { kind: 'blank', title: 'Three kinds of brackets', starter: '', bracketExample: true },
  { kind: 'nonempty', title: 'Add two numbers', starter: 'a, b = map(int, input().split())\nprint(a + b)', bracketExample: false },
]) {
  test(`leaving ${untouched.kind} starter code untouched does not start another problem`, async ({ browser, page, request }, info) => {
    test.setTimeout(180_000);
    const author = await fixture(request, 'lab_head');
    const student = await fixture(request, 'student', author.id);
    const authorPage = await browser.newPage();
    let room: { courseId: string; lectureId: string; materialId: string; classes: [{ id: string }] };
    let submittedId: string;
    try {
      await signIn(authorPage, author);
      await signIn(page, student);
      const seeded = await request.post(`${provider}/fixtures/${author.id}/classroom`, {
        data: { studentFixtureId: student.id, emptyWork: true, bracketExample: untouched.bracketExample },
      });
      expect(seeded.ok(), await seeded.text()).toBe(true);
      room = await seeded.json();
      const created = await rpc(authorPage, 'academyCourses/createExercise', {
        academyId: author.academy.id, courseId: room.courseId, lectureId: room.lectureId,
        title: submittedTitle, difficulty: 'EASY', description: '<p>Write a program that prints 42.</p>',
        inputFormat: '', outputFormat: 'The number 42.', constraints: '', starterCode: '',
        solutions: [{ title: 'Reference answer', code: solution }], aiFeedbackEnabled: false, isVisible: true,
        testCases: [{
          input: '', expectedOutput: '42', visibility: 'SAMPLE', comparator: 'STDOUT',
          weight: 1, timeLimitMsOverride: null, softTimeLimitMs: null, softPenalty: null, label: null,
        }], hints: [],
        submissionPolicy: 'AUTOMATIC',
        grading: { mode: 'LEGACY_STDIO', inputPromptPolicy: 'INCLUDE', totalTimeLimitMs: null,
          comparatorTimeLimitMs: null, materialMaximumHundredths: null, materialScorePolicy: null },
      });
      submittedId = created.material.id;
    } finally {
      await authorPage.close();
    }

    const untargetedWrites: string[] = [];
    page.on('request', (outgoing) => {
      const path = new URL(outgoing.url()).pathname;
      if (/\/(learn\/saveDraft|learn\/draft-beacon)$/.test(path) && outgoing.postData()?.includes(room.materialId)) {
        untargetedWrites.push(path);
      }
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    const scope = { classId: room.classes[0].id, mode: 'student' as const };
    const url = (materialId: string) => routes.academyLearnExercise(student.academy.slug, materialId, scope);
    await page.goto(url(room.materialId));
    const outline = page.locator('aside[data-collab-surface="curriculum"]');
    const untouchedRow = outline.getByRole('button', { name: new RegExp(untouched.title) });
    const submittedRow = outline.getByRole('button', { name: new RegExp(submittedTitle) });
    await expect(untouchedRow).toHaveAttribute('aria-current', 'true');
    await expect(untouchedRow).toHaveAccessibleName(/Not started/);
    await expect.poll(() => visibleCode(page)).toBe(untouched.starter);

    await submittedRow.click();
    await expect(page).toHaveURL(url(submittedId));
    await expect(submittedRow).toHaveAttribute('aria-current', 'true');
    await expect(page.locator('.monaco-editor').first()).toBeVisible();
    await expect.poll(() => visibleCode(page, solution)).toBe(solution);
    await expect(page.locator('.monaco-editor').first()).toContainText(solution);
    await page.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(page.getByTestId('result-hero')).toContainText('Accepted', { timeout: 90_000 });
    await expect(page.getByTestId('result-score')).toContainText('100 / 100');
    // B's status proves the verdict-triggered outline refresh actually landed.
    await expect(submittedRow).toHaveAccessibleName(/Solved/);
    await expect(untouchedRow).toHaveAccessibleName(/Not started/);
    expect(untargetedWrites).toEqual([]);

    const fresh = await rpc(page, 'learn/getExerciseBootstrap', {
      academyId: student.academy.id, materialId: room.materialId, ...scope,
    });
    expect(fresh.workspace).toMatchObject({ draft: null, status: 'NOT_STARTED' });
    await page.screenshot({ path: info.outputPath('submission-result.png'), animations: 'disabled' });

    // The course page spells out the two statuses for the verification image.
    await page.goto(routes.academyLearnCourse(student.academy.slug, room.courseId, { classId: scope.classId }));
    const lecture = page.getByRole('button', { name: 'Expand or collapse Addition lesson' });
    if ((await lecture.getAttribute('aria-expanded')) !== 'true') await lecture.click();
    await expect(page.getByRole('link', { name: new RegExp(untouched.title) }).getByText('Not started')).toBeVisible();
    await expect(page.getByRole('link', { name: new RegExp(submittedTitle) }).getByText('Solved')).toBeVisible();
    await page.screenshot({ path: info.outputPath('course-progress.png'), animations: 'disabled' });
  });
}
