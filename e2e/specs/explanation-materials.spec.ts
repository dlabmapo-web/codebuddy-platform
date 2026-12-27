import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { openOutline } from '../support/outline';
import { routes } from '../../packages/web/src/lib/routes';
const provider = 'http://127.0.0.1:4320', api = 'http://127.0.0.1:4319/api';
// macOS has no Cmd+End: the caret would stay where the click put it.
const textEnd = process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End';
type Fixture = { id: string; academy: { id: string; slug: string } };
async function fixture(request: APIRequestContext, role: string, parentFixtureId?: string): Promise<Fixture> {
  const response = await request.post(provider + '/fixtures', { data: { role, parentFixtureId } });
  expect(response.ok(), await response.text()).toBe(true); return response.json();
}
async function enter(page: Page, fixture: Fixture) {
  const response = await page.request.get('/sso/start', { maxRedirects: 0 });
  const target = new URL(response.headers().location!); target.searchParams.set('fixture', fixture.id);
  await page.goto(provider + '/os/authorize?' + target.searchParams);
  await expect(page).toHaveURL(new RegExp('/academy/' + fixture.academy.slug + '(?:/|$)'));
}
async function token(page: Page) {
  const parts = (await page.context().cookies()).filter(cookie => /auth-token(?:\.\d+)?$/.test(cookie.name)).sort((a,b) => a.name.localeCompare(b.name));
  return JSON.parse(Buffer.from(parts.map(cookie => cookie.value).join('').replace(/^base64-/, ''), 'base64url').toString()).access_token as string;
}
test('author creates an illustrated explanation; student reads without coding tools', async ({ page, browser, request }, info) => {
  const author = await fixture(request, 'lab_head');
  const learner = await fixture(request, 'student', author.id);
  await enter(page, author);
  const studentContext = await browser.newContext({ baseURL: 'http://127.0.0.1:3309' });
  const student = await studentContext.newPage(); await enter(student, learner);
  const seeded = await request.post(`${provider}/fixtures/${author.id}/classroom`, { data: { studentFixtureId: learner.id, emptyWork: true } });
  expect(seeded.ok(), await seeded.text()).toBe(true);
  const room = await seeded.json(); const academyId = author.academy.id;
  await page.goto(routes.academyCourse(author.academy.slug, room.courseId));
  await openOutline(page);
  await page.getByRole('button', { name: /^New material$|^새 자료$/ }).first().click();
  await page.getByRole('dialog').getByText(/^Explanation$|^설명 자료$/).click();
  await page.getByRole('button', { name: /^Next$|^다음$/ }).click();
  await expect(page).toHaveURL(/\/explanations\/new$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const dialog = page.locator('main').last();
  await expect(dialog.getByRole('heading', { name: /Create an explanation|설명 자료 만들기/ })).toBeVisible();
  await dialog.getByRole('textbox', { name: /^Title$|^제목$/ }).fill('Understanding loops');
  const editor = dialog.locator('.tiptap');
  await editor.fill('A loop repeats a group of instructions.\nTry reading the pattern before writing your code.');
  await dialog.locator('input[type=file]').setInputFiles({ name: 'loop-diagram.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aT4kAAAAASUVORK5CYII=', 'base64') });
  await expect(editor.locator('img')).toBeVisible();
  const diagram = '<svg xmlns="http://www.w3.org/2000/svg" width="680" height="190" viewBox="0 0 680 190"><rect width="680" height="190" rx="16" fill="#EDF4FF"/><text x="28" y="36" font-family="sans-serif" font-size="16" font-weight="bold" fill="#1B64DA">THE REPEAT PATTERN</text><rect x="28" y="65" width="170" height="65" rx="10" fill="white"/><rect x="253" y="65" width="170" height="65" rx="10" fill="white"/><rect x="478" y="65" width="170" height="65" rx="10" fill="white"/><g fill="#16181D" font-family="sans-serif" font-size="16"><text x="58" y="104">Check condition</text><text x="282" y="104">Run instructions</text><text x="517" y="104">Repeat</text></g><path d="M205 98h40m-8-6 8 6-8 6M430 98h40m-8-6 8 6-8 6" stroke="#1B64DA" fill="none" stroke-width="2"/><text x="28" y="164" font-family="sans-serif" font-size="13" fill="#5A6270">Keep repeating while the condition is true.</text></svg>';
  await dialog.locator('input[type=file]').setInputFiles({ name: 'repeat-pattern.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(diagram) });
  await expect(editor.locator('img')).toHaveCount(2);
  const source = 'for i in range(3):\n    print(i)';
  await editor.click(); await page.keyboard.press(textEnd);
  // The click can select a picture. Enter would replace it until the caret has moved.
  await expect.poll(() => editor.evaluate(el => (el as unknown as { editor: { state: { selection: { empty: boolean } } } }).editor.state.selection.empty)).toBe(true);
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: /^Code example$|^코드 예제$/ }).click();
  await expect.poll(() => editor.evaluate(el => el.querySelector('[data-node-view-content]')?.contains(window.getSelection()?.anchorNode ?? null))).toBe(true);
  await page.keyboard.insertText('for i in range(3):');
  await page.keyboard.press('Enter'); await page.keyboard.insertText('    print(i)');
  await expect(editor.locator('[data-code-example]')).toContainText('Python 3');
  await expect(editor.locator('[data-node-view-content]')).toHaveText(source);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const authorCopy = editor.getByRole('button', { name: /Copy code|코드 복사/ }).first();
  await expect(authorCopy).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(authorCopy.locator('svg')).toHaveCount(0);
  await authorCopy.press('Enter');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(source);
  await editor.getByRole('combobox', { name: /Code language|코드 언어/ }).selectOption('cpp');
  await editor.getByRole('combobox', { name: /Code language|코드 언어/ }).selectOption('python');
  await editor.locator('[data-node-view-content]').click(); await page.keyboard.press(textEnd);
  await page.keyboard.press('ControlOrMeta+Enter'); await page.keyboard.insertText('Read the output: 0, 1, 2.');
  await expect(editor.locator('[data-node-view-content]')).toHaveText(source);
  await expect(editor.locator('p').filter({ hasText: 'Read the output: 0, 1, 2.' })).toBeVisible();
  await expect.poll(() => editor.evaluate(el => (el as unknown as { editor: { getHTML(): string } }).editor.getHTML())).toContain('>' + source + '</code>');
  await expect(editor.locator('[aria-hidden=true]').filter({ hasText: /^1\n2$/ })).toHaveCount(1);
  await expect.poll(() => editor.locator('[aria-hidden=true]').filter({ hasText: /^1\n2$/ }).evaluate(el => getComputedStyle(el).whiteSpace)).toBe('pre');
  const cppSource = 'int x = 10;\nstd::cout << x; // Show the stored value without changing it.';
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: /^Code example$|^코드 예제$/ }).click();
  await expect(editor.locator('[data-code-example]')).toHaveCount(2);
  const pasted = editor.locator('[data-code-example]').last();
  await pasted.getByRole('combobox').selectOption('cpp'); await pasted.locator('[data-node-view-content]').click();
  await pasted.locator('[data-node-view-content] code').evaluate((el, source) => {
    const data = new DataTransfer(); data.setData('text/plain', source);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, cppSource);
  await expect(pasted.locator('[data-node-view-content]')).toHaveText(cppSource);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await page.screenshot({ path: info.outputPath('author-writing.png'), fullPage: true });
  await dialog.getByRole('tab', { name: /Student preview|학생 화면 미리보기/ }).click();
  await expect(dialog.locator('article')).toContainText('Understanding loops');
  await page.screenshot({ path: info.outputPath('author-preview.png'), fullPage: true });
  const saved = page.waitForResponse(response => response.url() === api + '/explanations' && response.request().method() === 'POST');
  await dialog.getByRole('button', { name: /Save explanation|설명 자료 저장/ }).click();
  const savedResponse = await saved;
  expect(savedResponse.ok(), await savedResponse.text()).toBe(true);
  const { materialId } = await savedResponse.json();
  await expect(page).toHaveURL(new RegExp('/explanations/' + materialId + '$'));
  await expect(page.locator('.tiptap [data-node-view-content]').first()).toHaveText(source);
  const headers = { Authorization: 'Bearer ' + await token(page) };
  const target = { academyId, courseId: room.courseId, lectureId: room.lectureId, materialId };
  // New lessons currently start visible. Explicitly hide this one before
  // exercising the existing learner visibility check and subsequent publish.
  const unpublished = await request.post(api + '/explanations/visibility', { data: { ...target, isVisible: false }, headers });
  expect(unpublished.ok(), await unpublished.text()).toBe(true);
  const hidden = await request.get(api + '/explanations', { params: { academyId, materialId, classId: room.classes[0].id }, headers: { Authorization: 'Bearer ' + await token(student) } });
  expect(hidden.status()).toBe(404);
  // Publish through the real API, then verify the author can reopen the complete body.
  const published = await request.post(api + '/explanations/visibility', { data: { ...target, isVisible: true }, headers });
  expect(published.ok(), await published.text()).toBe(true);
  await page.goto(routes.academyLearnMaterial(author.academy.slug, materialId, 'EXPLANATION', { preview: true }));
  await page.getByRole('link', { name: /^Edit explanation$|^설명 자료 수정$/ }).click();
  await expect(page.locator('.tiptap')).toContainText('A loop repeats');
  await expect(page.locator('.tiptap img')).toHaveCount(2);
  await expect(page.locator('.tiptap [data-node-view-content]').first()).toHaveText(source);
  await page.getByRole('button', { name: /Back to course|코스로 돌아가기/ }).click();
  const runtimeRequests: string[] = [];
  const contentReads: string[] = [];
  student.on('request', req => {
    // The completion view POST records progress, it does not load content.
    if (req.method() === 'GET' && new URL(req.url()).pathname.startsWith('/api/explanations')) contentReads.push(req.url());
  });
  student.on('request', req => { if (/gui-sessions|practice-submissions|submissions|grading|judge|runtime/.test(req.url())) runtimeRequests.push(req.url()); });
  await student.goto(routes.academyLearnMaterial(author.academy.slug, materialId, 'EXPLANATION', { classId: room.classes[0].id }));
  await expect(student.locator('article h1')).toHaveText('Understanding loops');
  const reader = student.locator('article [data-lesson-body]');
  await expect(reader).toContainText('A loop repeats');
  await expect(reader.locator('img')).toHaveCount(2);
  await expect(reader.locator('.cove-code-header').first()).toContainText('Python 3');
  await expect(reader.locator('pre code').first()).toHaveText(source);
  await expect(reader.locator('pre code').last()).toHaveText(cppSource);
  await expect(reader.locator('.cove-code-numbers').first()).toHaveText('1\n2');
  await studentContext.grantPermissions(['clipboard-read', 'clipboard-write']);
  const readerCopy = reader.getByRole('button', { name: /Copy code|코드 복사/ }).first();
  await expect(readerCopy).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(readerCopy.locator('svg')).toHaveCount(0);
  const readerBlock = (await reader.locator('.cove-code-body').first().boundingBox())!;
  const copyBox = (await readerCopy.boundingBox())!;
  expect(copyBox.y - readerBlock.y).toBeCloseTo(4, 0);
  expect(readerBlock.x + readerBlock.width - copyBox.x - copyBox.width).toBeCloseTo(4, 0);
  await readerCopy.click();
  await expect.poll(() => student.evaluate(() => navigator.clipboard.readText())).toBe(source);
  expect((await student.locator('article').boundingBox())!.width).toBeGreaterThan(900);
  await expect.poll(() => reader.locator('img').last().evaluate(node => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(student.locator('.monaco-editor, .xterm, [contenteditable=true]')).toHaveCount(0);
  await expect(student.getByRole('button', { name: /^(Run|Test|Submit|실행|제출)$/ })).toHaveCount(0);
  expect(runtimeRequests).toEqual([]);
  expect(contentReads).toEqual([]); // Main content/images arrived with the server render.
  await expect(student.getByRole('link', { name: /^Previous$|^이전$/ })).toHaveAttribute('href', new RegExp('/quizzes/' + room.quizMaterialId));
  const observation = await request.post(api + '/rpc/monitoring/getObservedMaterial', { headers, data: { json: { academyId, classId: room.classes[0].id, membershipId: room.studentMembershipId, materialId } } });
  expect(observation.ok(), await observation.text()).toBe(true);
  const observed = (await observation.json()).json;
  expect(observed.type).toBe('EXPLANATION'); expect(observed.description).toContain('A loop repeats');
  expect(Object.keys(observed.explanationImages)).toHaveLength(2);
  await student.screenshot({ path: info.outputPath('student-desktop.png'), fullPage: true });
  await student.setViewportSize({ width: 390, height: 844 });
  await expect(student.locator('article h1')).toBeVisible();
  await expect(reader.locator('pre code').first()).toHaveText(source);
  await expect(student.locator('button[aria-controls=explanation-course-outline]')).toHaveAttribute('aria-expanded', 'false');
  expect(await student.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(await reader.locator('.cove-code-source').last().evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  await student.screenshot({ path: info.outputPath('student-mobile.png'), fullPage: true });
  await studentContext.addCookies([{ name: 'cove-theme', value: 'dark', domain: '127.0.0.1', path: '/' }]);
  await student.reload();
  await expect(student.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(student.locator('article h1')).toBeVisible();
  await expect.poll(() => student.locator('article [data-lesson-body]').locator('img').last().evaluate(node => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(student.locator('button[aria-controls=explanation-course-outline]')).toHaveAttribute('aria-expanded', 'false');
  await student.screenshot({ path: info.outputPath('student-mobile-dark.png'), fullPage: true });
  await studentContext.close();
});
