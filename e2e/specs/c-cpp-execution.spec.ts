import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { routes } from '../../packages/web/src/lib/routes';

const requireApi = createRequire(resolve('packages/api/package.json'));
const { Pool } = requireApi('pg');
const database = new URL(process.env.DATABASE_URL ?? 'http://invalid');
if (database.hostname !== '127.0.0.1' || database.pathname !== '/cove_native_test' || !process.env.COVE_CPP_FIXTURE_DIR)
  throw Error('Disposable local C/C++ fixture required');
const db = new Pool({ connectionString: database.href, max: 1 });
const fixture = () => JSON.parse(readFileSync(resolve(process.env.COVE_CPP_FIXTURE_DIR!, 'browser.json'), 'utf8'));
test.afterAll(async () => { await db.end(); });

async function setCode(page: Page, code: string) {
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  await expect.poll(() => page.evaluate(next => {
    const model = (window as any).monaco?.editor.getModels()[0];
    if (!model) return false;
    model.setValue(next);
    return true;
  }, code)).toBe(true);
}
async function language(page: Page) {
  return page.evaluate(() => (window as any).monaco?.editor.getModels()[0]?.getLanguageId());
}
async function starterCode(materialId: string): Promise<string> {
  return (await db.query('SELECT starter_code FROM programming_exercises WHERE material_id=$1', [materialId])).rows[0].starter_code;
}
async function latest(materialId: string) {
  return (await db.query('SELECT id,status,score,compile_failed,compile_diagnostics,graded_at FROM submissions WHERE material_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1', [materialId])).rows[0];
}
async function submit(page: Page, materialId: string, code: string) {
  const before = (await latest(materialId))?.id;
  await setCode(page, code);
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect.poll(async () => {
    const row = await latest(materialId);
    return Boolean(row && row.id !== before && row.graded_at);
  }, { timeout: 45_000 }).toBe(true);
  await expect(page.locator('#workspace-result-panel')).toBeVisible();
  return latest(materialId);
}

for (const name of ['C', 'CPP'] as const) {
  test(`${name}: real Run, Test, Submit, compile failure, crash and teacher review`, async ({ browser }) => {
    test.setTimeout(240_000);
    const f = fixture(), materialId = f.ids[name];
    const context = await browser.newContext({ storageState: f.auth.student });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    const pyodide: string[] = [];
    page.on('request', request => { if (/pyodide.*\.(wasm|js)/.test(request.url())) pyodide.push(request.url()); });
    await page.goto(routes.academyLearnExercise(f.slug, materialId, { classId: f.ids.class }));
    await expect.poll(() => language(page)).toBe(name === 'C' ? 'c' : 'cpp');
    // The problem's own program, whatever an earlier test saved as this
    // student's code (the line-by-line Run test uses the same C problem).
    await setCode(page, await starterCode(materialId));
    // As in Python: Run starts the program; when it waits for input the
    // terminal takes a line, and Enter carries on. No separate input box.
    await expect(page.getByRole('textbox', { name: 'Program input', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    const input = page.getByRole('textbox', { name: 'Program input', exact: true });
    await input.fill('40 2');
    await input.press('Enter');
    await expect(page.locator('#workspace-terminal-panel')).toContainText('The program finished.', { timeout: 45_000 });
    await expect(page.locator('#workspace-terminal-panel')).toContainText('42');
    await page.getByRole('button', { name: 'Test run', exact: true }).click();
    await expect(page.locator('#workspace-terminal-panel')).toContainText('Sample 1 passed.');
    const correct = await submit(page, materialId, f.sources[name]);
    expect(correct.score).toBe(100);
    await expect(page.getByTestId('result-passed')).toContainText('2 / 2');

    const failure = await submit(page, materialId, 'int main( {\n');
    expect(failure.compile_failed).toBe(true);
    expect(failure.compile_diagnostics).toMatch(/error:/);
    await expect(page.locator('#workspace-result-panel')).toContainText('Compile error');
    await expect(page.locator('#workspace-result-panel')).toContainText('error:');

    const crash = await submit(page, materialId, 'int main(void) { return 3; }\n');
    await expect(page.locator('#workspace-result-panel')).toContainText('exit code 3');
    const cases = (await db.query('SELECT is_sample,exit_code,outcome FROM submission_cases WHERE submission_id=$1 ORDER BY position', [crash.id])).rows;
    expect(cases).toEqual([
      { is_sample: true, exit_code: 3, outcome: 'RUNTIME_ERROR' },
      { is_sample: false, exit_code: 3, outcome: 'RUNTIME_ERROR' },
    ]);
    // Read the actual browser payload: hidden termination must not be projected.
    const resultResponse = await page.request.post('http://127.0.0.1:4317/api/rpc/learn/getSubmission', {
      headers: { Authorization: 'Bearer ' + JSON.parse(Buffer.from(f.auth.student.cookies.find((c: any) => c.name === 'sb-127-auth-token').value.slice(7), 'base64url').toString()).access_token },
      data: { json: { academyId: f.ids.academy, submissionId: crash.id } },
    });
    expect(resultResponse.ok()).toBe(true);
    const payload = (await resultResponse.json()).json;
    expect(payload.cases.find((c: any) => !c.isSample).exitCode).toBeNull();

    const teacherContext = await browser.newContext({ storageState: f.auth.teacher });
    const teacher = await teacherContext.newPage();
    const review = (id: string) => routes.academyTeachSubmission(f.slug, f.ids.class, f.ids.studentMembership, id);
    await teacher.goto(review(failure.id));
    await expect(teacher.getByRole('heading', { name: 'Compile error', exact: true })).toBeVisible();
    await expect(teacher.locator('main')).toContainText('error:');
    await expect.poll(() => language(teacher)).toBe(name === 'C' ? 'c' : 'cpp');
    await teacher.goto(review(crash.id));
    await expect(teacher.locator('main')).toContainText('exit code 3');
    await teacher.goto(`${routes.academyTeachProgress(f.slug, f.ids.class)}?view=students&student=${f.ids.studentMembership}&reviewMaterial=${materialId}&attempt=${failure.id}`);
    // A bookmark of the old in-dashboard review opens the student-work page.
    await teacher.waitForURL((url) => url.pathname.endsWith(`/students/${f.ids.studentMembership}/work/${materialId}`));
    await teacher.getByRole('tab', { name: 'Saved submission result', exact: true }).click();
    await expect(teacher.getByRole('tab', { name: 'Saved submission result', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(teacher.locator('pre:visible').filter({ hasText: 'Compile error' })).toContainText('error:');
    await expect.poll(() => language(teacher)).toBe(name === 'C' ? 'c' : 'cpp');
    await teacher.screenshot({ path: test.info().outputPath(name + '-compile-history.png'), fullPage: true });
    await teacher.goto(routes.academyTeachStudentLive(f.slug, f.ids.class, f.ids.studentMembership));
    await expect(teacher.locator('body')).toContainText('Local student');
    await expect(teacher.getByRole('button', { name: 'Run', exact: true })).toHaveCount(0);
    expect(pyodide).toEqual([]);
    expect(errors).toEqual([]);
    await teacherContext.close();
    await context.close();
  });
}

test('a student\'s C Run reads line after line like a terminal, and takes a pasted block with Ctrl+D', async ({ browser }) => {
  const f = fixture();
  const context = await browser.newContext({ storageState: f.auth.student });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const starts: string[] = [];
  page.on('request', request => { if (request.url().includes('startRunCheck')) starts.push(request.postData() ?? ''); });
  await page.goto(routes.academyLearnExercise(f.slug, f.ids.C, { classId: f.ids.class }));
  // Prompts with no newline and no fflush, as students write them.
  await setCode(page, [
    '#include <stdio.h>',
    'int main(void) {',
    '  int n, x, total = 0, words = 0; char w[64];',
    '  printf("How many? "); if (scanf("%d", &n) != 1) return 1;',
    '  for (int i = 1; i <= n; i++) { printf("Number %d: ", i); scanf("%d", &x); total += x; }',
    '  printf("Total %d\\nWords, then Ctrl+D:\\n", total);',
    '  while (scanf("%63s", w) == 1) words++;',
    '  printf("Words %d\\n", words);',
    '  return 0;',
    '}',
  ].join('\n'));
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  const terminal = page.locator('#workspace-terminal-panel');
  const input = page.getByRole('textbox', { name: 'Program input', exact: true });
  // Each prompt is on screen before its line is typed, as in a terminal.
  for (const [prompt, line] of [['How many? ', '3'], ['Number 1: ', '10'], ['Number 2: ', '20'], ['Number 3: ', '12']]) {
    await expect(terminal).toContainText(prompt, { timeout: 45_000 });
    await input.fill(line);
    await input.press('Enter');
  }
  await expect(terminal).toContainText('Words, then Ctrl+D:', { timeout: 45_000 });
  // Enter sends a staged block as one batch. This program reads to EOF, so it
  // prompts again and Ctrl+D can end the input separately.
  await input.evaluate((field, text) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, 'alpha beta\ngamma');
  await expect(input).toHaveValue('alpha beta\ngamma');
  expect(starts).toHaveLength(5);
  await input.press('Enter');
  await expect.poll(() => starts.length).toBe(6);
  expect(JSON.parse(starts[5]).json.stdin).toContain('alpha beta\ngamma\n');
  await expect(input).toHaveValue('', { timeout: 45_000 });
  await input.press('Control+d');
  await expect(terminal).toContainText('The program finished.', { timeout: 45_000 });
  const transcript = await terminal.innerText();
  // One transcript that carried on, not one restarted for every line.
  expect(transcript.match(/How many\?/g)).toHaveLength(1);
  for (const text of ['How many? 3', 'Number 1: 10', 'Number 3: 12', 'Total 42', 'Words 3']) expect(transcript).toContain(text);
  // The start, four typed lines, the pasted block, and EOF:
  // each a request of its own, every later one naming the step it continues.
  expect(starts).toHaveLength(7);
  expect(starts.filter(body => body.includes('"continues"'))).toHaveLength(6);
  expect(new Set(starts.map(body => /"clientRequestId":"([^"]+)"/.exec(body)?.[1])).size).toBe(7);
  expect(errors).toEqual([]);
  await context.close();
});

test('C++ submits all ten cases through the native worker', async ({ browser }) => {
  const f = fixture();
  const context = await browser.newContext({ storageState: f.auth.student });
  const page = await context.newPage();
  await page.goto(routes.academyLearnExercise(f.slug, f.ids.CPP10, { classId: f.ids.class }));
  const result = await submit(page, f.ids.CPP10, f.sources.CPP);
  expect(result.score).toBe(100);
  await expect(page.getByTestId('result-passed')).toContainText('10 / 10');
  expect((await db.query('SELECT count(*)::int AS count FROM submission_cases WHERE submission_id=$1 AND outcome=$2', [result.id, 'PASSED'])).rows[0].count).toBe(10);
  await context.close();
});

test('a submission brings its own result to the page, also after a reload in the middle of grading', async ({ browser }) => {
  const f = fixture(), id = f.ids.CPP10;
  const context = await browser.newContext({ storageState: f.auth.student });
  const page = await context.newPage();
  const calls: string[] = [];
  page.on('request', request => {
    const name = /\/learn\/(submit|getSubmission|getLatestSubmission)$|\/(stream)$/.exec(new URL(request.url()).pathname);
    if (name) calls.push(name[1] ?? name[2]);
  });
  const url = routes.academyLearnExercise(f.slug, id, { classId: f.ids.class });
  await page.goto(url);
  await expect(page.getByRole('button', { name: 'Submit', exact: true })).toBeEnabled();
  // Ten tests of 0.4 s each leave time to look at the page and to reload it.
  const slow = (answer: string) => `#include <iostream>\n#include <unistd.h>\nint main() { int a, b; std::cin >> a >> b; usleep(400000); std::cout << ${answer}; } // ${Date.now()}\n`;

  calls.length = 0;
  await submit(page, id, slow('a + b'));
  await expect(page.getByTestId('result-passed')).toContainText('10 / 10');
  await expect(page.getByRole('button', { name: 'Submit', exact: true })).toBeEnabled();
  // Long enough for a late read of the result or of the summary to show up.
  await page.waitForTimeout(3_000);
  // Opening the page reads the summary once, sometimes after Submit is ready.
  expect(calls.slice(calls.indexOf('submit'))).toEqual(['submit', 'stream']);

  const before = (await latest(id)).id;
  await setCode(page, slow('a + b + 1'));
  // The row can exist before the first page has sent its stream request.
  // Count that request on the original page, then measure the reload alone.
  const originalStream = page.waitForRequest(request => {
    const path = new URL(request.url()).pathname;
    return path.startsWith('/api/learn/submissions/') && path.endsWith('/stream') && !path.includes(before);
  });
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  const stream = await originalStream;
  const running = await latest(id);
  expect(running.id).not.toBe(before);
  expect(new URL(stream.url()).pathname).toBe(`/api/learn/submissions/${running.id}/stream`);
  calls.length = 0;
  await page.reload();
  expect((await latest(id)).graded_at, 'reloaded while grading').toBeNull();
  // Nobody presses Submit again: the page follows the attempt it finds.
  await expect(page.getByTestId('result-passed')).toContainText('0 / 10', { timeout: 45_000 });
  expect(await latest(id)).toMatchObject({ id: running.id, score: 0 });
  // The summary says that an attempt is running, and the stream brings the rest.
  expect(calls).toEqual(['getLatestSubmission', 'stream']);
  await context.close();
});

test('repeated C++ checks keep every polling response valid', async ({ request }) => {
  const f = fixture();
  const session = JSON.parse(Buffer.from(f.auth.student.cookies.find((c: any) => c.name === 'sb-127-auth-token').value.slice(7), 'base64url').toString());
  const headers = { Authorization: 'Bearer ' + session.access_token };
  const invalidResponses: string[] = [];
  for (let index = 0; index < 20; index++) {
    const accepted = await request.post('http://127.0.0.1:4317/api/rpc/learn/startSampleCheck', {
      headers, data: { json: { academyId: f.ids.academy, classId: f.ids.class, materialId: f.ids.CPP, workspaceRevision: 1, position: 1, code: f.sources.CPP, clientRequestId: crypto.randomUUID() } },
    });
    expect(accepted.ok(), await accepted.text()).toBe(true);
    const { checkId } = (await accepted.json()).json;
    await expect.poll(async () => {
      const response = await request.post('http://127.0.0.1:4317/api/rpc/learn/getSampleCheck', { headers, data: { json: { academyId: f.ids.academy, checkId } } });
      if (!response.ok()) {
        invalidResponses.push(`${response.status()}: ${await response.text()}`);
        return false;
      }
      const view = (await response.json()).json;
      if (view.status === 'QUEUED' || view.status === 'RUNNING') return false;
      expect(view.status).toBe('COMPLETED');
      expect(view.result.outcome).toBe('PASSED');
      return true;
    }, { timeout: 15_000, intervals: [10, 20, 50] }).toBe(true);
  }
  expect(invalidResponses).toEqual([]);
});

test('a course is Python or C/C++, and a C/C++ problem chooses C or C++', async ({ browser }) => {
  const f = fixture();
  const context = await browser.newContext({ storageState: f.auth.manager });
  const page = await context.newPage();
  // A new problem in a C/C++ course starts in C, and its author can make it C++.
  await page.goto(`${routes.academyCourse(f.slug, f.ids.courseCpp)}/lectures/${f.ids.lectureCpp}/exercises/new`);
  await expect.poll(() => language(page)).toBe('c');
  await page.getByRole('button', { name: 'C++', exact: true }).click();
  await expect.poll(() => language(page)).toBe('cpp');
  await expect.poll(() => page.evaluate(() => (window as any).monaco?.editor.getModels()[0]?.getValue())).toContain('#include <iostream>');
  await page.screenshot({ path: test.info().outputPath('cpp-authoring.png'), fullPage: true });

  // Creating a course offers Python, C / C++ or Web, with no academy switch.
  await page.goto(routes.academyCourses(f.slug));
  await page.getByRole('button', { name: 'New course' }).click();
  await page.getByLabel('Course title').fill('Pointers in C');
  const courseType = page.getByRole('button', { name: /^Course type/ });
  await expect(courseType).toContainText('Python');
  await courseType.click();
  await expect(page.getByRole('menuitemradio')).toHaveCount(4);
  await page.getByRole('menuitemradio', { name: /C \/ C\+\+/ }).click();
  await expect(courseType).toContainText('C / C++');
  await page.screenshot({ path: test.info().outputPath('course-language.png'), fullPage: true });
  await page.getByRole('button', { name: 'Create and open' }).click();
  await expect.poll(async () =>
    (await db.query('SELECT language::text FROM courses WHERE academy_id=$1 AND title=$2', [f.ids.academy, 'Pointers in C'])).rows[0]?.language,
  ).toBe('C_CPP');
  await context.close();
});

test('staff practice runs and tests C and C++ on the server, as the staff member\'s own', async ({ browser }) => {
  const f = fixture();
  const context = await browser.newContext({ storageState: f.auth.manager });
  const page = await context.newPage();
  // A manager opens a problem in staff practice: no class, their own copy.
  await page.goto(routes.academyLearnExercise(f.slug, f.ids.CPP));
  await expect(page.getByText('Your practice does not affect student grades or points.')).toBeVisible();
  await expect.poll(() => language(page)).toBe('cpp');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  const input = page.getByRole('textbox', { name: 'Program input', exact: true });
  await input.fill('40 2');
  await input.press('Enter');
  await expect(page.locator('#workspace-terminal-panel')).toContainText('The program finished.', { timeout: 45_000 });
  await expect(page.locator('#workspace-terminal-panel')).toContainText('42');
  await page.getByRole('button', { name: 'Test run', exact: true }).click();
  await expect(page.locator('#workspace-terminal-panel')).toContainText('Sample 1 passed.', { timeout: 45_000 });
  // Practice checks are never submissions.
  expect((await db.query('SELECT count(*)::int AS n FROM submissions WHERE material_id=$1 AND user_id=$2', [f.ids.CPP, f.ids.manager])).rows[0].n).toBe(0);
  await page.screenshot({ path: test.info().outputPath('cpp-staff-practice.png'), fullPage: true });
  await context.close();
});

test('the teacher\'s pointer reaches the student on a C/C++ problem', async ({ browser }) => {
  const f = fixture();
  // Unequal screens, as in monitoring-pointer-parity.spec.ts: the arrow must
  // land on the same content, not at the same fraction of a pane.
  const studentContext = await browser.newContext({ storageState: f.auth.student, viewport: { width: 1280, height: 640 } });
  const teacherContext = await browser.newContext({ storageState: f.auth.teacher, viewport: { width: 1600, height: 900 } });
  const student = await studentContext.newPage();
  const teacher = await teacherContext.newPage();
  await student.goto(routes.academyLearnExercise(f.slug, f.ids.C, { classId: f.ids.class }));
  await expect(student.locator('[data-collab-surface="statement"]')).toBeVisible();
  await teacher.goto(routes.academyTeachStudentLive(f.slug, f.ids.class, f.ids.studentMembership));
  await expect(teacher.locator('[data-collab-surface="statement"]')).toBeVisible();
  // The shared coordinate space exists only once both share the document.
  for (const page of [student, teacher])
    await expect(page.locator('[data-collab-canvas="statement"]')).toHaveCount(1);
  const material = (page: Page) => page.locator('[data-collab-canvas="statement"]').getAttribute('data-collab-material');
  expect(await material(student)).toBe(await material(teacher));
  // The description is in a sandboxed frame; the examples are in the page.
  const target = (page: Page) => page.getByTestId('problem-statement').getByText('Example 1', { exact: true }).first();
  const aim = (await target(teacher).boundingBox())!;
  const peer = student.getByTestId('peer-pointer');
  await expect.poll(async () => {
    // Re-moved every poll: the arrow fades after three seconds of stillness.
    await teacher.mouse.move(aim.x + aim.width / 2, aim.y + aim.height / 2);
    return peer.count();
  }, { timeout: 30_000, intervals: [250] }).toBeGreaterThan(0);
  const arrow = (await peer.boundingBox())!;
  const there = (await target(student).boundingBox())!;
  expect(arrow.x).toBeGreaterThanOrEqual(there.x - 4);
  expect(arrow.x).toBeLessThanOrEqual(there.x + there.width + 4);
  expect(arrow.y).toBeGreaterThanOrEqual(there.y - 4);
  expect(arrow.y).toBeLessThanOrEqual(there.y + there.height + 4);
  await teacherContext.close();
  await studentContext.close();
});

/**
 * Submit-click-to-visible-result, apart from page loading, for a cold compile
 * and for resubmitting the same code (the compiled program is reused). Each
 * measured submission flips the visible result between a wrong program
 * (0 / N) and the right one (N / N), so the clock stops on the new result and
 * never on the previous one. A functional smoke on one machine, not capacity.
 */
test('Submit timings: cold compile and cached resubmission, apart from page load', async ({ browser }) => {
  test.setTimeout(240_000);
  const f = fixture();
  const salt = `${Date.now()}`;
  const programs = {
    C: {
      material: f.ids.C, cases: 2,
      right: `#include <stdio.h>\nint main(void) { int a, b; if (scanf("%d %d", &a, &b) != 2) return 1; printf("%d\\n", a + b); return 0; } // ${salt}\n`,
      wrong: `#include <stdio.h>\nint main(void) { int a, b; if (scanf("%d %d", &a, &b) != 2) return 1; printf("%d\\n", a + b + 1); return 0; } // ${salt}\n`,
    },
    'C++ <iostream>': {
      material: f.ids.CPP10, cases: 10,
      right: `#include <iostream>\nint main() { long long a, b; if (!(std::cin >> a >> b)) return 1; std::cout << a + b << "\\n"; } // ${salt}\n`,
      wrong: `#include <iostream>\nint main() { long long a, b; if (!(std::cin >> a >> b)) return 1; std::cout << a + b + 1 << "\\n"; } // ${salt}\n`,
    },
  };
  const report: Record<string, unknown> = {
    conditions: { host: process.platform + '/' + process.arch, cpus: (await import('node:os')).cpus().length, runner: process.env.GITHUB_ACTIONS ? 'github-actions' : 'local', note: 'one student, idle disposable fixture; not classroom capacity' },
  };
  for (const [label, p] of Object.entries(programs)) {
    const context = await browser.newContext({ storageState: f.auth.student });
    const page = await context.newPage();
    const loadStarted = Date.now();
    await page.goto(routes.academyLearnExercise(f.slug, p.material, { classId: f.ids.class }));
    await expect(page.locator('.monaco-editor').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Submit', exact: true })).toBeEnabled();
    const pageLoadMs = Date.now() - loadStarted;
    const measure = async (code: string, passed: number, kind: 'cold' | 'cached') => {
      const before = (await latest(p.material))?.id;
      await setCode(page, code);
      const clicked = Date.now();
      await page.getByRole('button', { name: 'Submit', exact: true }).click();
      // While grading the header says "Judge running" and the count climbs
      // from 0, so the clock stops only on the final verdict with its count.
      // Alternating wrong and right programs makes that verdict new each time.
      await expect(page.getByTestId('result-hero')).toContainText(passed === p.cases ? 'Accepted' : 'Not accepted', { timeout: 60_000 });
      await expect(page.getByTestId('result-passed')).toContainText(`${passed} / ${p.cases}`, { timeout: 1_000 });
      const clickToVisibleMs = Date.now() - clicked;
      const row = (await db.query('SELECT id, created_at, started_at, graded_at FROM submissions WHERE material_id=$1 ORDER BY created_at DESC, id DESC LIMIT 1', [p.material])).rows[0];
      expect(row.id).not.toBe(before);
      expect(row.graded_at).not.toBeNull();
      const at = (value: Date) => new Date(value).getTime();
      // Admission to commit, split into the queue and the grading itself.
      return { kind, passed, clickToVisibleMs, serverMs: at(row.graded_at) - at(row.created_at),
        queueMs: at(row.started_at) - at(row.created_at), gradingMs: at(row.graded_at) - at(row.started_at) };
    };
    const runs = [
      await measure(p.wrong, 0, 'cold'),
      await measure(p.right, p.cases, 'cold'),
      await measure(p.wrong, 0, 'cached'),
      await measure(p.right, p.cases, 'cached'),
    ];
    report[label] = { cases: p.cases, pageLoadMs, runs };
    await context.close();
  }
  console.log('SUBMIT_TIMINGS ' + JSON.stringify(report));
  mkdirSync(resolve('test-results/c-cpp-browser'), { recursive: true });
  writeFileSync(resolve('test-results/c-cpp-browser/timings.json'), JSON.stringify(report, null, 2));
});

/** One file of a multi-file editor, by its project path. */
async function setFile(page: Page, path: string, content: string) {
  await expect.poll(() => page.evaluate(([name, next]) => {
    const model = (window as any).monaco?.editor.getModels().find((item: any) => item.uri.path.endsWith('/' + name));
    if (!model) return false;
    model.setValue(next);
    return true;
  }, [path, content] as const)).toBe(true);
}

test('a multi-file C++ problem: tabs, a read-only header, Run, Test, Submit and per-file errors', async ({ browser }) => {
  test.setTimeout(240_000);
  const f = fixture(), materialId = f.ids.MULTI;
  const context = await browser.newContext({ storageState: f.auth.student });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(routes.academyLearnExercise(f.slug, materialId, { classId: f.ids.class }));

  // Elice's Week 9 layout: three tabs, the file list open, the hidden file nowhere.
  for (const path of ['main.cpp', 'sum.c', 'sum.h']) await expect(page.getByRole('tab', { name: path })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Files' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText('checks.c');
  expect(await page.content()).not.toContain('cove_hidden_marker');
  await page.getByRole('tab', { name: 'sum.h' }).click();
  await expect(page.getByRole('note').filter({ hasText: 'This file is read-only.' })).toBeVisible();

  // Run compiles the three files on the real grader and takes typed input.
  await setFile(page, 'sum.c', '#include "sum.h"\n\nint sum(int a, int b) {\n    return a + b;\n}\n');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  const input = page.getByRole('textbox', { name: 'Program input', exact: true });
  await input.fill('3 5');
  await input.press('Enter');
  await expect(page.locator('#workspace-terminal-panel')).toContainText('The program finished.', { timeout: 45_000 });
  await expect(page.locator('#workspace-terminal-panel')).toContainText('8');
  // The banner names the compiled files a student may know of: never the hidden one.
  await expect(page.locator('#workspace-terminal-panel')).toContainText('g++ main.cpp sum.c -o main');
  await page.getByRole('button', { name: 'Test run', exact: true }).click();
  await expect(page.locator('#workspace-terminal-panel')).toContainText('Sample 1 passed.');

  // Submit: the learner's files, never the hidden one, frozen with a version 6 policy.
  const before = (await latest(materialId))?.id;
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect.poll(async () => { const row = await latest(materialId); return Boolean(row && row.id !== before && row.graded_at); }, { timeout: 45_000 }).toBe(true);
  const correct = await latest(materialId);
  expect(correct.score).toBe(100);
  const stored = (await db.query('SELECT code, grading_policy_snapshot FROM submissions WHERE id=$1', [correct.id])).rows[0];
  expect(stored.code.startsWith('//@cove-file main.cpp\n')).toBe(true);
  expect(stored.code).not.toContain('cove_hidden_marker');
  expect(stored.grading_policy_snapshot.version).toBe(6);

  // A mistake in sum.c is reported against sum.c.
  await setFile(page, 'sum.c', '#include "sum.h"\n\nint sum(int a, int b) {\n    return a + b\n}\n');
  await page.getByRole('button', { name: 'Test run', exact: true }).click();
  await expect(page.locator('#workspace-terminal-panel')).toContainText('sum.c:4', { timeout: 45_000 });
  await expect(page.getByRole('tab', { name: /sum\.c/ }).getByLabel('Has errors')).toBeVisible();

  // A file the student adds is theirs to keep, and marked as not compiled.
  await page.getByRole('button', { name: 'New file', exact: true }).click();
  await page.getByRole('navigation', { name: 'Files' }).getByRole('textbox').fill('extra.c');
  await page.getByRole('navigation', { name: 'Files' }).getByRole('textbox').press('Enter');
  await expect(page.getByRole('navigation', { name: 'Files' })).toContainText('Not compiled');
  await page.screenshot({ path: test.info().outputPath('multi-file-workspace.png'), fullPage: true });

  // The teacher reads the attempt as files.
  const teacherContext = await browser.newContext({ storageState: f.auth.teacher });
  const teacher = await teacherContext.newPage();
  await teacher.goto(routes.academyTeachSubmission(f.slug, f.ids.class, f.ids.studentMembership, correct.id));
  for (const path of ['main.cpp', 'sum.c', 'sum.h']) await expect(teacher.getByRole('tab', { name: path })).toBeVisible();
  await expect(teacher.locator('body')).not.toContainText('checks.c');
  await teacher.screenshot({ path: test.info().outputPath('multi-file-teacher-review.png'), fullPage: true });
  expect(errors).toEqual([]);
  await teacherContext.close();
  await context.close();
});

test('a live code pointer lands on the same code in a multi-file problem, and names the file when it is elsewhere', async ({ browser }) => {
  test.setTimeout(120_000);
  const f = fixture();
  const studentContext = await browser.newContext({ storageState: f.auth.student, viewport: { width: 1280, height: 720 } });
  const teacherContext = await browser.newContext({ storageState: f.auth.teacher, viewport: { width: 1600, height: 900 } });
  const student = await studentContext.newPage();
  const teacher = await teacherContext.newPage();
  await student.goto(routes.academyLearnExercise(f.slug, f.ids.MULTI, { classId: f.ids.class }));
  await expect(student.getByRole('tab', { name: 'main.cpp' })).toBeVisible();
  await student.getByRole('tab', { name: 'main.cpp' }).click();
  await teacher.goto(routes.academyTeachStudentLive(f.slug, f.ids.class, f.ids.studentMembership));
  await expect(teacher.getByRole('tab', { name: 'main.cpp' })).toBeVisible({ timeout: 30_000 });
  await teacher.getByRole('tab', { name: 'main.cpp' }).click();

  // A token both editors show, in the same file: the arrow lands on it.
  // Measured inside each attempt: Monaco re-renders its lines as the shared
  // document settles, so a box taken once can belong to a detached node.
  const token = (page: Page) => page.locator('[data-collab-surface="editor"] .view-lines span').filter({ hasText: /^scanf$/ }).first();
  const hover = async (target: ReturnType<typeof token>) => {
    const box = await target.boundingBox().catch(() => null);
    if (box) await teacher.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  };
  await expect(token(teacher)).toBeVisible({ timeout: 30_000 });
  const peer = student.getByTestId('peer-pointer');
  await expect.poll(async () => {
    await hover(token(teacher));
    return peer.count();
  }, { timeout: 30_000, intervals: [250] }).toBeGreaterThan(0);
  const arrow = (await peer.boundingBox())!;
  const there = (await token(student).boundingBox())!;
  expect(arrow.x).toBeGreaterThanOrEqual(there.x - 6);
  expect(arrow.x).toBeLessThanOrEqual(there.x + there.width + 6);
  expect(arrow.y).toBeGreaterThanOrEqual(there.y - 6);
  expect(arrow.y).toBeLessThanOrEqual(there.y + there.height + 6);

  // The teacher moves to sum.c: the student, still on main.cpp, is told which file.
  await teacher.getByRole('tab', { name: 'sum.c' }).click();
  const sumToken = teacher.locator('[data-collab-surface="editor"] .view-lines span').filter({ hasText: /^sum$/ }).first();
  await expect(sumToken).toBeVisible();
  const marker = student.getByRole('tab', { name: /sum\.c/ }).getByLabel('A live pointer is in this file');
  await expect.poll(async () => {
    await hover(sumToken);
    return marker.count();
  }, { timeout: 30_000, intervals: [250] }).toBeGreaterThan(0);
  await student.screenshot({ path: test.info().outputPath('multi-file-pointer-elsewhere.png') });
  await teacherContext.close();
  await studentContext.close();
});

test('Java course selection, starter and project authoring', async ({ browser }) => {
  test.setTimeout(240_000);
  const f = fixture();
  const manager = await browser.newContext({ storageState: f.auth.manager, viewport: { width: 1440, height: 980 } });
  const page = await manager.newPage();
  await page.goto(routes.academyCourses(f.slug));
  await page.getByRole('button', { name: 'New course' }).click();
  await page.getByLabel('Course title').fill('Java Programming');
  const type = page.getByRole('button', { name: /^Course type/ });
  await type.click();
  await page.getByRole('menuitemradio', { name: /Java 8/ }).click();
  await expect(type).toContainText('Java');
  await page.screenshot({ path: test.info().outputPath('java-course.png') });
  await page.getByRole('button', { name: 'Create and open' }).click();
  await expect.poll(async () => (await db.query("SELECT language FROM courses WHERE academy_id=$1 AND title='Java Programming'", [f.ids.academy])).rows[0]?.language).toBe('JAVA');
  await page.goto(`${routes.academyCourse(f.slug, f.ids.courseJava)}/lectures/${f.ids.lectureJava}/exercises/new`);
  await expect.poll(() => language(page)).toBe('java');
  await expect(page.getByRole('radio', { name: 'Several files' })).toBeChecked();
  await expect(page.getByText(/javac --release 8.*Main.java .*java Main/)).toBeVisible();
  await page.getByRole('button', { name: 'Main.java + Calculator.java', exact: true }).click();
  await expect(page.getByText(/javac --release 8.*Main.java Calculator.java.*java Main/)).toBeVisible();
  await page.getByText('Choose the Java files', { exact: false }).evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top - 145));
  await expect(page.locator('.view-lines').filter({ hasText: 'Calculator.add' }).first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('java-author.png') });
  await manager.close();
});

test('Java workspace preserves multi-file edits and shared tabs', async ({ browser }) => {
  test.setTimeout(240_000);
  const f = fixture();
  const student = await browser.newContext({ storageState: f.auth.student, viewport: { width: 1760, height: 980 } });
  const page = await student.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(routes.academyLearnExercise(f.slug, f.ids.JAVA, { classId: f.ids.class }));
  await expect(page.getByRole('tab', { name: 'Main.java' })).toBeVisible();
  await expect(page.getByRole('note').filter({ hasText: 'This file is read-only.' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).monaco?.editor.getModels()
    .filter((model: any) => model.uri.path.endsWith('.java')).map((model: any) => model.getLanguageId()))).toEqual(['java', 'java', 'java']);
  const files = page.getByRole('navigation', { name: 'Files' });
  await expect(files).toContainText('Not compiled');
  await expect(page.locator('.view-lines').filter({ hasText: 'Calculator.add' }).first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('java-workspace.png') });
  await page.getByRole('tab', { name: 'Calculator.java' }).click();
  await setFile(page, 'Calculator.java', 'public class Calculator {\n    public static int add(int a, int b) {\n        int sum = a + b;\n        return sum;\n    }\n}');
  await page.getByRole('tab', { name: 'Main.java' }).click();
  await page.getByRole('button', { name: 'New file', exact: true }).click();
  await files.getByRole('textbox').fill('Extra.java');
  await files.getByRole('textbox').press('Enter');
  await setFile(page, 'Extra.java', 'class Helper {}');
  await files.getByRole('button', { name: 'Extra.java ⋮' }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await files.getByRole('textbox').fill('Helper.java');
  await files.getByRole('textbox').press('Enter');
  await expect(files).toContainText('Helper.java');
  await expect.poll(async () => (await db.query('SELECT code FROM exercise_drafts WHERE material_id=$1', [f.ids.JAVA])).rows[0]?.code).toContain('Helper.java');
  await page.reload();
  await expect(files).toContainText('Helper.java');
  await page.getByRole('tab', { name: 'Calculator.java' }).click();
  await expect(page.locator('.view-lines').filter({ hasText: /return\s+sum/ }).first()).toBeVisible();
  const staff = await browser.newContext({ storageState: f.auth.teacher, viewport: { width: 1840, height: 1130 } });
  const teacher = await staff.newPage();
  await teacher.goto(routes.academyTeachStudentLive(f.slug, f.ids.class, f.ids.studentMembership));
  const helper = teacher.getByRole('button', { name: 'Helper.java Not compiled', exact: true });
  await expect(helper).toBeVisible();
  await helper.click();
  await expect(teacher.getByRole('tab', { name: 'Helper.java' })).toBeVisible();
  await teacher.getByRole('tab', { name: 'Calculator.java' }).click();
  await expect(teacher.locator('.view-lines').filter({ hasText: /return\s+sum/ }).first()).toBeVisible();
  await setFile(page, 'Calculator.java', 'public class Calculator {\n    public static int add(int a, int b) {\n        int total = a + b;\n        return total;\n    }\n}');
  await expect(teacher.locator('.view-lines').filter({ hasText: /return\s+total/ }).first()).toBeVisible();
  await teacher.screenshot({ path: test.info().outputPath('java-teacher.png') });
  await staff.close();
  await student.close();
});

test('Java execution with Scanner, public Test, file diagnostics and runtime errors', async ({ browser }) => {
  test.setTimeout(180_000);
  const f = fixture(), id = f.ids.JAVA;
  const ctx = await browser.newContext({ storageState: f.auth.student, viewport: { width: 1580, height: 940 } });
  const page = await ctx.newPage();
  const checks = async () => (await db.query('SELECT status,attempt_count,best_passed FROM student_exercise_progress WHERE material_id=$1', [id])).rows;
  await page.goto(routes.academyLearnExercise(f.slug, id, { classId: f.ids.class }));
  const before = await checks();
  const terminal = page.locator('#workspace-terminal-panel');
  const run = page.getByRole('button', { name: 'Run', exact: true });
  const sample = page.getByRole('button', { name: 'Test run', exact: true });
  const input = page.getByRole('textbox', { name: 'Program input', exact: true });
  const code = (statement: string) => 'public class Calculator {\n    public static int add(int a, int b) {\n        ' + statement + '\n    }\n}';
  await page.getByRole('tab', { name: 'Calculator.java' }).click();
  await setFile(page, 'Calculator.java', code('return a + b;'));
  await setFile(page, 'Notes.java', 'deliberately invalid excluded source');
  const start = Date.now();
  await run.click();
  await expect(input).toBeVisible();
  const ready = Date.now();
  await input.fill('14 28');
  await input.press('Enter');
  await expect(terminal).toContainText('The program finished.');
  const printed = Date.now();
  await expect(terminal).toContainText('42');
  await expect(terminal).toContainText('Main.java Calculator.java');
  await page.screenshot({ path: test.info().outputPath('java-run.png') });
  const check = Date.now();
  await sample.click();
  await expect(terminal).toContainText('Sample 1 passed.');
  console.log('Java UI ms', { runToInput: ready - start, enterToResult: printed - ready, cachedTest: Date.now() - check });
  await page.screenshot({ path: test.info().outputPath('java-test.png') });
  await setFile(page, 'Calculator.java', code('return a - b;'));
  await sample.click();
  await expect(terminal).toContainText('Sample 1 did not match.');
  await setFile(page, 'Calculator.java', code('return a + b'));
  await page.getByRole('tab', { name: 'Main.java' }).click();
  await sample.click();
  await expect(terminal).toContainText('Calculator.java:3:');
  await expect(page.getByRole('tab', { name: /Calculator.java/ }).getByLabel('Has errors')).toBeVisible();
  await expect(page.getByRole('tab', { name: /Calculator.java/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.cove-error-line').first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('java-error.png') });
  await setFile(page, 'Calculator.java', code('throw new IllegalArgumentException("Bad number");'));
  await sample.click();
  await expect(terminal).toContainText('IllegalArgumentException: Bad number');
  await expect(terminal).toContainText('Calculator.java:3');
  await page.screenshot({ path: test.info().outputPath('java-exception.png') });
  await setFile(page, 'Calculator.java', code('return a + b;'));
  await setFile(page, 'Notes.java', '// This file is excluded from compilation.\n');
  await sample.click();
  await expect(terminal).toContainText('Sample 1 passed.');
  expect(await latest(id)).toBeUndefined();
  expect(await checks()).toEqual(before);
  await ctx.close();
});

test('Java execution with BufferedReader, multiline paste and EOF', async ({ browser }) => {
  const f = fixture(), id = f.ids.JAVA_IO;
  const ctx = await browser.newContext({ storageState: f.auth.student, viewport: { width: 1580, height: 940 } });
  const page = await ctx.newPage();
  await page.goto(routes.academyLearnExercise(f.slug, id, { classId: f.ids.class }));
  const terminal = page.locator('#workspace-terminal-panel');
  const input = page.getByRole('textbox', { name: 'Program input', exact: true });
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(terminal).toContainText('Enter numbers:');
  await input.evaluate(field => {
    const data = new DataTransfer();
    data.setData('text/plain', '10\n12\n20');
    field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await input.press('Enter');
  await expect(input).toHaveValue('');
  await input.press('Control+d');
  await expect(terminal).toContainText('The program finished.');
  await expect(terminal).toContainText('Sum = 42');
  await page.screenshot({ path: test.info().outputPath('java-eof.png') });
  expect(await latest(id)).toBeUndefined();
  await ctx.close();
});

test('Java execution recovers a dropped status read and stops before rerun in staff practice', async ({ browser }) => {
  const f = fixture(), id = f.ids.JAVA_IO;
  const ctx = await browser.newContext({ storageState: f.auth.manager });
  const page = await ctx.newPage();
  await page.goto(routes.academyLearnExercise(f.slug, id));
  await expect(page.getByText('Your practice does not affect student grades or points.')).toBeVisible();
  const terminal = page.locator('#workspace-terminal-panel');
  const testRun = page.getByRole('button', { name: 'Test run', exact: true });
  const run = page.getByRole('button', { name: 'Run', exact: true });
  let starts = 0, dropped = 0;
  page.on('request', req => { if (req.url().includes('startPracticeSampleCheck')) starts++; });
  await page.route('**/*getSampleCheck*', route => {
    dropped++;
    return route.abort('connectionreset');
  }, { times: 1 });
  await testRun.click();
  await expect(terminal).toContainText('Sample 1 passed.');
  expect(dropped).toBe(1);
  expect(starts).toBe(1);
  await run.click();
  await expect(page.getByRole('textbox', { name: 'Program input', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(run).toBeEnabled();
  await testRun.click();
  await expect(terminal).toContainText('Sample 1 passed.');
  expect(starts).toBe(2);
  expect(await latest(id)).toBeUndefined();
  await ctx.close();
});

test('Java official grading, weighted scores, retries, progress and teacher review', async ({ browser }) => {
  test.setTimeout(240_000);
  const f = fixture(), id = f.ids.JAVA, learner = f.javaLearner;
  const storageState = f.auth[learner.name];
  const ctx = await browser.newContext({ storageState, viewport: { width: 1580, height: 1080 } });
  const page = await ctx.newPage();
  await page.goto(routes.academyLearnExercise(f.slug, id, { classId: f.ids.class }));
  await page.getByRole('tab', { name: /Calculator.java/ }).click();
  const initial = async () => (await db.query('SELECT attempt_count, best_score FROM student_exercise_progress WHERE material_id=$1 AND user_id=$2', [id, learner.userId])).rows[0];
  const attempts = (await initial())?.attempt_count ?? 0;
  const salt = Date.now();
  const timings: unknown[] = [];
  await page.evaluate(() => {
    const phases = new Set<string>();
    const timer = { started: 0, elapsed: 0, compilingSeen: false, phases };
    (window as any).javaTimer = timer;
    document.addEventListener('click', e => {
      if ((e.target as Element).closest('button')?.textContent?.trim() === 'Submit') {
        timer.started = performance.now();
        timer.elapsed = 0;
        timer.compilingSeen = false;
      }
    }, true);
    new MutationObserver(() => {
      const label = document.querySelector('[data-testid="result-hero"] h3')?.textContent;
      if (label) phases.add(label);
      if (label === 'Compiling your code') timer.compilingSeen = true;
      if (timer.started && !timer.elapsed && /[0-9]+ \/ 100/.test(document.querySelector('[data-testid="result-score"]')?.textContent ?? ''))
        timer.elapsed = Math.round(performance.now() - timer.started);
    }).observe(document.getElementById('workspace-result-panel')?.parentElement ?? document.body, { subtree: true, childList: true, characterData: true });
  });
  const panel = page.locator('#workspace-result-panel');
  const headers = { Authorization: 'Bearer ' + JSON.parse(Buffer.from(storageState.cookies.find((c: any) => c.name === 'sb-127-auth-token').value.slice(7), 'base64url').toString()).access_token };
  const url = 'http://127.0.0.1:4317/api/rpc/learn/';
  const send = async (statement: string, score: number, passed: number, name: string) => {
    await setFile(page, 'Calculator.java', 'public class Calculator {\n    public static int add(int a, int b) {\n        ' + statement + '\n    }\n}\n// ' + salt);
    const request = page.waitForRequest(req => req.url().endsWith('/learn/submit') && req.method() === 'POST');
    await page.getByRole('button', { name: 'Submit', exact: true }).click();
    const sent = await request;
    if (name === 'compile') {
      // A fast compile error can replace this heading between two Playwright
      // polls. Check what the DOM actually showed since this Submit click.
      await page.waitForFunction(() => (window as any).javaTimer.compilingSeen);
      await page.screenshot({ path: test.info().outputPath('java-compiling.png') });
    }
    await expect(page.getByTestId('result-score')).toHaveText(new RegExp('(^|[^0-9])' + score + ' / 100'), { timeout: 45000 });
    await expect(page.getByTestId('result-passed')).toContainText(passed + ' / 3');
    const elapsed = await page.evaluate(() => (window as any).javaTimer.elapsed);
    expect(elapsed).toBeGreaterThan(0);
    const row = (await db.query('SELECT id,score,compile_failed,applied_score_hundredths,grading_policy_snapshot,created_at,started_at,graded_at FROM submissions WHERE material_id=$1 AND user_id=$2 ORDER BY created_at DESC LIMIT 1', [id, learner.userId])).rows[0];
    expect(row).toMatchObject({ score, applied_score_hundredths: score * 100, grading_policy_snapshot: { version: 7, language: 'JAVA', runtime: { engine: 'native-java' }, project: { sources: ['Main.java', 'Calculator.java'] } } });
    timings.push({ name, elapsed });
    await page.screenshot({ path: test.info().outputPath('java-' + name + '.png') });
    return { id: row.id, body: sent.postDataJSON(), compileFailed: row.compile_failed };
  };
  const partial = await send('return 42;', 50, 1, 'partial');
  const read = await page.request.post(url + 'getSubmission', { headers, data: { json: { academyId: f.ids.academy, submissionId: partial.id } } });
  expect(read.ok()).toBe(true);
  const result = (await read.json()).json;
  expect(JSON.stringify(result)).not.toMatch(/31817|31115|16379|16792/);
  expect(result.cases.filter((c: any) => !c.isSample)).toEqual(Array(2).fill(expect.objectContaining({ input: null, expectedOutput: null, actualOutput: null })));
  const retry = await page.request.post(url + 'submit', { headers, data: partial.body });
  expect(retry.ok()).toBe(true);
  expect((await retry.json()).json.submissionId).toBe(partial.id);
  const success = await send('return a + b;', 100, 3, 'accepted');
  await send('return 42;', 50, 1, 'cached-partial');
  await send('return a + b;', 100, 3, 'cached-accepted');
  const failed = await send('return a + b', 0, 0, 'compile');
  expect(failed.compileFailed).toBe(true);
  await expect(panel).toContainText('Calculator.java:3:');
  await send('return a + b;', 100, 3, 'fixed');
  await send('throw new ArithmeticException();', 0, 0, 'runtime');
  await expect(panel).toContainText('exit code 1');
  await send('return a + b;', 100, 3, 'final');
  expect(await initial()).toMatchObject({ attempt_count: attempts + 8, best_score: 100 });
  const awards = (await db.query('SELECT count(*)::int AS n FROM point_awards WHERE material_id=$1 AND membership_id=$2', [id, learner.membershipId])).rows[0].n;
  expect(awards).toBe(1);
  expect(await page.evaluate(() => Array.from((window as any).javaTimer.phases))).toEqual(expect.arrayContaining(['Waiting for the judge', 'Compiling your code', 'Running test cases']));
  console.log('Java official ms', JSON.stringify(timings));
  await page.goto(routes.academyLearnExercise(f.slug, id, { classId: f.ids.class, submission: partial.id }));
  await expect(page.getByTestId('result-score')).toContainText('50 / 100');
  await page.getByRole('tab', { name: 'Calculator.java' }).click();
  await expect(page.locator('.view-lines').filter({ hasText: /return\s+42/ }).first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('java-history.png') });
  const staff = await browser.newContext({ storageState: f.auth.teacher, viewport: { width: 1600, height: 1070 } });
  const teacher = await staff.newPage();
  await teacher.goto(routes.academyTeachSubmission(f.slug, f.ids.class, learner.membershipId, success.id));
  await teacher.getByRole('tab', { name: 'Calculator.java' }).click();
  await expect(teacher.locator('.view-lines').filter({ hasText: /return\s+a/ }).first()).toBeVisible();
  await teacher.screenshot({ path: test.info().outputPath('java-teacher.png') });
  await staff.close();
  await ctx.close();
});

test('Java official single-file score and independent staff practice', async ({ browser }) => {
  const f = fixture(), id = f.ids.JAVA_IO;
  for (const role of ['student', 'manager']) {
    const ctx = await browser.newContext({ storageState: f.auth[role], viewport: { width: 1580, height: 1040 } });
    const page = await ctx.newPage();
    await page.goto(routes.academyLearnExercise(f.slug, id, role === 'student' ? { classId: f.ids.class } : undefined));
    const count = async () => (await db.query('SELECT count(*)::int AS n FROM submissions WHERE material_id=$1', [id])).rows[0].n;
    const before = await count();
    await expect.poll(() => language(page)).toBe('java');
    await page.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(page.getByTestId('result-score')).toContainText('100 / 100');
    expect(await count()).toBe(before + (role === 'student' ? 1 : 0));
    await page.screenshot({ path: test.info().outputPath('java-' + role + '.png') });
    await ctx.close();
  }
});

test('Java hidden driver, uploaded sources, revision changes and restored attempts', async ({ browser }) => {
  test.setTimeout(210_000);
  const f = fixture(), id = f.ids.JAVA_DRIVER;
  const ctx = await browser.newContext({ storageState: f.auth.student, viewport: { width: 1600, height: 1020 } });
  const page = await ctx.newPage();
  const route = routes.academyLearnExercise(f.slug, id, { classId: f.ids.class });
  const files = page.getByRole('navigation', { name: 'Files' });
  const terminal = page.locator('#workspace-terminal-panel');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const driver = (await db.query('SELECT source_project FROM programming_exercises WHERE material_id=$1', [id])).rows[0].source_project;
  const revise = async (project: any) => {
    await db.query('UPDATE programming_exercises SET source_project=$1, grading_revision=grading_revision+1 WHERE material_id=$2', [project, id]);
  };
  try {
    await page.goto(route);
    await expect(files).toContainText('Calculator.java');
    await expect(files).not.toContainText('Main.java');
    expect(await page.content()).not.toContain('private_driver_marker');
    const upload = (name: string, text: string) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
    const helper = 'class Helper { static int sum(int a, int b) { return a + b; } }';
    await files.locator('input[type=file]').setInputFiles([
      upload('Helper.java', helper), upload('helper.java', 'bad'), upload('bad.cpp', 'bad'), upload('Temp.java', '// temporary'),
    ]);
    await expect(files.getByRole('alert')).toContainText('helper.java, bad.cpp');
    await expect(files.getByRole('button', { name: 'helper.java', exact: true })).toHaveCount(0);
    await button('Temp.java ⋮').click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('alertdialog').getByRole('button').last().click();
    await expect(files).not.toContainText('Temp.java');
    await page.getByRole('tab', { name: 'Calculator.java' }).click();
    await setFile(page, 'Calculator.java', 'class Calculator {}');
    await button('Test run').click();
    await expect(terminal).toContainText('Hidden driver:');
    await expect(terminal).not.toContainText('Main.java');
    await button('Reset file').click();
    await page.getByRole('alertdialog').getByRole('button').last().click();
    await expect(page.locator('.view-lines').filter({ hasText: /return\s+a/ }).first()).toBeVisible();
    await setFile(page, 'Calculator.java', 'public class Calculator {\n    public static int add(int a, int b) {\n        return Helper.sum(a, b);\n    }\n}');
    await expect.poll(async () => (await db.query('SELECT code FROM exercise_drafts WHERE material_id=$1', [id])).rows[0]?.code).toContain('Helper.sum');
    await page.reload();
    await expect(files).toContainText('Helper.java');
    await button('Submit').click();
    await expect(page.getByTestId('result-score')).toContainText('100 / 100');
    const success = await latest(id);
    await page.getByRole('button', { name: 'Helper.java', exact: true }).click();
    await expect(page.locator('.view-lines').filter({ hasText: /return\s+a/ }).first()).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('java-helper.png') });
    await revise({ ...driver, includeLearnerSources: false, fileTree: 'CLOSED' });
    await page.reload();
    await button('Show files').click();
    await expect(files.getByRole('button', { name: 'Helper.java Not compiled' })).toBeVisible();
    await button('Test run').click();
    await expect(terminal).toContainText('cannot find symbol');
    await page.screenshot({ path: test.info().outputPath('java-excluded.png') });
    await revise({ ...driver, fileTree: 'DISABLED' });
    await page.reload();
    await expect(page.getByRole('tab', { name: 'Helper.java' })).toBeVisible();
    await expect(button('Close Helper.java')).toHaveCount(0);
    await button('Test run').click();
    await expect(terminal).toContainText('Sample 1 passed.');
    await page.screenshot({ path: test.info().outputPath('java-tabs.png') });
    await page.goto(routes.academyLearnExercise(f.slug, id, { classId: f.ids.class, submission: success.id }));
    await expect(page.getByTestId('result-score')).toContainText('100 / 100');
    expect(await page.content()).not.toContain('private_driver_marker');
    const staff = await browser.newContext({ storageState: f.auth.teacher, viewport: { width: 1600, height: 1080 } });
    const teacher = await staff.newPage();
    await teacher.goto(routes.academyTeachSubmission(f.slug, f.ids.class, f.ids.studentMembership, success.id));
    await teacher.getByRole('tab', { name: 'Helper.java' }).click();
    await expect(teacher.locator('.view-lines').filter({ hasText: /return\s+a/ }).first()).toBeVisible();
    await teacher.screenshot({ path: test.info().outputPath('java-revision.png') });
    await staff.close();
  } finally {
    await ctx.close();
    await revise(driver);
  }
});

// Make room for the entire lesson in the screenshots, including its last hint.
async function expandTerminal(page: Page) {
  const handle = page.getByRole('separator', { name: /Resize terminal|터미널 크기 조절/ });
  await handle.hover();
  const box = await handle.boundingBox();
  if (!box) throw Error('Missing terminal resize handle');
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y - 300, { steps: 8 });
  await page.mouse.up();
}

for (const name of ['C', 'CPP', 'JAVA'] as const) {
  for (const role of ['student', 'manager'] as const) {
    test(`syntax lesson in ${name} for ${role} on Run, Test run and Submit`, async ({ browser }) => {
      const f = fixture();
      const context = await browser.newContext({ storageState: f.auth[role], viewport: { width: 1600, height: 1100 } });
      const page = await context.newPage();
      try {
        await page.goto(routes.academyLearnExercise(f.slug, f.ids[name], role === 'student' ? { classId: f.ids.class } : undefined));
        await expandTerminal(page);
        const java = name === 'JAVA';
        const file = java ? 'Calculator.java' : name === 'C' ? 'main.c' : 'main.cpp';
        const edit = (text: string) => java ? setFile(page, file, text) : setCode(page, text);
        const broken = java ? 'public class Calculator {\n  public static int add(int a, int b) {\n    return a + b\n  }\n}' : 'int main() {\n  int count = 3\n  return count;\n}';
        const coach = page.getByTestId('error-coach');
        if (role === 'student') {
          const [source, heading] = {
            JAVA: [broken.replace('return a + b', 'return a + ;'), 'Check the expression'],
            C: [broken.replace('int count = 3', 'else {}'), 'Find the matching if'],
            CPP: [broken.replace('int count = 3', 'int count[3;'), 'Check the square brackets'],
          }[name] as [string, string];
          if (java) await page.getByRole('tab', { name: file }).click();
          await edit(source);
          await page.getByRole('button', { name: 'Run', exact: true }).click();
          await expect(coach).toContainText(heading);
          await coach.screenshot({ path: test.info().outputPath(name + '-additional.png') });
        }
        for (const action of ['Run', 'Test run', 'Submit']) {
          if (java) await page.getByRole('tab', { name: file }).click();
          await edit(broken);
          await page.getByRole('button', { name: action, exact: true }).click();
          await expect(coach).toHaveCount(1);
          await expect(coach).toContainText('Check the semicolon');
          const jump = coach.getByRole('button');
          await expect(jump).toContainText(file);
          if (java) await page.getByRole('tab', { name: 'Main.java' }).click();
          await jump.press('Enter');
          if (java) await expect(page.getByRole('tab', { name: file })).toHaveAttribute('aria-selected', 'true');
          await expect.poll(() => page.evaluate(() => (window as any).monaco.editor.getEditors().find((e: any) => e.hasTextFocus())?.getPosition()?.lineNumber)).toBe(3);
          await coach.screenshot({ path: test.info().outputPath(name + '-' + role + '-' + action + '.png') });
          await edit(java ? broken.replace('a + b', 'a + b;') : f.sources[name]);
          await expect(coach).toHaveCount(0);
        }
        await page.getByRole('button', { name: 'Test run', exact: true }).click();
        await expect(page.locator('#workspace-terminal-panel')).toContainText('Sample 1 passed.');
        await expect(coach).toHaveCount(0);
        await page.getByRole('button', { name: 'Submit', exact: true }).click();
        await expect(page.getByTestId('result-score')).toContainText('100 / 100');
        await expect(coach).toHaveCount(0);
        await page.screenshot({ path: test.info().outputPath(name + '-' + role + '-retry.png') });
      } finally {
        await context.close();
      }
    });
  }
}

test('Korean Java syntax lesson in a helper file', async ({ browser }) => {
  const f = fixture();
  const context = await browser.newContext({ storageState: f.auth.student, locale: 'ko-KR', viewport: { width: 1600, height: 1100 } });
  try {
    await context.addCookies([{ name: 'i18next', value: 'ko', url: 'http://127.0.0.1:3317' }]);
    const page = await context.newPage();
    await page.goto(routes.academyLearnExercise(f.slug, f.ids.JAVA, { classId: f.ids.class }));
    await page.getByRole('tab', { name: 'Calculator.java' }).click();
    await expandTerminal(page);
    await setFile(page, 'Calculator.java', 'public class Calculator {\n    public static int add(int a, int b) {\n        return a + b\n    }\n}');
    await page.getByRole('button', { name: '실행', exact: true }).click();
    const coach = page.getByTestId('error-coach');
    await expect(coach).toContainText('세미콜론을 확인해 보세요');
    await expect(coach).toContainText('Calculator.java');
    await coach.screenshot({ path: test.info().outputPath('java-ko.png') });
  } finally {
    await context.close();
  }
});

test('Java syntax lesson for an early method brace and cascading errors in staff practice', async ({ browser }) => {
  const f = fixture();
  const context = await browser.newContext({ storageState: f.auth.manager, viewport: { width: 1600, height: 1100 } });
  try {
    const page = await context.newPage();
    await page.goto(routes.academyLearnExercise(f.slug, f.ids.JAVA));
    await page.getByRole('tab', { name: 'Calculator.java' }).click();
    await expandTerminal(page);
    const broken = [
      'public class Calculator {',
      '    public static int add(int a, int b) {',
      ...Array(12).fill(''),
      '        int max = a;',
      '    }',
      '        if (b > max) {',
      '            max = b;',
      '        }',
      '',
      '        System.out.println(max);',
      '    }',
      '}',
    ].join('\n');
    await setFile(page, 'Calculator.java', broken);
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    const coach = page.getByTestId('error-coach');
    await expect(coach).toHaveCount(1);
    await expect(coach).toContainText('Check the braces above this line');
    await expect(coach).toContainText('if (b > max)');
    await expect(page.locator('#workspace-terminal-panel')).toContainText('Calculator.java:17:9: error: illegal start of type');
    await coach.getByRole('button').press('Enter');
    await expect.poll(() => page.evaluate(() => (window as any).monaco.editor.getEditors().find((e: any) => e.hasTextFocus())?.getPosition()?.lineNumber)).toBe(17);
    await coach.screenshot({ path: test.info().outputPath('java-early-brace.png') });
  } finally {
    await context.close();
  }
});
