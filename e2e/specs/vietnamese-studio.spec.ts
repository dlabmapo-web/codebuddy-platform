import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { routes } from '../../packages/web/src/lib/routes';
import { enter, fixture, provider, visibleCode, type Fixture } from '../support/classroom-live';
import { openOutline } from '../support/outline';

const origin = 'http://127.0.0.1:3309';
const scopedCookie = (academyId: string) => `cove_academy_locale_${academyId}`;

test.use({ locale: 'vi-VN' });

async function provision(browser: Browser, account: Fixture): Promise<void> {
  const page = await browser.newPage({ baseURL: origin });
  try {
    await enter(page, account);
  } finally {
    await page.context().close();
  }
}

async function enabledAcademy(request: APIRequestContext): Promise<Fixture> {
  const response = await request.post(`${provider}/fixtures`, { data: { role: 'lab_head', enableVietnamese: true } });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

async function openLanguage(page: Page, name: string) {
  const trigger = page.getByRole('button', { name, exact: true });
  await expect(async () => {
    if (await trigger.getAttribute('aria-expanded') !== 'true') {
      await trigger.focus();
      await trigger.press('Enter');
    }
    await expect(page.getByRole('menuitemradio', { name: 'English' })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
}

test('shared Studio routes retain Korean and English for a Vietnamese browser', async ({ page, context }) => {
  await context.addCookies([{ name: 'i18next', value: 'vi', url: origin }]);
  const response = await page.goto('/login', { waitUntil: 'domcontentloaded' });
  expect((await response!.text()).match(/<html[^>]*>/)?.[0]).toContain('lang="ko"');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
  await expect(page.getByRole('heading', { name: '로그인', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);

  await page.goto(routes.turtle, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
  await expect(page.getByRole('button', { name: '언어', exact: true })).toContainText('KOR');

  await context.addCookies([{ name: 'i18next', value: 'en', url: origin }]);
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { name: 'Log in', exact: true })).toBeVisible();

  await context.addCookies([{ name: 'i18next', value: 'invalid', url: origin }]);
  for (const [language, expected] of [
    ['fr-FR,vi-VN;q=0.9,en;q=0.7,*;q=0.1', 'en'],
    ['fr-FR,ja-JP;q=0.8', 'ko'],
    ['not_a_language,vi;q=0.8', 'ko'],
  ]) {
    const html = await page.request.get('/login', { headers: { 'Accept-Language': language } });
    expect((await html.text()).match(/<html[^>]*>/)?.[0]).toContain(`lang="${expected}"`);
  }
});

test('learner switches languages, keeps authored work, and saves Vietnamese to the account', async ({ page, browser, context, request }, info) => {
  if (info.project.name === 'webkit') await page.setViewportSize({ width: 390, height: 844 });
  const staff = await enabledAcademy(request);
  const learner = await fixture(request, 'student', staff.id);
  await provision(browser, staff);
  await context.addCookies([{ name: 'i18next', value: 'en', url: origin }]);
  await enter(page, learner);
  const seeded = await request.post(`${provider}/fixtures/${staff.id}/classroom`, {
    data: { studentFixtureId: learner.id, emptyWork: true, readingContrast: true, includeExplanation: true },
  });
  expect(seeded.ok(), await seeded.text()).toBe(true);
  const room = await seeded.json();
  const { slug } = learner.academy;
  const classId = room.classes[0].id;
  const course = routes.academyLearnCourse(slug, room.courseId, { classId });
  await page.goto(course, { waitUntil: 'domcontentloaded' });
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toBeVisible();
  const originalTitle = await title.innerText();

  await openLanguage(page, 'Language');
  const vietnamese = page.getByRole('menuitemradio', { name: 'Tiếng Việt' });
  await expect(vietnamese.locator('[lang="vi"]')).toHaveText('Tiếng Việt');
  await page.screenshot({ path: info.outputPath('studio-language-choice.png'), animations: 'disabled' });
  await vietnamese.click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
  await expect(page.getByRole('button', { name: 'Ngôn ngữ', exact: true })).toContainText('VIE');
  await expect(title).toHaveText(originalTitle);
  await expect(page).toHaveURL(new URL(course, origin).href);
  await expect.poll(() => page.evaluate(() =>
    document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi');

  await page.setViewportSize({ width: 1440, height: 900 });
  const problem = routes.academyLearnExercise(slug, room.materialId, { classId });
  await page.goto(problem, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => visibleCode(page)).toEqual(expect.any(String));
  const code = await visibleCode(page);
  await page.getByRole('button', { name: 'Chạy mã', exact: true }).click();
  await expect(page.getByTestId('terminal').getByText(/ValueError: Check the inputs/).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Nộp bài', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('vietnamese-learner-workspace.png'), animations: 'disabled' });
  await page.goto(course, { waitUntil: 'domcontentloaded' });
  await openLanguage(page, 'Ngôn ngữ');
  await expect(vietnamese).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('menuitemradio', { name: '한국어' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
  await page.goto(problem, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => visibleCode(page)).toEqual(code);

  await page.goto(routes.academyMe(slug), { waitUntil: 'domcontentloaded' });
  await page.locator('#profile-locale').selectOption('vi');
  const save = page.locator('section').filter({ has: page.locator('#profile-locale') }).getByRole('button', { name: '변경 사항 저장' });
  await save.click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
  await expect(page.locator('#profile-locale')).toHaveValue('vi');
  expect((await context.cookies()).find((cookie) => cookie.name === 'i18next')?.value).toBe('ko');
  expect((await context.cookies()).find((cookie) => cookie.name === scopedCookie(staff.academy.id))?.value).toBe('vi');

  await page.goto(course, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Trang cá nhân', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Đăng xuất', exact: true }).click();
  await expect(page).toHaveURL(/\/login(?:\?|$)/, { timeout: 90_000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
  await enter(page, learner);
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
  const publicResponse = await page.request.get(routes.turtle, { headers: { 'x-cove-studio-academy': slug } });
  expect((await publicResponse.text()).match(/<html[^>]*>/)?.[0]).toContain('lang="ko"');
  await page.goto(routes.academyMe(slug), { waitUntil: 'domcontentloaded' });
  // Remove the language cookie. The account still has Vietnamese saved, but
  // ordinary render-time selection intentionally does not read the account.
  await context.clearCookies({ name: 'i18next' });
  await context.clearCookies({ name: scopedCookie(staff.academy.id) });
  const english = await browser.newPage({
    baseURL: origin, locale: 'en-US', storageState: await context.storageState(),
  });
  try {
    await english.goto(routes.academyMe(slug), { waitUntil: 'domcontentloaded' });
    await expect(english.locator('html')).toHaveAttribute('lang', 'en');
    await expect(english.locator('#profile-locale')).toHaveValue('en');
    const preferences = english.locator('section').filter({ has: english.locator('#profile-locale') });
    await preferences.getByRole('textbox', { name: /^Time zone\b/ }).fill('Asia/Ho_Chi_Minh');
    const saved = english.waitForResponse((response) => response.url().includes('profile/updatePreferences'));
    await preferences.getByRole('button', { name: 'Save changes' }).click();
    const response = await saved;
    expect(response.ok()).toBe(true);
    expect(response.request().postDataJSON().json).toMatchObject({ preferredLocale: 'vi', timezone: 'Asia/Ho_Chi_Minh' });
    await expect(english.locator('html')).toHaveAttribute('lang', 'en');
    expect((await english.context().cookies()).some((cookie) => cookie.name === scopedCookie(staff.academy.id))).toBe(false);
  } finally {
    await english.context().close();
  }

  await context.addCookies([{ name: scopedCookie(staff.academy.id), value: 'vi', url: origin }]);
  await page.goto(routes.academyLearnQuiz(slug, room.quizMaterialId, { classId }), { waitUntil: 'domcontentloaded' });
  await page.getByRole('radio').last().check();
  await page.getByRole('button', { name: 'Nộp bài', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Chưa đúng · 0 / 100' }).first()).toBeVisible();
});

test('teacher authoring and the separate YouTube player use Vietnamese', async ({ page, context, browser, request }, info) => {
  const staff = await enabledAcademy(request);
  const learner = await fixture(request, 'student', staff.id);
  await enter(page, staff);
  await provision(browser, learner);
  const seeded = await request.post(`${provider}/fixtures/${staff.id}/classroom`, {
    data: { studentFixtureId: learner.id, emptyWork: true },
  });
  expect(seeded.ok()).toBe(true);
  const room = await seeded.json();
  const { slug } = staff.academy;
  await context.addCookies([{ name: scopedCookie(staff.academy.id), value: 'vi', url: origin }]);
  await page.goto(routes.academyCourse(slug, room.courseId), { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
  await openOutline(page);
  await page.getByRole('button', { name: 'Tài liệu mới', exact: true }).click();
  await expect(page.getByRole('dialog').getByText('Video YouTube', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('vietnamese-material-picker.png'), animations: 'disabled' });
  const player = await page.request.get(routes.academyYouTubePlayer(slug, 'M7lc1UVf-VE'), {
    headers: { 'Accept-Language': 'vi-VN' },
  });
  expect(player.ok()).toBe(true);
  expect(player.headers()['cross-origin-embedder-policy']).toBe('unsafe-none');
  expect(await player.text()).toContain('<html lang="vi">');
  expect(await player.text()).toContain('Mở trên YouTube');
  expect(await player.text()).toContain('hl=vi');
});
