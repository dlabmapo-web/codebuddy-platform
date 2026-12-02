import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';

import { routes } from '../../packages/web/src/lib/routes';

const provider = 'http://127.0.0.1:4320';
const studio = 'http://127.0.0.1:3309';
const pickers = [
  { action: 'Assign courses', title: 'Assign courses', save: 'Save assignments', slug: 'courses', count: '2 courses selected', total: 40 },
  // The D.LAB lab head is also eligible to teach this class.
  { action: 'Add teachers', title: 'Teachers of this class', save: 'Save teachers', slug: 'teachers', count: '2 selected.', total: 41 },
  { action: 'Add students', title: 'Add students', save: 'Add to class', slug: 'students', count: '2 students selected', total: 40 },
] as const;

async function fullyVisible(option: Locator, list: Locator) {
  const [row, area] = await Promise.all([option.boundingBox(), list.boundingBox()]);
  return Boolean(row && area && row.y >= area.y - 1 && row.y + row.height <= area.y + area.height + 1);
}

async function swipe(cdp: CDPSession, list: Locator, down: boolean) {
  const area = await list.boundingBox();
  if (!area) throw new Error('The option list is outside the dialog.');
  const x = Math.round(area.x + Math.min(area.width / 2, 100));
  const start = Math.round(area.y + area.height * (down ? 0.85 : 0.15));
  const distance = area.height * (down ? -0.7 : 0.7);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: start }] });
  for (let step = 1; step <= 8; step++) {
    const y = Math.round(start + distance * step / 8);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function scrollToEnd(page: Page, list: Locator, row: Locator, down: boolean, cdp?: CDPSession) {
  if (cdp) {
    for (let attempt = 0; attempt < 36 && !await fullyVisible(row, list); attempt++) {
      await swipe(cdp, list, down);
    }
  } else {
    await list.hover();
    const distance = await list.evaluate(element => element.scrollHeight);
    await page.mouse.wheel(0, down ? distance : -distance);
  }
  await expect.poll(() => fullyVisible(row, list)).toBe(true);
}

test('course, teacher and student pickers scroll and save with long lists', async ({ page, request }, testInfo) => {
  const phone = testInfo.project.name === 'mobile-touch';
  const regular = phone ? { width: 390, height: 844 } : { width: 1280, height: 900 };
  const short = phone ? { width: 390, height: 520 } : { width: 1024, height: 600 };
  const cdp = phone ? await page.context().newCDPSession(page) : undefined;

  await page.context().addCookies([{ name: 'i18next', value: 'en', url: studio }]);
  const manager = await request.post(provider + '/fixtures', { data: { role: 'lab_head', name: 'Teacher 00' } });
  expect(manager.ok()).toBe(true);
  const { id, academy } = await manager.json() as { id: string; academy: { slug: string } };
  const login = await page.request.get('/sso/start', { maxRedirects: 0 });
  const target = new URL(login.headers().location!);
  target.searchParams.set('fixture', id);
  await page.goto(provider + '/os/authorize?' + target.searchParams);
  await expect(page).toHaveURL(new URL(routes.academyClasses(academy.slug), studio).href);
  const fixture = await request.post(`${provider}/fixtures/${id}/class-pickers`);
  expect(fixture.ok(), await fixture.text()).toBe(true);
  const { classId } = await fixture.json() as { classId: string };
  await page.goto(routes.academyClass(academy.slug, classId));

  for (const picker of pickers) {
    await test.step(picker.action, async () => {
      const action = page.getByRole('button', { name: picker.action, exact: true });
      const dialog = page.locator('[role="dialog"]').filter({
        has: page.locator('h2').filter({ hasText: new RegExp(`^${picker.title}$`) }),
      });
      const trigger = dialog.locator('button[role="combobox"]');
      const popover = page.locator('[data-slot="popover-content"]');
      const list = page.locator('[data-slot="command-list"]');
      const search = page.locator('[data-slot="command-input"]');
      const options = list.getByRole('option');
      const pick = (row: Locator) => phone ? row.tap() : row.click();

      const open = async () => {
        await action.click();
        await expect(dialog).toBeVisible();
        if (!phone) await trigger.click();
        else await expect(trigger).toHaveCount(0);
        await expect(options).toHaveCount(picker.total, { timeout: 20_000 });
        await expect.poll(() => list.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
      };

      await page.setViewportSize(short);
      await open();
      const backgroundY = await page.evaluate(() => window.scrollY);
      await scrollToEnd(page, list, options.last(), true, cdp);
      await expect.poll(() => list.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
      await expect(search).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => window.scrollY)).toBe(backgroundY);
      await page.screenshot({ path: testInfo.outputPath(`${picker.slug}-short.png`), animations: 'disabled' });

      await scrollToEnd(page, list, options.first(), false, cdp);
      if (phone) {
        await pick(options.first());
      } else {
        await search.press('ArrowDown');
        await search.press('Enter');
        const edge = await dialog.boundingBox();
        if (!edge) throw new Error('The class dialog disappeared while choosing options.');
        await page.mouse.click(edge.x + 8, edge.y + edge.height / 2);
        await expect(popover).toHaveCount(0);
      }
      await expect(dialog.getByText(/^(1 (course |student )?selected)\.?$/)).toBeVisible();
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(dialog).toHaveCount(0);

      await page.setViewportSize(regular);
      await open();
      await expect(dialog.getByText(/^(0 (courses |students )?selected)\.?$/)).toBeVisible();
      const labels = await options.allTextContents();
      const nameOf = (text: string) => text.match(/(?:Python course|Teacher|Student) \d{2}/)![0];
      const firstName = nameOf(labels[0]!);
      const lastName = nameOf(labels.at(-1)!);

      await pick(options.first());
      await scrollToEnd(page, list, options.last(), true, cdp);
      await pick(options.last());
      await page.screenshot({ path: testInfo.outputPath(`${picker.slug}.png`), animations: 'disabled' });
      await search.fill('no matching option for this test');
      await expect(options).toHaveCount(0);
      await expect(list.getByText(/matches that search/)).toBeVisible();
      await search.fill(lastName);
      await expect(options).toHaveCount(1);
      await search.clear();
      await expect(options).toHaveCount(picker.total);

      if (!phone) {
        await page.keyboard.press('Escape');
        await expect(popover).toHaveCount(0);
        await expect(trigger).toBeFocused();
      }
      await expect(dialog.getByText(picker.count, { exact: true })).toBeVisible();
      await dialog.getByRole('button', { name: picker.save, exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByText(firstName, { exact: true })).toBeVisible();
      await expect(page.getByText(lastName, { exact: true })).toBeVisible();
      const unselected = nameOf(labels[2]!);
      await expect(page.getByText(unselected, { exact: true })).toHaveCount(0);
    });
  }
});
