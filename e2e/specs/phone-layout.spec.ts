import { expect, test, type Locator, type Page } from '@playwright/test';

import { routes } from '../../packages/web/src/lib/routes';
import { signInAs } from '../support/auth';

/**
 * What a phone must show without being asked.
 *
 * Page-level overflow checks cannot see these: the studio clips sideways, so a
 * control past the right edge is lost without the document growing.
 *
 * Requires `pnpm --filter @cove/api db:seed` and `db:seed:e2e`.
 */
const PASSWORD = process.env.E2E_STUDENT_PASSWORD ?? 'CoveDev123!';
const STUDENT = process.env.E2E_STUDENT_USERNAME ?? 'cove-student';
const MANAGER = process.env.E2E_MANAGER_EMAIL ?? 'manager@cove.test';

test.use({ viewport: { width: 390, height: 844 } });

async function expectWithinWidth(page: Page, target: Locator) {
  // Polled: a list still settling can replace the element between two reads.
  await expect
    .poll(async () => {
      const box = await target.boundingBox();
      return box !== null && box.x >= 0 && box.x + box.width <= page.viewportSize()!.width;
    })
    .toBe(true);
}

test('a student can reach their profile menu', async ({ page }) => {
  const academySlug = await signInAs({ page, identifier: STUDENT, password: PASSWORD });
  await page.goto(routes.academyLearnCourses(academySlug));
  await expectWithinWidth(page, page.locator('header').getByRole('button', { name: 'My page' }));
});

test('a manager can read who each member is', async ({ page }) => {
  const academySlug = await signInAs({ page, identifier: MANAGER, password: PASSWORD });
  await page.goto(routes.academyPeople(academySlug));
  const person = page.getByRole('row').nth(1).getByRole('cell').nth(1);
  await expectWithinWidth(page, person);
  expect((await person.boundingBox())!.width).toBeGreaterThanOrEqual(160);
});
