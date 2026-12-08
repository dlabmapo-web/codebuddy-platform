import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';

import { routes } from '../../packages/web/src/lib/routes';
import { enter, fixture, provider, visibleCode, type Fixture } from '../support/classroom-live';

const origin = 'http://127.0.0.1:3309';
const shots = resolve(__dirname, '../../test-results/academy-vietnamese-shots');
const wrong = 'n = int(input())\ntotal = 0\nfor i in range(1, n):\n    total += i\nprint(total)';
type Campus = Fixture & { username?: string; academy: Fixture['academy'] & { name: string } };

async function create(request: APIRequestContext, data: object): Promise<Campus> {
  const response = await request.post(`${provider}/fixtures`, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

async function englishPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ baseURL: origin, locale: 'en-US', viewport: { width: 1440, height: 1000 } });
  await context.addCookies([{ name: 'i18next', value: 'en', url: origin }]);
  return context.newPage();
}

async function login(page: Page, account: Campus) {
  await page.goto('/login');
  const password = page.getByLabel('Password', { exact: true });
  // Exercise a client control before filling inputs. Next's first response can
  // arrive just before hydration attaches the form handlers.
  await expect(async () => {
    if (await password.getAttribute('type') !== 'text') await page.getByRole('button', { name: 'Show password', exact: true }).click();
    await expect(password).toHaveAttribute('type', 'text');
  }).toPass({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Hide password', exact: true }).click();
  await page.getByRole('textbox', { name: /ID|username/i }).fill(account.username!);
  await password.fill('LocalLegacyTest123!');
  await page.getByRole('button', { name: /^(Log in|Sign in)$/i }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

async function shot(page: Page, name: string) {
  await page.screenshot({ path: resolve(shots, `${name}.png`), animations: 'disabled' });
}

async function openLanguage(page: Page) {
  const trigger = page.getByRole('button', { name: /^(Language|Ngôn ngữ|언어)$/ });
  await expect(async () => {
    if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
    await expect(page.getByRole('menuitemradio', { name: 'English' })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
}

async function rpc(page: Page, method: string, input: object) {
  const parts = (await page.context().cookies()).filter((cookie) => /auth-token(?:\.\d+)?$/.test(cookie.name)).sort((a, b) => a.name.localeCompare(b.name));
  const token = JSON.parse(Buffer.from(parts.map((cookie) => cookie.value).join('').replace(/^base64-/, ''), 'base64url').toString()).access_token as string;
  return page.request.post(`http://127.0.0.1:4319/api/rpc/${method}`, { headers: { Authorization: `Bearer ${token}` }, data: { json: input } });
}

test('Admin enables Vietnamese only for Mapo, and AI Help and library notes use it', async ({ browser, request }) => {
  await mkdir(shots, { recursive: true });
  const mapo = await create(request, { role: 'lab_head', academyName: 'D.LAB Mapo', academySlug: 'dlab-mapo' });
  const other = await create(request, { role: 'lab_head', academyName: 'D.LAB Daechi', academySlug: 'qa-daechi' });
  const [operator, manager, learner] = await Promise.all([
    create(request, { role: 'ADMIN', legacy: true, parentFixtureId: mapo.id }),
    create(request, { role: 'MANAGER', legacy: true, parentFixtureId: mapo.id, companionFixtureId: other.id }),
    fixture(request, 'student', mapo.id, 'Mapo Test Learner'),
  ]);
  const [admin, staff, student, owner] = await Promise.all([englishPage(browser), englishPage(browser), englishPage(browser), englishPage(browser)]);
  try {
    await enter(owner, mapo);
    await enter(student, learner);
    const seeded = await request.post(`${provider}/fixtures/${mapo.id}/classroom`, { data: { studentFixtureId: learner.id, emptyWork: true } });
    expect(seeded.ok(), await seeded.text()).toBe(true);
    const room = await seeded.json();
    const enabled = await request.post(`${provider}/fixtures/${mapo.id}/ai`, { data: { enabled: true, materialId: room.materialId } });
    expect(enabled.ok(), await enabled.text()).toBe(true);

    await login(admin, operator);
    await admin.setViewportSize({ width: 1920, height: 1000 });
    await admin.goto('/admin/settings');
    const mapoVietnamese = admin.getByRole('switch', { name: 'D.LAB Mapo — Vietnamese language', exact: true });
    const otherVietnamese = admin.getByRole('switch', { name: 'D.LAB Daechi — Vietnamese language', exact: true });
    const mapoAi = admin.getByRole('switch', { name: 'D.LAB Mapo — AI learning assistant', exact: true });
    await expect(mapoVietnamese).not.toBeChecked();
    const toggleMapo = async () => {
      const savedFlag = admin.waitForResponse((response) => response.url().includes('academyFeatures/setEnabled'));
      await mapoVietnamese.click();
      const flagResponse = await savedFlag;
      expect(flagResponse.ok(), await flagResponse.text()).toBe(true);
    };
    await toggleMapo();
    await expect(mapoVietnamese).toBeChecked();
    await expect(otherVietnamese).not.toBeChecked();
    await expect(mapoAi).toBeChecked();
    // Use the board's own column controls so the proof shows the campus names
    // together with both feature switches, even on a narrow table.
    await admin.getByRole('button', { name: 'Columns', exact: true }).click();
    for (const name of ['Live monitoring', 'Class standing', 'Points', 'Class leaderboard', 'Server-checked samples', 'Tests (exams)']) {
      await admin.getByRole('menuitem', { name, exact: true }).click();
    }
    await admin.keyboard.press('Escape');
    await admin.getByRole('textbox', { name: 'Search by name or address' }).fill('D.LAB');
    await expect(admin.getByRole('link', { name: 'D.LAB Mapo', exact: true })).toBeInViewport();
    await shot(admin, '01-admin-features');

    await login(staff, manager);
    await staff.goto(`${routes.academy(mapo.academy.slug)}/classes`);
    await openLanguage(staff);
    await expect(staff.getByRole('menuitemradio', { name: 'Tiếng Việt' })).toBeVisible();
    await shot(staff, '02-mapo-picker');
    await staff.getByRole('menuitemradio', { name: 'Tiếng Việt' }).click();
    await expect(staff.locator('html')).toHaveAttribute('lang', 'vi');
    const marker = await staff.evaluate(() => Reflect.set(window, '__localeNavigationTest', true));
    expect(marker).toBe(true);
    await staff.getByRole('button', { name: /D\.LAB Mapo/ }).first().click();
    await staff.getByText('D.LAB Daechi', { exact: true }).last().click();
    await expect(staff).toHaveURL(/\/academy\/qa-daechi\//);
    await expect(staff.locator('html')).toHaveAttribute('lang', 'en');
    expect(await staff.evaluate(() => Reflect.get(window, '__localeNavigationTest'))).toBe(true);
    await openLanguage(staff);
    await expect(staff.getByRole('menuitemradio')).toHaveCount(2);
    await expect(staff.getByRole('menuitemradio', { name: '한국어' })).toBeVisible();
    await expect(staff.getByRole('menuitemradio', { name: 'English' })).toBeVisible();
    await shot(staff, '03-other-academy-picker');
    await staff.keyboard.press('Escape');
    await expect(staff.getByRole('menuitemradio', { name: 'English' })).toBeHidden();
    await staff.goBack();
    await expect(staff.locator('html')).toHaveAttribute('lang', 'vi');

    const classId = room.classes[0].id;
    const course = routes.academyLearnCourse(mapo.academy.slug, room.courseId, { classId });
    const problem = routes.academyLearnExercise(mapo.academy.slug, room.materialId, { classId });
    const runTest = async () => {
      await expect.poll(() => visibleCode(student, wrong)).toBe(wrong);
      await student.getByRole('button', { name: /^(Test run|Chạy thử)$/i }).click();
      await expect(student.getByTestId('ai-help')).toBeEnabled({ timeout: 90_000 });
      await student.getByTestId('ai-help').click();
    };
    await student.goto(problem);
    await runTest();
    await expect(student.locator('[data-testid="ai-analysis"][data-reply-locale="en"]')).toContainText('Example 1 wants 15');

    await student.goto(course);
    await openLanguage(student);
    await student.getByRole('menuitemradio', { name: 'Tiếng Việt' }).click();
    await expect(student.locator('html')).toHaveAttribute('lang', 'vi');
    const player = await student.request.get(routes.academyYouTubePlayer(mapo.academy.slug, 'M7lc1UVf-VE'));
    expect(player.ok()).toBe(true);
    expect(await player.text()).toContain('<html lang="vi">');
    await student.goto(problem);
    await runTest();
    const vietnamese = student.locator('[data-testid="ai-analysis"][data-reply-locale="vi"]');
    await expect(vietnamese).toContainText('chương trình in ra 10 thay vì 15');
    // Drag the existing output divider so the whole reply is visible in the capture.
    const divider = await student.getByRole('separator', { name: /Terminal/i }).boundingBox();
    expect(divider).not.toBeNull();
    const x = divider!.x + divider!.width / 2;
    const y = divider!.y + divider!.height / 2;
    await student.mouse.move(x, y);
    await student.mouse.down();
    await student.mouse.move(x, y - 440, { steps: 12 });
    await student.mouse.up();
    await expect(vietnamese.getByText('Vòng lặp kết thúc trước số cuối cùng', { exact: false })).toBeInViewport();
    await shot(student, '04-vietnamese-ai-help');
    await student.getByTestId('explain-simpler').click();
    const simpler = student.locator('[data-testid="ai-simpler"][data-reply-locale="vi"]');
    await expect(simpler.getByText('Bạn đã bỏ sót số cuối cùng.', { exact: true })).toBeInViewport();
    await shot(student, '05-vietnamese-simpler');

    const target = { academyId: mapo.academy.id, courseId: room.courseId, materialId: room.materialId };
    await expect.poll(async () => {
      const response = await rpc(owner, 'aiAssistant/getLibrary', target);
      return (await response.json()).json?.items?.filter((item: { textVi?: string }) => item.textVi).length ?? 0;
    }, { timeout: 180_000 }).toBeGreaterThan(2);
    await owner.goto(`${routes.academyCourse(mapo.academy.slug, room.courseId)}/lectures/${room.lectureId}/exercises/${room.materialId}`);
    await owner.getByTestId('open-ai-library').click();
    const library = owner.getByTestId('ai-library');
    await expect(library.getByTestId('ai-library-vietnamese').first()).toBeVisible();
    await owner.getByRole('heading', { name: 'What the AI teacher knows about this problem', exact: true })
      .evaluate((heading) => heading.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await expect(library.getByTestId('ai-library-vietnamese').first()).toBeInViewport();
    await shot(owner, '06-vietnamese-library-hints');
    const mistake = library.getByText('Số cuối cùng bị bỏ sót. Vòng lặp kết thúc ở đâu?', { exact: true });
    await mistake.evaluate((note) => note.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await expect(mistake).toBeInViewport();
    await shot(owner, '07-vietnamese-library-mistakes');

    // A regular manager cannot turn another campus on. The platform change
    // remains effective after a fresh read rather than just optimistic UI.
    const denied = await rpc(staff, 'academyFeatures/setEnabled', {
      academyId: other.academy.id, feature: 'VIETNAMESE_LANGUAGE', isEnabled: true,
    });
    expect(denied.status()).toBe(403);
    await admin.reload();
    await expect(mapoVietnamese).toBeChecked();
    await expect(otherVietnamese).not.toBeChecked();

    await toggleMapo();
    await expect(mapoVietnamese).not.toBeChecked();
    await expect(mapoAi).toBeChecked();
    await staff.reload();
    await expect(staff.locator('html')).toHaveAttribute('lang', 'en');
    await openLanguage(staff);
    await expect(staff.getByRole('menuitemradio')).toHaveCount(2);
  } finally {
    await Promise.all([admin, staff, student, owner].map((page) => page.context().close()));
  }
});
