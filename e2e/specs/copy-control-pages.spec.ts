import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { routes } from '../../packages/web/src/lib/routes';
import { signInAs } from '../support/auth';

const provider = `http://127.0.0.1:${Number(process.env.COVE_DLAB_TEST_PROVIDER_PORT ?? 4320)}`;
const studio = `http://127.0.0.1:${Number(process.env.COVE_DLAB_TEST_WEB_PORT ?? 3309)}`;

// These cases create disposable invitation links and access codes. They
// belong only to the isolated local provider, never the normal app suite.
test.skip(({ baseURL }) => baseURL !== studio, 'Requires the isolated copy-controls config');

async function fixture(request: APIRequestContext, role: 'MANAGER' | 'ADMIN') {
  const response = await request.post(provider + '/fixtures', { data: { role, legacy: true } });
  expect(response.ok()).toBe(true);
  return await response.json() as { username: string; academy: { slug: string } };
}

async function expectCopy(page: Page, button: Locator, expected: string) {
  await expect(button).toHaveClass(/\bcove-copy-button\b/);
  await expect(button).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(button.locator('svg')).toHaveCount(0);
  await button.press('Enter');
  await expect.poll(async () => (await page.evaluate(() => navigator.clipboard.readText())) === expected).toBe(true);
}

test.beforeEach(async ({ context }) => {
  await context.addCookies([{ name: 'i18next', value: 'en', url: studio }]);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
});

test('clipboard design in academy invitations and Turtle settings', async ({ page, request }, info) => {
  const manager = await fixture(request, 'MANAGER');
  await signInAs({ page, identifier: manager.username, password: 'LocalLegacyTest123!' });
  await page.goto(routes.academyInvitations(manager.academy.slug));
  await page.getByRole('button', { name: 'Create invitation', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New invitation' });
  await dialog.getByRole('textbox', { name: 'Email' }).fill('new-member@example.test');
  await dialog.getByRole('button', { name: 'Create invitation', exact: true }).click();
  const link = dialog.locator('input[readonly]');
  await expect(link).toBeVisible();
  await expectCopy(page, dialog.getByRole('button', { name: 'Copy', exact: true }), await link.inputValue());
  await dialog.screenshot({ path: info.outputPath('academy-invitation-copy.png'), mask: [link] });

  await page.goto(routes.academySettings(manager.academy.slug));
  const turtle = page.getByRole('region', { name: 'Public Turtle access' });
  await turtle.getByRole('button', { name: 'Generate code' }).click();
  const pin = turtle.locator('output');
  await expect(pin).toHaveText(/^\d{6}$/);
  const pinCopy = turtle.getByRole('button', { name: 'Copy code', exact: true });
  await expectCopy(page, pinCopy, await pin.innerText());
  await expectCopy(page, turtle.getByRole('button', { name: 'Copy Turtle link' }), studio + routes.turtle);
  await turtle.getByRole('button', { name: 'Hide code' }).click();
  await expect(pinCopy).toBeDisabled();
  await turtle.screenshot({ path: info.outputPath('turtle-settings-copy.png') });
});

test('clipboard design in platform invitation links', async ({ page, request }, info) => {
  const admin = await fixture(request, 'ADMIN');
  await signInAs({ page, identifier: admin.username, password: 'LocalLegacyTest123!', landing: /\/admin/ });
  await page.goto(routes.adminAcademyNew);
  await page.getByLabel('Academy name').fill('Copy controls test academy');
  await page.getByLabel('Address').fill('copy-controls-' + randomUUID().slice(0, 8));
  await page.getByLabel('Time zone').selectOption('Asia/Seoul');
  await page.getByRole('radio', { name: /Invite one by email/ }).check();
  await page.getByRole('textbox', { name: /First manager's email/ }).fill('first-manager@example.test');
  await page.getByRole('button', { name: 'Create academy' }).click();
  const link = page.getByLabel('Invitation link');
  await expect(link).toBeVisible();
  await expectCopy(page, page.getByRole('button', { name: 'Copy', exact: true }), await link.inputValue());
  await page.screenshot({ path: info.outputPath('platform-invitation-copy.png'), mask: [link] });
});
