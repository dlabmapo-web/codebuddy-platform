import { expect, test, type Page } from '@playwright/test';

import { routes } from '../../packages/web/src/lib/routes';
import { signInAs } from '../support/auth';

const PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'CoveDev123!';
const ADMIN = process.env.E2E_ADMIN_USERNAME ?? 'cove-admin';
const ACADEMY = 'Cove Development Academy';
const COURSE = 'E2E Python Basics';

async function openCourses(page: Page) {
  // Straight to the page: `/admin` redirects, which would cancel a later visit.
  await signInAs({
    page,
    identifier: ADMIN,
    password: PASSWORD,
    landing: /\/admin\/academies/,
    initialPath: '/admin/content/courses',
  });
}

/**
 * Turns one column on or off, and closes the menu again: while it is open the
 * table behind it is hidden from assistive technology, so no role finds it.
 */
async function toggleColumn(page: Page, name: string) {
  const item = page.getByRole('menuitem', { name, exact: true });
  // The server renders the button before the client can answer a click on it.
  await expect(async () => {
    await page.getByRole('button', { name: 'Columns' }).click({ timeout: 1_000 });
    await expect(item).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await item.click();
  await page.keyboard.press('Escape');
  await expect(item).toHaveCount(0);
}

test('the content browser scopes to one academy and opens the console editor', async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await openCourses(page);

  const summary = page.getByTestId('content-summary');
  await expect(summary).toBeVisible();
  await expect(summary).toContainText(/Courses/);
  await expect(summary).toContainText(/Classes/);
  await expect(summary).toContainText(/Problems/);
  await expect(summary).toContainText(/across \d+ academ/);

  // Narrowed to one academy, the summary becomes that academy's card.
  const option = page.getByRole('option', { name: ACADEMY });
  await expect(async () => {
    await page.getByRole('button', { name: 'Academy', exact: true }).click({ timeout: 1_000 });
    await expect(option).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await option.click();
  await page.keyboard.press('Escape');
  await expect(summary.getByRole('heading', { name: ACADEMY })).toBeVisible();
  await expect(summary).toContainText('/development-academy');

  const search = page.getByRole('textbox', { name: 'Search courses by title' });
  await search.fill(COURSE);
  await expect(page.getByRole('row').filter({ hasText: COURSE })).toBeVisible();

  // The other tile is a page of its own, with its own search.
  await summary.getByRole('link', { name: /Classes/ }).click();
  await expect(page).toHaveURL(/\/admin\/content\/classes$/);
  await expect(page.getByRole('textbox', { name: 'Search classes by name' })).toHaveValue('');
  await page.goBack();
  await expect(page).toHaveURL(/\/admin\/content\/courses\?(.*&)?academy=/);
  const courseRow = page.getByRole('row').filter({
    has: page.getByText(COURSE, { exact: true }),
  });
  await expect(courseRow).toBeVisible();
  await courseRow.getByRole('button', { name: /More/ }).click();
  await expect(page.getByRole('menuitem', { name: /Hide/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Delete course' })).toBeVisible();
  // Edit pointed at the same href as Open, so the menu offered a second name
  // for one destination. It is gone; nothing here should bring it back.
  await expect(page.getByRole('menuitem', { name: 'Edit' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // On a laptop the row's own actions must not need a sideways scroll.
  const overflow = await page.locator('table').evaluate((table) =>
    table.parentElement!.scrollWidth - table.parentElement!.clientWidth);
  expect(overflow, 'table overflowed at 1280px').toBeLessThanOrEqual(1);
  // Narrower, the table scrolls inside its own box and the page stays still.
  await page.setViewportSize({ width: 1024, height: 900 });
  expect(await page.evaluate(() =>
    document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 900 });

  await courseRow.getByRole('link', { name: 'Open' }).click();
  await expect(page).toHaveURL(
    new RegExp(
      `${routes.adminAcademyCourses('development-academy')}/[^/?]+\\?from=`,
    ),
  );
  await expect(page.getByText(/Standing in as/i)).toHaveCount(0);

  // One way out, not two. The builder's own "All courses" link stands down
  // under the console shell, which knows where the operator actually came from.
  await expect(page.getByRole('link', { name: /All courses/i })).toHaveCount(0);

  // And the rail agrees with the page. The URL is under /admin/academies, so a
  // path-only rule lights Academies while the page's own Back says Courses —
  // the sidebar and the page disagreeing on every content row an operator opens.
  await expect(
    page.locator('a[aria-current="page"], a[data-active="true"]').filter({
      hasText: 'Academy courses',
    }),
  ).toHaveCount(1);

  // Back returns to the browser the operator opened this from, filter intact —
  // not to the academy's own course index, which is where they have never been.
  // Located by href because the sidebar's own Content link shares the label and
  // points at the unfiltered `/admin/content`.
  await page.locator('a[href^="/admin/content/courses?"]').first().click();
  await expect(page).toHaveURL(/\/admin\/content\/courses\?(.*&)?academy=/);

  expect(consoleErrors).toEqual([]);
});

test('sorting reaches the server and stays in the address', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCourses(page);

  // Modules starts off, so the row actions fit beside the counts.
  await toggleColumn(page, 'Modules');
  await page.getByRole('columnheader', { name: 'Modules' }).getByRole('button').click();
  await page.getByRole('menuitem', { name: /Ascending/i }).click();
  await expect(page).toHaveURL(/sort=modules&dir=asc/);

  // The address changes first and the sorted rows follow, so ask until they do.
  const counts = page.locator('tbody tr td:nth-child(5)');
  await expect(async () => {
    const numbers = (await counts.allInnerTexts()).map((text) => Number(text.trim()));
    expect(numbers.length).toBeGreaterThan(0);
    expect(numbers).toEqual([...numbers].sort((left, right) => left - right));
  }).toPass({ timeout: 15_000 });

  // Lectures is summed after the rows load, so it must not offer a sort that
  // could only ever order the page against itself.
  await expect(
    page.getByRole('columnheader', { name: 'Lectures' }).getByRole('button'),
  ).toHaveCount(0);
});

test('the columns menu hides and restores a content column', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCourses(page);

  const header = page.getByRole('columnheader', { name: 'Lectures' });
  await expect(header).toBeVisible();

  await toggleColumn(page, 'Lectures');
  await expect(header).toHaveCount(0);

  await toggleColumn(page, 'Lectures');
  await expect(header).toBeVisible();
});
