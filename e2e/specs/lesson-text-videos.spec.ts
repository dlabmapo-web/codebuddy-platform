import { join } from 'node:path';
import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Locator, type Page, type TestInfo } from '@playwright/test';
import { routes } from '../../packages/web/src/lib/routes';
import { enter, fixture, provider, type Fixture } from '../support/classroom-live';

/** A video placed inside a material's text: added by an author, watched by a student. */
const origin = 'http://127.0.0.1:3309';
const youtube = 'M7lc1UVf-VE';
const realYouTube = process.env.COVE_E2E_REAL_YOUTUBE === '1';
const upload = join(process.env.COVE_OBSERVATION_MEDIA_DIR ?? '', 'video.mp4');

/** The browser reaches the local bucket by its own address; only the API knows it by the fake one. */
async function localServices(context: BrowserContext) {
  await context.addCookies([{ name: 'i18next', value: 'en', url: origin }]);
  await context.route('**/api/videos/reserve', async (route) => {
    const response = await route.fetch();
    const grant = await response.json();
    await route.fulfill({ response, json: { ...grant, ...(grant.endpoint ? { endpoint: provider + new URL(grant.endpoint).pathname } : {}) } });
  });
  if (realYouTube) return;
  await context.route('https://www.youtube.com/iframe_api', (route) => route.fulfill({
    contentType: 'application/javascript', headers: { 'Cross-Origin-Resource-Policy': 'cross-origin' },
    body: 'window.YT = { Player: class { constructor(_, { events }) { setTimeout(events.onReady, 20); } destroy() {} } }; window.onYouTubeIframeAPIReady();',
  }));
  await context.route('https://www.youtube-nocookie.com/embed/**', (route) => route.fulfill({
    contentType: 'text/html', headers: { 'Cross-Origin-Resource-Policy': 'cross-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' },
    body: '<!doctype html><title>YouTube test player</title><style>body{background:#111;color:#fff;font:18px system-ui;display:grid;place-content:center;height:95vh}</style><p>YouTube player (test stand-in)</p>',
  }));
}

const videos = (page: Page) => page.getByTestId('lesson-text-video');
async function plays(page: Page, index = 0) {
  const block = videos(page).nth(index);
  await block.scrollIntoViewIfNeeded();
  await block.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => block.locator('video').evaluate((node: HTMLVideoElement) => node.currentTime), { timeout: 20_000 }).toBeGreaterThan(0.5);
  return block;
}

/** Adds one video at the end of an editor, the way an author does. */
async function addVideo(page: Page, request: APIRequestContext, editor: Locator, source: 'upload' | 'youtube') {
  await editor.locator('.tiptap').locator('p').last().click();
  await editor.getByRole('button', { name: 'Add video' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a video' });
  let assetId = '';
  if (source === 'upload') {
    const finished = page.waitForResponse((r) => r.url().endsWith('/api/videos/finish'));
    await dialog.locator('input[type=file]').setInputFiles(upload);
    assetId = (await (await finished).json()).assetId;
  } else {
    await dialog.getByRole('tab', { name: 'YouTube' }).click();
    await dialog.getByRole('textbox').fill(`https://www.youtube.com/watch?v=${youtube}`);
  }
  await dialog.getByRole('button', { name: 'Add to text' }).click();
  await expect(dialog).toBeHidden();
  if (assetId) expect((await request.post(`${provider}/testing/videos/process`, { data: { assetId } })).ok()).toBe(true);
}

test('an author adds a video to a coding problem and its students watch it there', async ({ browser, page, context, request }, info) => {
  test.setTimeout(600_000);
  const admin = await fixture(request, 'lab_head');
  const student = await fixture(request, 'student', admin.id);
  const outsider = await fixture(request, 'student', admin.id);
  const desktop = { baseURL: origin, viewport: { width: 1440, height: 1000 } };
  const teaching = await browser.newContext(desktop), other = await browser.newContext(desktop);
  const shot = (target: Page, name: string) => target.screenshot({ path: info.outputPath(`${name}.png`), animations: 'disabled' });
  try {
    for (const current of [context, teaching, other]) await localServices(current);
    const author = await teaching.newPage();
    const stranger = await other.newPage();
    await page.setViewportSize(desktop.viewport);
    for (const [target, who] of [[author, admin], [page, student], [stranger, outsider]] as Array<[Page, Fixture]>) await enter(target, who);
    const response = await request.post(`${provider}/fixtures/${admin.id}/classroom`, { data: { studentFixtureId: student.id, emptyWork: true, includePdf: true, includeExplanation: true } });
    expect(response.ok(), await response.text()).toBe(true);
    const room = await response.json();
    const slug = admin.academy.slug;
    const query = { classId: room.classes[0].id };
    const lesson = `${routes.academyCourse(slug, room.courseId)}/lectures/${room.lectureId}`;

    // The page from the request: a new coding problem has the button beside the image button.
    await author.goto(`${lesson}/exercises/new`, { waitUntil: 'domcontentloaded' });
    await expect(author.getByRole('button', { name: 'Add video' })).toBeVisible({ timeout: 90_000 });
    await author.getByRole('button', { name: 'Add video' }).hover();
    await shot(author, '01-create-problem-video-button');

    // Coding problem: upload a file, and play it before anything is saved.
    await author.goto(`${lesson}/exercises/${room.materialId}`, { waitUntil: 'domcontentloaded' });
    const text = author.locator('.tiptap').first();
    await text.locator('p').last().click();
    await author.getByRole('button', { name: 'Add video' }).click();
    const dialog = author.getByRole('dialog', { name: 'Add a video' });
    await expect(dialog.getByText(/Maximum file size/)).toBeVisible();
    await shot(author, '02-add-video-dialog');
    const finished = author.waitForResponse((r) => r.url().endsWith('/api/videos/finish'));
    await dialog.locator('input[type=file]').setInputFiles(upload);
    const { assetId } = await (await finished).json();
    await expect(dialog.getByRole('button', { name: 'Add to text' })).toBeEnabled();
    await shot(author, '03-upload-finished');
    await dialog.getByRole('button', { name: 'Add to text' }).click();
    await expect(dialog).toBeHidden();
    await expect(author.getByTestId('editor-video')).toContainText('This video is being prepared');
    await shot(author, '04-editor-preparing');
    expect((await request.post(`${provider}/testing/videos/process`, { data: { assetId } })).ok()).toBe(true);
    await plays(author);
    await shot(author, '05-editor-video-ready');
    const saved = author.waitForResponse((r) => /updateExercise/.test(r.url()));
    await author.getByRole('button', { name: /^Save/ }).first().click();
    expect((await saved).ok()).toBe(true);

    await page.goto(routes.academyLearnMaterial(slug, room.materialId, 'PROGRAMMING_EXERCISE', query), { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.monaco-editor').first()).toBeVisible({ timeout: 90_000 });
    if (await page.getByRole('tab', { name: 'Problem statement' }).count()) await page.getByRole('tab', { name: 'Problem statement' }).click();
    const block = await plays(page);
    await shot(page, '06-student-coding-problem');
    // The Python runner needs the page isolated; a video must not cost it that.
    expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(true);
    const media = await block.locator('video').evaluate((node: HTMLVideoElement) => node.poster);
    expect((await page.request.get(media)).status()).toBe(200);
    // The same address is refused to a student outside the class, and to nobody signed in.
    expect((await stranger.request.get(media)).status()).toBe(404);
    expect((await request.get(media)).status()).toBe(401);
  } finally { await teaching.close(); await other.close(); }
});

/** A manager and a student in one class, each in their own browser, with every kind of material. */
async function classroom({ browser, page, context, request }: { browser: Browser; page: Page; context: BrowserContext; request: APIRequestContext }, info: TestInfo) {
  const admin = await fixture(request, 'lab_head');
  const student = await fixture(request, 'student', admin.id);
  const teaching = await browser.newContext({ baseURL: origin, viewport: { width: 1440, height: 1000 } });
  for (const current of [context, teaching]) await localServices(current);
  const author = await teaching.newPage();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await enter(author, admin);
  await enter(page, student);
  const response = await request.post(`${provider}/fixtures/${admin.id}/classroom`, { data: { studentFixtureId: student.id, emptyWork: true, includeExplanation: true, readingContrast: true } });
  expect(response.ok(), await response.text()).toBe(true);
  const room = await response.json();
  const slug = admin.academy.slug;
  const query = { classId: room.classes[0].id };
  const save = async (dialog: Locator, name: string) => {
    await shot(author, name);
    await dialog.getByRole('button', { name: 'Save activity' }).click();
    await expect(dialog).toBeHidden();
  };
  const shot = (target: Page, name: string) => target.screenshot({ path: info.outputPath(`${name}.png`), animations: 'disabled' });
  return {
    teaching, author, room, slug, query, shot, save,
    /** Opens the author's dialog for a material from the page staff see, edits it, and saves. */
    edit: async (materialId: string, type: string, change: (dialog: Locator) => Promise<void>, name: string) => {
      await author.goto(routes.academyLearnMaterial(slug, materialId, type), { waitUntil: 'domcontentloaded' });
      const button = author.getByRole('button', { name: 'Edit', exact: true });
      await expect(button).toBeVisible({ timeout: 90_000 });
      const dialog = author.getByRole('dialog').first();
      // The button is drawn by the server before it can answer a click.
      await expect(async () => { if (!(await dialog.isVisible())) await button.click({ timeout: 1000 }); await expect(dialog).toBeVisible({ timeout: 3000 }); }).toPass({ timeout: 60_000 });
      await change(dialog);
      await save(dialog, name);
    },
    study: async (materialId: string, type: string) => {
      await page.goto(routes.academyLearnMaterial(slug, materialId, type, query), { waitUntil: 'domcontentloaded' });
      await expect(videos(page).first()).toBeVisible({ timeout: 90_000 });
    },
  };
}

test('explanations, written responses and short answers show the videos in their text', async ({ browser, page, context, request }, info) => {
  test.setTimeout(600_000);
  const { teaching, author, room, slug, shot, edit, study } = await classroom({ browser, page, context, request }, info);
  try {
    await author.goto(`${routes.academyCourse(slug, room.courseId)}/lectures/${room.lectureId}/explanations/${room.explanationMaterialId}`, { waitUntil: 'domcontentloaded' });
    await expect(author.getByRole('button', { name: 'Add video' })).toBeVisible({ timeout: 90_000 });
    await addVideo(author, request, author.locator('main').last(), 'youtube');
    await addVideo(author, request, author.locator('main').last(), 'upload');
    await expect(author.getByTestId('editor-video')).toHaveCount(2);
    await shot(author, '10-explanation-editor');
    const saved = author.waitForResponse((r) => r.request().method() !== 'GET' && /xplanation/.test(r.url()));
    await author.getByRole('button', { name: 'Save explanation' }).click();
    expect((await saved).ok()).toBe(true);
    await study(room.explanationMaterialId, 'EXPLANATION');
    await expect(videos(page)).toHaveCount(2);
    await plays(page, 1);
    await shot(page, '11-student-explanation');

    await edit(room.writtenMaterialId, 'WRITTEN_RESPONSE', (dialog) => addVideo(author, request, dialog, 'upload'), '12-written-editor');
    await study(room.writtenMaterialId, 'WRITTEN_RESPONSE');
    await plays(page);
    await shot(page, '13-student-written');

    await edit(room.shortMaterialId, 'WRITTEN_RESPONSE', (dialog) => addVideo(author, request, dialog, 'youtube'), '14-short-editor');
    await study(room.shortMaterialId, 'WRITTEN_RESPONSE');
    await shot(page, '15-student-short');
  } finally { await teaching.close(); }
});

test('a quiz shows the video in its explanation only after the answer', async ({ browser, page, context, request }, info) => {
  test.setTimeout(600_000);
  const { teaching, author, room, shot, edit, study } = await classroom({ browser, page, context, request }, info);
  try {
    await edit(room.quizMaterialId, 'MULTIPLE_CHOICE', async (dialog) => {
      await dialog.getByText('More settings (optional)').click();
      // In reading order: the problem description, the explanation, then the instructions.
      const editors = dialog.getByRole('button', { name: 'Add video' }).locator('xpath=ancestor::div[.//*[contains(@class, "tiptap")]][1]');
      await addVideo(author, request, editors.nth(0), 'youtube');
      await addVideo(author, request, editors.nth(1), 'upload');
    }, '16-quiz-editor');
    await study(room.quizMaterialId, 'MULTIPLE_CHOICE');
    await expect(videos(page)).toHaveCount(1);
    await shot(page, '17-student-quiz');
    await page.getByRole('radio').first().check();
    await page.getByRole('button', { name: 'Submit', exact: true }).click();
    // The closed list of past submissions repeats the question, but loads no player for it.
    await expect(page.getByRole('heading', { name: 'Explanation' })).toBeVisible();
    await expect(page.locator('details:not([open])').getByTestId('lesson-text-video')).toHaveCount(1);
    await expect(page.locator('details iframe')).toHaveCount(0);
    await plays(page, (await videos(page).count()) - 1);
    await shot(page, '18-student-quiz-explanation');
  } finally { await teaching.close(); }
});

test('a test question shows its video during the attempt, and a teacher sees the student\'s video', async ({ browser, page, context, request }, info) => {
  test.setTimeout(600_000);
  const { teaching, author, room, slug, query, shot, edit, study } = await classroom({ browser, page, context, request }, info);
  try {
    await edit(room.contrastTestQuestionId, 'WRITTEN_RESPONSE', (dialog) => addVideo(author, request, dialog, 'upload'), '19-test-question-editor');
    await page.goto(routes.academyLearnTest(slug, room.contrastTestId, query), { waitUntil: 'domcontentloaded' });
    await page.getByRole('checkbox').check({ timeout: 90_000 });
    await page.getByRole('button', { name: 'Start test' }).click();
    await expect(videos(page).first()).toBeVisible({ timeout: 90_000 });
    await plays(page);
    await shot(page, '20-student-test');

    await edit(room.writtenMaterialId, 'WRITTEN_RESPONSE', (editor) => addVideo(author, request, editor, 'upload'), '21-written-editor');
    await study(room.writtenMaterialId, 'WRITTEN_RESPONSE');
    await author.goto(routes.academyTeachStudentLive(slug, query.classId, room.studentMembershipId), { waitUntil: 'domcontentloaded' });
    await expect(videos(author).first()).toBeVisible({ timeout: 90_000 });
    await plays(author);
    await shot(author, '22-teacher-live');
  } finally { await teaching.close(); }
});

test('a student watches a YouTube link inside a coding problem', async ({ browser, page, context, request }, info) => {
  test.setTimeout(600_000);
  const { teaching, author, room, slug, shot, study } = await classroom({ browser, page, context, request }, info);
  try {
    await author.goto(`${routes.academyCourse(slug, room.courseId)}/lectures/${room.lectureId}/exercises/${room.materialId}`, { waitUntil: 'domcontentloaded' });
    await expect(author.getByRole('button', { name: 'Add video' })).toBeVisible({ timeout: 90_000 });
    await author.locator('.tiptap').first().locator('p').last().click();
    await author.getByRole('button', { name: 'Add video' }).click();
    const dialog = author.getByRole('dialog', { name: 'Add a video' });
    await dialog.getByRole('tab', { name: 'YouTube' }).click();
    await dialog.getByRole('textbox').fill(`https://www.youtube.com/watch?v=${youtube}`);
    await expect(dialog.locator('iframe')).toBeVisible();
    if (realYouTube) await expect(dialog.frameLocator('iframe').locator('.ytp-large-play-button, button[aria-label*="Play"]').first()).toBeVisible();
    await shot(author, '30-youtube-dialog');
    await dialog.getByRole('button', { name: 'Add to text' }).click();
    const saved = author.waitForResponse((r) => /updateExercise/.test(r.url()));
    await author.getByRole('button', { name: /^Save/ }).first().click();
    expect((await saved).ok()).toBe(true);

    await study(room.materialId, 'PROGRAMMING_EXERCISE');
    await expect(page.locator('.monaco-editor .view-line').first()).toBeVisible({ timeout: 90_000 });
    const frame = videos(page).first().locator('iframe');
    await expect(frame).toHaveAttribute('src', new RegExp(`youtube-nocookie\\.com/embed/${youtube}`));
    expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(true);
    if (realYouTube) {
      const player = frame.contentFrame();
      await expect(player.locator('video')).toBeAttached();
      await page.waitForTimeout(2000);
      await shot(page, '31-student-youtube');
      await frame.click();
      await expect.poll(() => player.locator('video').evaluate((node: HTMLVideoElement) => node.currentTime), { timeout: 30_000 }).toBeGreaterThan(3);
      await shot(page, '32-student-youtube-playing');
    } else await shot(page, '31-student-youtube');
    await expect(videos(page).first().getByRole('alert')).toHaveCount(0);
  } finally { await teaching.close(); }
});
