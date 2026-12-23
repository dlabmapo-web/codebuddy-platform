import { expect, type Page } from '@playwright/test';

/**
 * Open every module and lecture on a course page, which starts closed.
 *
 * Found by state rather than by label, so it works in every language and for
 * both the staff outline and the student one. A lecture appears only once its
 * module is open, and a click before hydration is lost, hence the retry.
 */
export async function openOutline(page: Page) {
  const outline = page.getByRole('main');
  const toggle = outline.locator('h2 > button[aria-expanded], button[aria-expanded][data-state]:not([aria-haspopup]):enabled');
  const closed = outline.locator('h2 > button[aria-expanded="false"], button[aria-expanded="false"][data-state="closed"]:not([aria-haspopup]):enabled');
  await expect(toggle.first()).toBeVisible();
  await expect(async () => {
    while (await closed.count()) await closed.first().click({ timeout: 2_000 });
    expect(await closed.count()).toBe(0);
  }).toPass({ timeout: 30_000 });
}
