import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { routes } from '../../packages/web/src/lib/routes';
import { openOutline } from '../support/outline';

const week = 'Week 2 · Expressions';
const lesson = 'Working with numbers';
const problem = 'Double a number';
const row = (page: Page, title: string) => page.getByRole('button', { name: new RegExp('^Visibility for ' + title + ' ·') });
async function picture(page: Page, name: string) {
  // The eye previews the opposite action while hovered. Capture the saved state.
  await page.mouse.move(1, 1);
  await page.screenshot({
    path: 'test-results/library-visibility/' + name + '.png', fullPage: !/draft|korean-library|mobile/.test(name),
    animations: 'disabled', style: 'nextjs-portal, .tsqd-parent-container, .tsqd-open-btn-container { display: none !important; }',
  });
}

async function choose(page: Page, title: string, label: string, screenshot?: string) {
  await row(page, title).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: label, exact: true }).check();
  if (screenshot) await picture(page, screenshot);
  await dialog.getByRole('button', { name: 'Save visibility' }).click();
  await expect(dialog).toHaveCount(0);
}

const eye = (page: Page, title: string) => page.getByRole('switch', { name: 'Visibility for ' + title, exact: true });
async function flip(page: Page, title: string, visible: boolean) {
  const control = eye(page, title);
  await expect(control).toHaveAttribute('aria-checked', String(!visible));
  await control.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(control).toHaveAttribute('aria-checked', String(visible));
  await expect(control).toHaveAttribute('title', /This campus controls/);
}

test('one master updates three campus copies while only Bundang changes its week', async ({ page, browser }) => {
  const dir = process.env.COVE_LIBRARY_SYNC_BUILD_DIR;
  if (!dir) throw Error('Use the disposable library sync browser suite');
  const f = JSON.parse(await readFile(resolve(dir, 'browser.json'), 'utf8'));
  await page.context().addCookies(f.auth.admin.cookies);
  const manager = await browser.newPage({ storageState: f.auth.manager, viewport: { width: 1440, height: 960 } });
  const student = await browser.newPage({ storageState: f.auth.student, viewport: { width: 1440, height: 960 } });
  const learn = routes.academyLearnCourse(f.slug, f.copyId, { classId: f.ids.classId });
  const openStudent = async () => {
    await student.goto(learn, { timeout: 120_000 });
    await expect(student.getByRole('button', { name: 'Expand or collapse Your first program', expanded: false })).toBeVisible();
    await openOutline(student);
    await expect(student.getByText('Hello, Python', { exact: true }).first()).toBeVisible();
  };
  await page.setViewportSize({ width: 1500, height: 1000 });
  await page.goto(routes.adminLibraryCourse(f.ids.master), { timeout: 120_000 });
  await expect(page.getByRole('button', { name: `Expand or collapse “${lesson}”`, expanded: false })).toBeVisible();
  await openOutline(page);
  await expect(row(page, week)).toHaveAccessibleName(/Hidden by default/);
  await picture(page, '01-library');
  await choose(page, week, 'Visible by default at campuses', '02-draft');
  await page.getByText(/Visibility · 1 shown, 0 hidden/).click();
  await picture(page, '03-publish-preview');
  await openStudent();
  await expect(student.getByText(week, { exact: true })).toHaveCount(0);
  await picture(student, '04-student-before');
  const { mapo, bundang } = f.visibilityCopies;
  const campus = async (copy: { slug: string; copyId: string }) => {
    await manager.goto(routes.academyLearnCourse(copy.slug, copy.copyId), { timeout: 120_000 });
    await openOutline(manager);
    await expect(manager.getByText(/Manage linked items|Follow Library|Enable Library visibility sync/)).toHaveCount(0);
  };
  const publish = async () => {
    await page.getByRole('button', { name: 'Publish updates', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: /published/i })).toBeVisible();
  };
  await campus(bundang);
  await flip(manager, week, true);
  await picture(manager, '05-bundang-early');
  await page.reload();
  await openOutline(page);
  await page.getByText(/Visibility · 1 shown, 0 hidden/).click();
  await expect(page.getByText(/Linked copies 3 · Preserved campus settings 1/)).toBeVisible();
  await picture(page, '06-publish');
  await publish();

  await expect(async () => {
    await openStudent();
    await expect(student.getByText(problem, { exact: true }).first()).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 45000 });
  await expect(student.getByText('Check your understanding', { exact: true })).toHaveCount(0);
  await picture(student, '07-student-visible');
  await campus(mapo);
  await expect(eye(manager, week)).toBeChecked();

  // Gangnam changes individual rows, leaving the module untouched.
  await campus(f);
  await flip(manager, lesson, false);
  await openStudent();
  await expect(student.getByText(problem, { exact: true })).toHaveCount(0);
  await flip(manager, lesson, true);
  await flip(manager, problem, false);
  await openStudent();
  await expect(student.getByText('Arithmetic operators', { exact: true }).first()).toBeVisible();
  await expect(student.getByText(problem, { exact: true })).toHaveCount(0);
  await picture(student, '08-student-problem-hidden');
  await manager.setViewportSize({ width: 390, height: 844 });
  await flip(manager, problem, true);
  await picture(manager, '09-mobile');
  await manager.setViewportSize({ width: 1440, height: 960 });
  await openStudent();
  await expect(student.getByText(problem, { exact: true }).first()).toBeVisible();

  // Change an untouched quiz in the same release to prove the worker has
  // reached all three copies, even the one that keeps Week 2 open.
  const quiz = 'Check your understanding';
  await page.reload();
  await openOutline(page);
  await choose(page, week, 'Hidden by default at campuses');
  await choose(page, quiz, 'Visible by default at campuses');
  await expect(page.getByText(/Visibility · 1 shown, 1 hidden/)).toBeVisible();
  await publish();
  for (const [copy, visible, name] of [
    [f, false, '10-gangnam-hidden'],
    [mapo, false, '11-mapo-hidden'],
    [bundang, true, '12-bundang-visible'],
  ] as const) {
    await expect(async () => {
      await campus(copy);
      await expect(eye(manager, quiz)).toBeChecked({ timeout: 3000 });
    }).toPass({ timeout: 45000 });
    await expect(eye(manager, week)).toHaveAttribute('aria-checked', String(visible));
    await picture(manager, name);
  }
  await openStudent();
  await expect(student.getByText(week, { exact: true })).toHaveCount(0);
  await student.goto(routes.academyLearnExercise(f.slug, f.exerciseId, { classId: f.ids.classId }), { timeout: 120_000 });
  await expect(student.getByRole('heading', { name: 'This activity is not available' })).toBeVisible();
  await expect(student.getByText(problem, { exact: true })).toHaveCount(0);
  await picture(student, '13-direct-link');

  for (const tab of [page, manager]) {
    await tab.context().addCookies([{ name: 'i18next', value: 'ko', url: new URL(tab.url()).origin }]);
    await tab.reload();
    await openOutline(tab);
  }
  await page.getByRole('button', { name: /Week 2 · Expressions 공개 설정/ }).click();
  await expect(page.getByRole('radio', { name: '학원에 기본 숨김' })).toBeChecked();
  await picture(page, '14-korean-library');
  const koreanEye = manager.getByRole('switch', { name: /Week 2 · Expressions 공개 설정/ });
  await expect(koreanEye).toBeChecked();
  await koreanEye.focus();
  await manager.keyboard.press('Space');
  await expect(koreanEye).not.toBeChecked();
  await expect(manager.getByRole('dialog')).toHaveCount(0);
  await manager.keyboard.press('Tab');
  await picture(manager, '15-korean-campus');
  await manager.close();
  await student.close();
});
