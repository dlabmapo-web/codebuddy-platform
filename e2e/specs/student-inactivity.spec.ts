import { expect, test } from '@playwright/test';
import { routes } from '../../packages/web/src/lib/routes';
import { signInAs } from '../support/auth';

test('students can continue coursework after 31 idle minutes', async ({ page }) => {
  const academy = await signInAs({
    page, identifier: 'student@cove.test', password: process.env.E2E_STUDENT_PASSWORD ?? 'CoveDev123!',
  });
  const courses = routes.academyLearnCourses(academy);
  await page.goto(courses);
  await page.waitForLoadState('domcontentloaded');
  const started = Date.now();
  for (const minutes of [16, 31]) {
    await page.clock.setFixedTime(started + minutes * 60_000);
    // The retired countdown checked the absolute time once per second.
    await page.waitForTimeout(1_200);
    await expect(page.getByRole('button', { name: /continue session|계속 사용하기/i })).toHaveCount(0);
    await expect(page).toHaveURL(url => url.pathname === courses);
  }
  await page.goto(routes.academyLearnClasses(academy));
  await expect(page).toHaveURL(url => url.pathname === routes.academyLearnClasses(academy));
});
