import { expect, test, type BrowserContext } from '@playwright/test';
import { routes } from '../../packages/web/src/lib/routes';
import { enter, fixture, provider } from '../support/classroom-live';
import { openOutline } from '../support/outline';

const sample = 'M7lc1UVf-VE';
const unavailable = '00000000000';
const origin = 'http://127.0.0.1:3309';
const playName = /^(Play video|동영상 재생|재생)$/;
const playerModes = process.env.COVE_E2E_REAL_YOUTUBE === '1' ? [false, true] : [false];

async function stubPlayer(context: BrowserContext) {
  await context.route('https://www.youtube.com/iframe_api', (route) => route.fulfill({
    contentType: 'application/javascript',
    headers: { 'Cross-Origin-Resource-Policy': 'cross-origin' },
    body: `window.YT = { Player: class { constructor(frame, { events }) {
      const error = frame.src.includes('${unavailable}');
      setTimeout(() => error ? events.onError({ data: 100 }) : events.onReady(), 50);
    } destroy() {} } }; window.onYouTubeIframeAPIReady();`,
  }));
  await context.route('https://www.youtube-nocookie.com/embed/**', (route) => route.fulfill({
    contentType: 'text/html',
    headers: { 'Cross-Origin-Resource-Policy': 'cross-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' },
    body: `<!doctype html><html lang="en"><title>YouTube test player</title><style>body{background:#111;color:white;font:18px system-ui;display:grid;place-content:center;height:95vh;text-align:center}button{background:#e00;color:white;border:0;border-radius:10px;padding:12px;font:inherit;cursor:pointer}</style><p>YouTube player test fixture</p><button onclick="this.textContent='Pause video'">Play video</button></html>`,
  }));
}

for (const realPlayer of playerModes) test(`YouTube material previews, publishes, and plays in the Cove lesson${realPlayer ? ' with the public player' : ''}`, async ({ browser, context, page, request }, info) => {
  const admin = await fixture(request, 'lab_head');
  const student = await fixture(request, 'student', admin.id);
  const teacherContext = await browser.newContext({ baseURL: origin, viewport: { width: 1440, height: 1000 } });
  try {
    for (const current of [teacherContext, context]) {
      await current.addCookies([{ name: 'i18next', value: 'en', url: origin }]);
      if (!realPlayer) await stubPlayer(current);
    }
    const author = await teacherContext.newPage();
    await enter(author, admin);
    await enter(page, student);
    if (info.project.name === 'webkit') await page.setViewportSize({ width: 390, height: 844 });
    else await page.setViewportSize({ width: 1440, height: 1000 });
    const created = await request.post(`${provider}/fixtures/${admin.id}/classroom`, { data: { studentFixtureId: student.id, emptyWork: true, includePdf: true } });
    expect(created.ok()).toBe(true);
    const room = await created.json();
    const { slug } = admin.academy;
    const compatibility = realPlayer && info.project.name === 'webkit';
    const title = 'How embedded video works';
    const classId = room.classes[0].id;
    await author.goto(routes.academyCourse(slug, room.courseId), { waitUntil: 'domcontentloaded' });
    await openOutline(author);
    await author.getByRole('button', { name: 'New material', exact: true }).click();
    await author.getByRole('dialog').getByText('YouTube video', { exact: true }).click();
    await expect(author.getByRole('radio', { name: /YouTube video/ })).toBeChecked();
    await author.screenshot({ path: info.outputPath('youtube-material-picker.png'), animations: 'disabled' });
    await author.getByRole('button', { name: 'Next', exact: true }).click();
    const dialog = author.getByRole('dialog', { name: 'YouTube video' });
    await dialog.getByLabel('Title', { exact: true }).fill(title);
    await dialog.getByLabel('YouTube URL').fill('https://example.com/watch?v=' + sample);
    await dialog.getByLabel('YouTube URL').press('Tab');
    await expect(dialog.getByRole('alert')).toContainText('valid link');
    await expect(dialog.getByRole('button', { name: 'Save video' })).toBeDisabled();
    await dialog.getByLabel('YouTube URL').fill('https://www.youtube.com/watch?v=' + sample + '&t=5');
    const preview = dialog.locator('iframe');
    await expect(preview).toHaveAttribute('src', new RegExp(`/embed/${sample}\\?`));
    const previewPlay = dialog.frameLocator('iframe').getByRole('button', { name: playName });
    if (compatibility) {
      const popup = teacherContext.waitForEvent('page');
      await dialog.getByRole('link', { name: 'Open in Cove’s video player' }).click();
      const portable = await popup;
      try {
        await expect(portable.frameLocator('iframe').getByRole('button', { name: playName }).first()).toBeVisible();
      } finally { await portable.close(); }
    } else {
      await expect(previewPlay.first()).toBeVisible({ timeout: 25_000 });
      await author.screenshot({ path: info.outputPath('youtube-author-preview.png'), animations: 'disabled' });
    }
    const saved = author.waitForResponse((r) => r.url().endsWith('/api/videos') && r.request().method() === 'POST');
    await dialog.getByRole('button', { name: 'Save video' }).click();
    const response = await saved;
    expect(response.ok(), await response.text()).toBe(true);
    const { materialId } = await response.json();
    const learnerPath = routes.academyLearnVideo(slug, materialId, { classId });
    await page.goto(learnerPath, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'This activity is not available' })).toBeVisible();
    await expect(page.locator('iframe[src*="youtube-nocookie"]')).toHaveCount(0);
    const visibility = author.getByRole('switch', { name: `Show “${title}” to students` });
    await expect(visibility).not.toBeChecked();
    // The switch moves before the server has saved it.
    const shown = author.waitForResponse((r) => r.request().method() === 'POST' && /isibility$/.test(r.url()));
    await visibility.click();
    expect((await shown).ok()).toBe(true);
    await expect(visibility).toBeChecked();

    await page.goto(routes.academyLearnCourse(slug, room.courseId, { classId }), { waitUntil: 'domcontentloaded' });
    await openOutline(page);
    await page.getByRole('link', { name: new RegExp(title) }).click();
    await expect(page.getByRole('button', { name: 'Show or hide the course outline' })).toHaveAttribute('aria-expanded', 'false');
    const playerSelector = 'iframe[src*="www.youtube-nocookie.com/embed/"]';
    const player = page.locator(playerSelector);
    await expect(player).toBeVisible();
    expect(await player.getAttribute('src')).toContain('autoplay=0');
    expect(await player.getAttribute('src')).not.toContain('list=');
    expect((await player.boundingBox())?.height).toBeGreaterThanOrEqual(200);
    const mediaWrites: string[] = [];
    page.on('request', (req) => { if (/\/videos\/(session|checkpoint)/.test(req.url())) mediaWrites.push(req.url()); });
    let viewer = page;
    if (info.project.name === 'webkit') {
      const compat = page.getByRole('link', { name: 'Open in Cove’s video player' });
      const href = (await compat.getAttribute('href'))!;
      const surface = await page.request.get(href);
      expect(surface.headers()['cross-origin-embedder-policy']).toBe('unsafe-none');
      expect(surface.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
      if (compatibility) {
        const popup = context.waitForEvent('page');
        await compat.click();
        viewer = await popup;
        await expect.poll(() => new URL(viewer.url()).origin).toBe(origin);
      }
    }
    const play = viewer.frameLocator(playerSelector).getByRole('button', { name: playName }).first();
    try {
      await expect(play).toBeVisible({ timeout: 25_000 });
      if (realPlayer) {
        // The native button can appear before the remote poster has decoded.
        const thumbnail = viewer.frameLocator(playerSelector).locator('.ytp-cued-thumbnail-overlay-image');
        if (await expect(thumbnail).toHaveCSS('background-image', /^url\(/, { timeout: 5000 }).then(() => true, () => false)) {
          await thumbnail.evaluate(async (element) => {
            const url = getComputedStyle(element).backgroundImage.match(/^url\(["']?(.*?)["']?\)$/)?.[1];
            if (!url) return;
            const poster = new Image();
            poster.src = url;
            await Promise.race([poster.decode(), new Promise((resolve) => setTimeout(resolve, 2000))]).catch(() => {});
          }, undefined, { timeout: 3000 });
        }
      }
      await viewer.screenshot({ path: info.outputPath('youtube-student-lesson.png'), animations: 'disabled' });
      await play.click();
      await expect(viewer.frameLocator(playerSelector).getByRole('button', { name: /Pause(?: video)?|일시\s?중지/ }).first()).toBeVisible({ timeout: 30_000 });
    } finally { if (viewer !== page) await viewer.close(); }
    await expect(page).toHaveURL(new RegExp(`/learn/videos/${materialId}`));
    await expect(page.getByRole('button', { name: 'Watch history' })).toHaveCount(0);
    expect(mediaWrites).toEqual([]);

    if (!realPlayer) {
      await author.goto(routes.academyLearnVideo(slug, materialId, { preview: true }), { waitUntil: 'domcontentloaded' });
      await author.getByRole('button', { name: 'Edit', exact: true }).click();
      await expect(dialog.getByLabel('YouTube URL')).toHaveValue('https://www.youtube.com/watch?v=' + sample);
      await dialog.getByLabel('YouTube URL').fill('https://youtu.be/' + unavailable);
      await expect(dialog.getByRole('alert')).toContainText('could not play');
      await expect(dialog.getByRole('link', { name: 'Open on YouTube' })).toHaveAttribute('href', 'https://www.youtube.com/watch?v=' + unavailable);
      await dialog.getByRole('button', { name: 'Save video' }).click();
      await expect(dialog).toBeHidden();
      await page.goto(learnerPath, { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('alert').filter({ hasText: 'could not play' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Open on YouTube' })).toBeVisible();

      await page.goto(routes.academyLearnVideo(slug, room.videoMaterialId, { classId }), { waitUntil: 'domcontentloaded' });
      const uploaded = page.locator('video');
      await expect(uploaded).toBeVisible();
      await expect.poll(() => uploaded.evaluate((element: HTMLVideoElement) => element.videoWidth)).toBeGreaterThan(0);
      await expect(page.getByRole('button', { name: 'Watch history' })).toBeVisible();
    }
  } finally {
    await teacherContext.close();
  }
});
