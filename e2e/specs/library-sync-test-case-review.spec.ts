import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { routes } from '../../packages/web/src/lib/routes';
import { openOutline } from '../support/outline';

const root = 'test-results/library-sync-test-case-review/screenshots';
const desktop = { width: 1440, height: 960 };
const capture = (page: Page, name: string) => page.screenshot({ path: `${root}/${name}.png`, fullPage: true, animations: 'disabled' });

test('publishes real test case changes and lets an academy manager compare and resolve them', async ({ browser, page, baseURL }) => {
  const directory = process.env.COVE_LIBRARY_SYNC_BUILD_DIR;
  if (!directory || !baseURL) throw Error('Run the isolated library-sync harness');
  const f = JSON.parse(await readFile(resolve(directory, 'browser.json'), 'utf8'));
  await page.context().addCookies(f.auth.admin.cookies);
  await page.goto(routes.adminLibraryCourse(f.ids.master));
  await page.getByRole('button', { name: 'Publish updates', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: /published/i })).toBeVisible();

  const context = await browser.newContext({ baseURL, storageState: f.auth.manager, viewport: desktop });
  const manager = await context.newPage();
  await manager.goto(routes.academyLearnCourse(f.slug, f.copyId));
  await manager.getByRole('button', { name: 'Notifications', exact: true }).click();
  await expect(manager.getByText('Admin changes need your review', { exact: true })).toBeVisible();
  await manager.getByRole('button', { name: 'View course', exact: true }).click();
  await openOutline(manager);
  await manager.getByRole('link').filter({ hasText: 'Admin changes to review' }).filter({ hasText: 'Test case' }).click();
  const picker = manager.getByRole('list', { name: 'Parts to review' });
  for (const name of ['Small numbers', 'Long batch input', 'Negative balance', 'Range boundary']) {
    await expect(picker.getByRole('button', { name: new RegExp(name) })).toBeVisible();
  }
  const reviewUrl = manager.url();
  const diff = manager.getByTestId('test-case-review');
  await picker.getByRole('button', { name: 'Long batch input', exact: true }).click();
  await expect(manager.getByRole('heading', { name: 'Long batch input', exact: true })).toBeVisible();
  await expect(diff.getByRole('button', { name: 'Changes only' })).toHaveAttribute('aria-pressed', 'true');
  await expect(diff.locator('mark')).toHaveText(['42', '48', '84', '96']);
  await expect(diff).not.toContainText('day 09 total 108');
  await capture(manager, '01-changes-only-desktop');

  await diff.getByRole('button', { name: 'Full comparison', exact: true }).click();
  await expect(diff.getByRole('region', { name: 'Expected output' })).toContainText('day 09 total 108');
  await expect(diff.locator('mark')).toHaveText(['42', '48', '84', '96']);
  await capture(manager, '02-full-comparison');
  await diff.getByRole('button', { name: 'Changes only', exact: true }).click();
  await diff.getByRole('button', { name: 'Show previous shared version' }).click();
  await expect(diff.getByRole('button', { name: 'Hide previous shared version' })).toHaveAttribute('aria-expanded', 'true');
  await expect(diff.getByLabel('Input', { exact: true })).toContainText('10 101 36');
  await capture(manager, '03-previous-shared-version');

  await picker.getByRole('button', { name: 'Negative balance', exact: true }).click();
  await expect(diff.locator('mark')).toHaveText(['Example', 'Hidden test', '2', '3', '1,200 ms', '1,500 ms', 'Not set', '900 ms', 'Not set', '1']);
  await expect(diff.getByRole('heading', { name: 'Input', exact: true })).toHaveCount(0);
  await capture(manager, '04-scoring-and-limits');

  await picker.getByRole('button', { name: /Range boundary/ }).click();
  await expect(manager.getByRole('button', { name: 'Keep academy test case' })).toBeVisible();
  await expect(diff.getByText('Not present', { exact: true })).toHaveCount(2);
  await capture(manager, '05-removed-by-admin');
  await manager.getByRole('button', { name: 'Remove test case', exact: true }).click();
  const confirm = manager.getByRole('dialog', { name: 'Remove this test case?' });
  await expect(confirm).toBeVisible();
  await capture(manager, '06-confirm-removal');
  await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(picker.getByRole('button', { name: /Range boundary/ })).toBeVisible();

  const korean = await browser.newContext({ baseURL, storageState: f.auth.manager, viewport: { width: 390, height: 844 } });
  await korean.addCookies([{ name: 'i18next', value: 'ko', url: baseURL }]);
  const narrow = await korean.newPage();
  await narrow.goto(reviewUrl);
  await narrow.getByRole('button', { name: 'Long batch input', exact: true }).click();
  const narrowDiff = narrow.getByTestId('test-case-review');
  await expect(narrowDiff.getByRole('button', { name: '변경만 보기' })).toHaveAttribute('aria-pressed', 'true');
  await expect(narrowDiff.locator('mark')).toHaveText(['42', '48', '84', '96']);
  const row = narrowDiff.locator('[data-changed="true"]').first();
  expect(await row.evaluate(element => element.children[1].getBoundingClientRect().top >= element.children[0].getBoundingClientRect().bottom)).toBe(true);
  expect(await narrow.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await capture(narrow, '07-korean-narrow');
  await narrow.setViewportSize(desktop);
  await korean.addCookies([{ name: 'cove-theme', value: 'dark', url: baseURL }]);
  await narrow.reload();
  await narrow.getByRole('button', { name: 'Long batch input', exact: true }).click();
  await expect(narrow.locator('html')).toHaveClass(/\bdark\b/);
  await expect(narrowDiff.locator('mark')).toHaveText(['42', '48', '84', '96']);
  await capture(narrow, '08-korean-dark-mode');
  await korean.close();

  await picker.getByRole('button', { name: 'Small numbers', exact: true }).click();
  await expect(diff.locator('mark')).toHaveText(['4', '6', '8', '12']);
  await capture(manager, '09-short-test-case');
  await manager.getByRole('button', { name: 'Use admin version', exact: true }).click();
  await expect(manager.getByRole('status').filter({ hasText: 'Admin version applied' })).toBeVisible();
  await expect(picker.getByRole('button', { name: 'Small numbers', exact: true })).toHaveCount(0);
  await capture(manager, '10-admin-version-applied');

  await picker.getByRole('button', { name: /Range boundary/ }).click();
  await manager.getByRole('button', { name: 'Remove test case', exact: true }).click();
  await confirm.getByRole('button', { name: 'Remove test case', exact: true }).click();
  await expect(manager.getByRole('status').filter({ hasText: 'The test case was removed' })).toBeVisible();
  await expect(picker.getByRole('button', { name: /Range boundary/ })).toHaveCount(0);
  await manager.reload();
  await expect(picker.getByRole('button', { name: 'Long batch input', exact: true })).toBeVisible();
  await expect(picker.getByRole('button', { name: /Small numbers|Range boundary/ })).toHaveCount(0);
  await context.close();
});
