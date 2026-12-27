import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { routes } from '../../packages/web/src/lib/routes';

const provider = 'http://127.0.0.1:4320';
const origin = 'http://127.0.0.1:3309';
type Fixture = { id: string; academy: { id: string; slug: string } };

async function fixture(request: APIRequestContext, role: string, parentFixtureId?: string): Promise<Fixture> {
  const response = await request.post(`${provider}/fixtures`, { data: { role, parentFixtureId } });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

async function enter(page: Page, account: Fixture) {
  await page.context().addCookies([{ name: 'i18next', value: 'en', url: origin }]);
  const response = await page.request.get('/sso/start', { maxRedirects: 0 });
  const target = new URL(response.headers().location!);
  target.searchParams.set('fixture', account.id);
  await page.goto(`${provider}/os/authorize?${target.searchParams}`);
  await expect(page).toHaveURL(/\/academy\//);
}

async function classroom(page: Page, request: APIRequestContext, options: Record<string, boolean>) {
  const author = await fixture(request, 'lab_head');
  const student = await fixture(request, 'student', author.id);
  await enter(page, author);
  await enter(page, student);
  const response = await request.post(`${provider}/fixtures/${author.id}/classroom`, { data: { studentFixtureId: student.id, emptyWork: true, ...options } });
  expect(response.ok(), await response.text()).toBe(true);
  const room = await response.json();
  return { room, slug: author.academy.slug, academyId: author.academy.id, classId: room.classes[0].id as string };
}

const serveSignedPdf = (page: Page, opened: string[], delay = 0) =>
  page.route('https://dlab-sso-provider.invalid/storage/v1/object/sign/**', async (route) => {
    opened.push(route.request().url());
    if (delay) await new Promise((done) => setTimeout(done, delay));
    await route.fulfill({
      path: resolve('e2e/fixtures/lecture-material.pdf'), contentType: 'application/pdf',
      headers: { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' },
    });
  });

/** The same through the browser's own protocol: `page.route` turns its cache off, which would hide what a returning student sees. */
async function serveSignedPdfCached(page: Page, opened: string[], delay: number) {
  const session = await page.context().newCDPSession(page);
  const body = (await readFile('e2e/fixtures/lecture-material.pdf')).toString('base64');
  session.on('Fetch.requestPaused', async ({ requestId, request }) => {
    opened.push(request.url);
    await new Promise((done) => setTimeout(done, delay));
    // The reader may have dropped this request while it waited.
    await session.send('Fetch.fulfillRequest', { requestId, responseCode: 200, body, responseHeaders: [
      { name: 'Content-Type', value: 'application/pdf' }, { name: 'Access-Control-Allow-Origin', value: '*' },
      { name: 'Cross-Origin-Resource-Policy', value: 'cross-origin' },
    ] }).catch(() => undefined);
  });
  await session.send('Fetch.enable', { patterns: [{ urlPattern: 'https://dlab-sso-provider.invalid/*' }] });
}

/** A steady school-like connection, so runs can be compared. Chromium only. */
async function slowNetwork(page: Page) {
  const session = await page.context().newCDPSession(page);
  await session.send('Network.enable');
  await session.send('Network.emulateNetworkConditions', { offline: false, latency: 60, downloadThroughput: 1_250_000, uploadThroughput: 625_000 });
}

/** Seen on the very frame it appears. Playwright's own waits look as rarely as twice a second, which rounds every time up. */
const seen = (page: Page, selector: string) => page.waitForFunction((target) => {
  const node = document.querySelector(target);
  return Boolean(node?.checkVisibility({ visibilityProperty: true }) && node.getBoundingClientRect().width);
}, selector, { polling: 'raf', timeout: 60_000 });

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

test('a PDF is requested and loaded once', async ({ page, request, browserName }, info) => {
  const { room, slug, classId } = await classroom(page, request, { includePdf: true, materialLoading: true });
  const opened: string[] = [], reads: string[] = [];
  // 800 ms stands for downloading a slide deck of about 1 MB.
  if (browserName === 'chromium') await serveSignedPdfCached(page, opened, 800);
  else await serveSignedPdf(page, opened, 800);
  page.on('request', (sent) => { if (/\/api\/documents\?/.test(sent.url()) && sent.method() === 'GET') reads.push(sent.url()); });
  if (browserName === 'chromium') await slowNetwork(page);
  const url = routes.academyLearnMaterial(slug, room.pdfMaterialId, 'PDF_DOCUMENT', { classId });
  const times: number[] = [], counts: Array<{ browserReads: number; pdfDownloads: number }> = [];
  for (let run = 0; run < 6; run++) {
    opened.length = 0; reads.length = 0;
    const started = Date.now();
    await page.goto(url, { waitUntil: 'commit' });
    await seen(page, '.react-pdf__Page__canvas');
    times.push(Date.now() - started);
    await page.waitForTimeout(1_000);
    counts.push({ browserReads: reads.length, pdfDownloads: opened.length });
  }
  // The first run also warms the server.
  const result = { page: 'PDF', medianMs: median(times.slice(1)), times, counts };
  console.log(JSON.stringify(result));
  if (process.env.COVE_LOADING_RESULTS) await writeFile(`${process.env.COVE_LOADING_RESULTS}-pdf-${browserName}.json`, JSON.stringify(result));
  await page.screenshot({ path: info.outputPath('pdf-open.png') });
  // The streamed page replaces its loading screen; no hidden copy stays behind.
  await expect(page.getByTestId('material-loading')).toHaveCount(0);
  await expect(page.locator('footer')).toHaveCount(1);
  for (const count of counts) expect(count).toEqual({ browserReads: 0, pdfDownloads: 1 });
});

test('the first PDF page is readable and interactive before hydration and the signed download', async ({ page, request, browserName }) => {
  const { room, slug, classId } = await classroom(page, request, { includePdf: true, includeFirstPage: true, materialLoading: true });
  const workers: string[] = [];
  page.on('worker', worker => {
    if (worker.url().includes('/pdf.worker.min.mjs')) workers.push(worker.url());
  });
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const chunks = /\/_next\/static\/chunks\/.*\.js(\?|$)/;
  await page.route('https://dlab-sso-provider.invalid/storage/v1/object/sign/**', async route => {
    await waiting;
    await route.fulfill({
      path: resolve('e2e/fixtures/lecture-material.pdf'), contentType: 'application/pdf',
      headers: { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' },
    });
  });
  const preview = page.locator('[data-pdf-first-page]');
  const zoom = page.locator('[data-pdf-action="zoom"]');
  const current = page.locator('[data-pdf-action="page"]');
  async function openAndInteract(beforeHydration: boolean) {
    await page.goto(routes.academyLearnMaterial(slug, room.pdfMaterialId, 'PDF_DOCUMENT', { classId }), { waitUntil: 'commit' });
    await expect(preview).toBeVisible();
    await expect.poll(() => preview.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    const reader = page.locator('[data-pdf-start]');
    if (beforeHydration) expect(await reader.evaluate(node => 'pdfMounted' in node)).toBe(false);
    const line = page.locator('[data-pdf-sheet="1"] text').first();
    await expect(line).toContainText('Cove PDF lesson');
    // In WebKit boundingBox reports the SVG origin. Use the glyph coordinates
    // transformed to screen pixels so the mouse starts on the actual text.
    const box = await line.evaluate((el: SVGTextElement) => {
      const bounds = el.getBBox();
      const matrix = el.getScreenCTM()!;
      const start = new DOMPoint(bounds.x, bounds.y).matrixTransform(matrix);
      return { x: start.x, y: start.y, width: bounds.width * matrix.a, height: bounds.height * matrix.d };
    });
    await page.mouse.move(box.x + 1, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 6 });
    await page.mouse.up();
    expect(await page.evaluate(() => window.getSelection()?.toString())).toContain('PDF lesson');
    const width = (await preview.boundingBox())!.width;
    await page.locator('[data-pdf-action="plus"]').click();
    await expect.poll(async () => (await preview.boundingBox())!.width).toBeGreaterThan(width);
    const chosenZoom = await zoom.inputValue();
    await page.locator('[data-pdf-action="next"]').click();
    await expect(page.locator('[data-pdf-sheet="2"]')).toBeVisible();
    await expect(current).toHaveValue('2');
    if (beforeHydration) expect(await reader.evaluate(node => 'pdfMounted' in node)).toBe(false);
    await page.keyboard.press('ArrowLeft');
    await expect(preview).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(current).toHaveValue('2');
    await page.locator('[data-pdf-sheet="2"] text').first().evaluate(line => {
      window.getSelection()?.selectAllChildren(line);
    });
    await expect(page.locator('.react-pdf__Page__canvas')).toHaveCount(0);
    return chosenZoom;
  }
  let chosenZoom: string;
  try {
    if (browserName === 'webkit') {
      // WebKit waits for pending scripts before revealing the streamed page.
      // Verify the controls with no reader bundle, then check the handoff on a
      // fresh navigation with normal scripts and the same delayed file.
      await page.route(chunks, async route => {
        const response = await route.fetch();
        if ((await response.text()).includes('data-pdf-action')) {
          await route.fulfill({ contentType: 'application/javascript', body: '' });
        } else {
          await route.fulfill({ response });
        }
      });
      await openAndInteract(true);
      await page.unroute(chunks);
    } else {
      await page.route(chunks, async route => {
        await waiting;
        await route.continue();
      });
    }
    chosenZoom = await openAndInteract(browserName !== 'webkit');
    // Chromium is still holding every app chunk and the original PDF.
    if (browserName === 'chromium') await expect.poll(() => workers.length).toBe(1);
  } finally { release(); }
  // Rendering the original must not discard a selection while the reader is copying.
  await expect(page.locator('.react-pdf__Page__textContent')).toContainText('page two');
  expect(await page.evaluate(() => window.getSelection()?.toString())).toContain('page two');
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await expect(page.locator('.react-pdf__Page__canvas')).toBeVisible();
  await expect(preview).toHaveCount(0);
  await expect(current).toHaveValue('2');
  await expect(zoom).toHaveValue(chosenZoom);
  if (browserName === 'chromium') expect(workers).toHaveLength(1);
});

test('a failed early PDF worker falls back to the regular viewer', async ({ page, request, browserName }) => {
  test.skip(browserName !== 'chromium', 'This test intercepts module worker requests in Chromium.');
  const { room, slug, classId } = await classroom(page, request, { includePdf: true, includeFirstPage: true, materialLoading: true });
  const opened: string[] = [];
  await serveSignedPdf(page, opened, 0);
  let requests = 0;
  await page.route('**/pdfjs/*/pdf.worker.min.mjs', route => {
    requests++;
    return requests === 1 ? route.abort() : route.continue();
  });
  await page.goto(routes.academyLearnMaterial(slug, room.pdfMaterialId, 'PDF_DOCUMENT', { classId }));
  await expect(page.locator('.react-pdf__Page__canvas')).toBeVisible();
  await page.locator('[data-pdf-action="next"]').click();
  await expect(page.locator('.react-pdf__Page__textContent')).toContainText('page two');
  expect(requests).toBe(2);
  expect(opened).toHaveLength(1);
});

test('an attached PDF starts from the server read and transfers once alongside the editor', async ({ page, request, browserName }) => {
  const { room, slug, classId } = await classroom(page, request, { includePdf: true, materialLoading: true });
  const opened: string[] = [], reads: string[] = [];
  if (browserName === 'chromium') await serveSignedPdfCached(page, opened, 800);
  else await serveSignedPdf(page, opened, 800);
  page.on('request', sent => {
    const url = new URL(sent.url());
    if (url.pathname.endsWith('/documents') && url.searchParams.get('exerciseMaterialId') === room.materialId)
      reads.push(url.href);
  });
  await page.goto(routes.academyLearnExercise(slug, room.materialId, { classId, mode: 'student' }), { waitUntil: 'commit' });
  await seen(page, '.react-pdf__Page__canvas');
  await seen(page, '.monaco-editor');
  expect(reads).toHaveLength(0);
  expect(opened).toHaveLength(1);
});

test('a problem picture is a cached file that only its readers can open', async ({ page, browser, request, browserName }, info) => {
  const { room, slug, academyId, classId } = await classroom(page, request, { includeImageNavigation: true });
  const problem = (index: number) => routes.academyLearnExercise(slug, room.imageMaterialIds[index], { classId, mode: 'student' });
  if (browserName === 'chromium') await slowNetwork(page);
  const picture = page.locator('[data-lesson-body]').getByRole('img').first();
  // A locator can spend hundreds of milliseconds waiting to find the image.
  // Record the browser's own timestamp on the first frame with a visible picture.
  const visible = async () => {
    const frame = await page.waitForFunction(() => {
      const image = document.querySelector<HTMLImageElement>('[data-lesson-body] img');
      if (!image?.complete || !image.naturalWidth || !image.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return 0;
      const rect = image.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight
        && rect.right > 0 && rect.left < innerWidth ? Math.round(performance.now()) : 0;
    }, undefined, { polling: 'raf', timeout: 30_000 });
    return frame.jsonValue();
  };
  const times: number[] = [];
  for (let run = 0; run < 6; run++) {
    await page.goto(problem(0), { waitUntil: 'commit' });
    times.push(await visible());
  }
  const result = { page: 'Problem picture', medianMs: median(times.slice(1)), times };
  console.log(JSON.stringify(result));
  if (process.env.COVE_LOADING_RESULTS) await writeFile(`${process.env.COVE_LOADING_RESULTS}-picture-${browserName}.json`, JSON.stringify(result));
  await page.screenshot({ path: info.outputPath('problem-picture.png') });

  const src = (await picture.getAttribute('src'))!;
  expect(src).toMatch(/^\/api\/learn\/lesson-images\//);
  if (browserName === 'chromium') {
    const transferred = await page.evaluate((address) => (performance.getEntriesByName(new URL(address, location.href).href)[0] as PerformanceResourceTiming).transferSize, src);
    expect(transferred).toBe(0);
  }
  const first = await page.request.get(src);
  expect(first.status()).toBe(200);
  expect(first.headers()).toMatchObject({ 'cache-control': 'private, max-age=600', 'content-type': expect.stringMatching(/^image\//) });
  expect(first.headers().vary).toMatch(/Cookie/i);
  const again = await page.request.get(src, { headers: { 'If-None-Match': first.headers().etag! } });
  expect(again.status()).toBe(304);

  // Signed out, and a student of another academy.
  const signedOut = await browser.newContext({ baseURL: origin });
  expect((await signedOut.request.get(src)).status()).toBe(401);
  await signedOut.close();
  const outsider = await browser.newPage({ baseURL: origin });
  const elsewhere = await fixture(request, 'lab_head');
  await enter(outsider, elsewhere);
  const refused = await outsider.request.get(src);
  expect([403, 404]).toContain(refused.status());
  expect(refused.headers()['cache-control']).toContain('no-store');
  await outsider.close();
  // A picture of another problem is not opened through this one.
  await page.goto(problem(1));
  await visible();
  const other = (await picture.getAttribute('src'))!.match(/lesson-images\/([^?]+)/)![1];
  expect((await page.request.get(src.replace(/lesson-images\/[^?]+/, `lesson-images/${other}`))).status()).toBe(404);
  expect(academyId).toBeTruthy();
});

test('every material answers a click with its own loading screen', async ({ page, request }, info) => {
  test.skip(process.env.COVE_WEB_COURSES_PRODUCTION !== '1', 'Next prefetches loading screens only in a production build.');
  const { room, slug, classId } = await classroom(page, request, { includePdf: true, includeTurtle: true, includeExplanation: true, materialLoading: true });
  // Nothing is loaded early for someone saving data, so every screen is seen.
  await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true } }));
  const opened: string[] = [];
  await serveSignedPdf(page, opened, 1_500);
  let hold = false;
  await page.route(/\/learn\//, async (route) => {
    const headers = route.request().headers();
    if (hold && headers.rsc && !headers['next-router-prefetch'] && !headers['next-router-segment-prefetch']) await new Promise((done) => setTimeout(done, 1_500));
    await route.continue();
  });
  const materials: Array<[string, string, string]> = [
    ['quiz', room.quizMaterialId, 'MULTIPLE_CHOICE'], ['pdf', room.pdfMaterialId, 'PDF_DOCUMENT'],
    ['turtle', room.turtleMaterialId, 'TURTLE_EXERCISE'], ['explanation', room.explanationMaterialId, 'EXPLANATION'],
    ['video', room.videoMaterialId, 'VIDEO_LESSON'],
  ];
  const start = routes.academyLearnMaterial(slug, room.writtenMaterialId, 'WRITTEN_RESPONSE', { classId });
  for (const [name, id, type] of materials.filter(([, id]) => id)) {
    hold = false;
    await page.goto(start);
    await expect(page.getByRole('textbox').first()).toBeVisible({ timeout: 60_000 });
    const href = routes.academyLearnMaterial(slug, id, type, { classId });
    const router = `(window).next.router`;
    await page.evaluate(`${router}.prefetch(${JSON.stringify(href)})`);
    await page.waitForTimeout(800);
    hold = true;
    const clicked = Date.now();
    await page.evaluate(`${router}.push(${JSON.stringify(href)})`);
    await expect(page.getByTestId('material-loading')).toBeVisible({ timeout: 1_200 });
    console.log(JSON.stringify({ material: name, loadingScreenMs: Date.now() - clicked }));
    await page.waitForTimeout(450);
    await page.screenshot({ path: info.outputPath(`loading-${name}.png`) });
    await expect(page.getByTestId('material-loading')).toHaveCount(0, { timeout: 30_000 });
    if (name === 'pdf') {
      await expect(page.getByTestId('pdf-loading').first()).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({ path: info.outputPath('loading-pdf-pages.png') });
      await expect(page.locator('.react-pdf__Page__canvas').first()).toBeVisible({ timeout: 30_000 });
    }
  }
  // Someone who asks for less motion still sees the screen, standing still.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  hold = false;
  await page.goto(start);
  await expect(page.getByRole('textbox').first()).toBeVisible({ timeout: 60_000 });
  const quiz = JSON.stringify(routes.academyLearnMaterial(slug, room.quizMaterialId, 'MULTIPLE_CHOICE', { classId }));
  await page.evaluate(`(window).next.router.prefetch(${quiz})`);
  await page.waitForTimeout(800);
  hold = true;
  await page.evaluate(`(window).next.router.push(${quiz})`);
  await expect(page.getByTestId('material-loading')).toBeVisible();
  expect(await page.locator('.cove-loading-float').evaluate((node) => getComputedStyle(node).animationName)).toBe('none');
});

test('the next material is downloaded early, and only opening it counts', async ({ page, request, browserName }) => {
  const { room, slug, classId } = await classroom(page, request, { includePdf: true, materialLoading: true, includeImageNavigation: true });
  const opened: string[] = [], views: string[] = [], pictures: string[] = [];
  if (browserName === 'chromium') await serveSignedPdfCached(page, opened, 800);
  else await serveSignedPdf(page, opened, 800);
  page.on('request', (sent) => {
    if (sent.method() === 'POST' && /\/api\/explanations\/view/.test(sent.url())) views.push(sent.url());
    if (/\/api\/learn\/lesson-images\/[0-9a-f-]{36}\?/.test(sent.url())) pictures.push(sent.url());
  });
  if (browserName === 'chromium') await slowNetwork(page);
  const results: Array<{ next: string; ms: number }> = [];
  const next = page.locator('footer:visible').getByText(/^(Next|다음)$/);

  // The PDF follows the written answer.
  await page.goto(routes.academyLearnMaterial(slug, room.writtenMaterialId, 'WRITTEN_RESPONSE', { classId }));
  await expect(page.getByRole('textbox').first()).toBeVisible();
  await page.waitForTimeout(8_000);
  const early = opened.length;
  expect(views).toEqual([]);
  let started = Date.now();
  await next.click();
  await seen(page, '.react-pdf__Page__canvas');
  results.push({ next: 'PDF', ms: Date.now() - started });
  await expect.poll(() => views.length).toBe(1);

  // A problem with a picture follows another one.
  await page.goto(routes.academyLearnExercise(slug, room.imageMaterialIds[0], { classId, mode: 'student' }));
  const picture = page.locator('[data-lesson-body]').getByRole('img').first();
  const drawn = () => expect.poll(() => picture.evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth > 0 && node.src).catch(() => false), { intervals: [20], timeout: 30_000 });
  await drawn().toBeTruthy();
  const current = await picture.getAttribute('src');
  await expect(page.getByRole('button', { name: /^Run$/ }).first()).toBeEnabled({ timeout: 60_000 });
  await page.waitForTimeout(8_000);
  const before = new Set(pictures.map((url) => url.replace(origin, '')));
  started = Date.now();
  await next.click();
  await drawn().not.toBe(new URL(current!, origin).href);
  await drawn().toBeTruthy();
  results.push({ next: 'Problem picture', ms: Date.now() - started });
  console.log(JSON.stringify(results));
  if (process.env.COVE_LOADING_RESULTS) await writeFile(`${process.env.COVE_LOADING_RESULTS}-next-${browserName}.json`, JSON.stringify(results));
  expect(early).toBe(1);
  expect(opened).toHaveLength(1);
  expect(before).toContain(await picture.getAttribute('src'));
});

test('a course page brings the editor before a problem needs it', async ({ page, request, browserName }) => {
  const { room, slug, classId } = await classroom(page, request, { includePdf: true });
  const files: string[] = [];
  page.on('requestfinished', (sent) => { if (/\/(monaco|pyodide)\/|pdf\.worker/.test(sent.url())) files.push(sent.url()); });
  if (browserName === 'chromium') await slowNetwork(page);
  await page.goto(routes.academyLearnCourse(slug, room.courseId, { classId }));
  await expect.poll(() => files.some((url) => url.endsWith('.wasm')), { timeout: 60_000 }).toBe(true);
  expect(files.some((url) => /editor\.api-/.test(url))).toBe(true);
  expect(files.some((url) => /pdf\.worker/.test(url))).toBe(true);
  const started = Date.now();
  await page.goto(routes.academyLearnMaterial(slug, room.materialId, 'PROGRAMMING_EXERCISE', { classId }), { waitUntil: 'commit' });
  await seen(page, '.monaco-editor');
  const editorMs = Date.now() - started;
  await expect(page.getByRole('button', { name: /^Run$/ }).first()).toBeEnabled({ timeout: 60_000 });
  const result = { page: 'First problem after the course page', editorMs, runMs: Date.now() - started };
  console.log(JSON.stringify(result));
  if (process.env.COVE_LOADING_RESULTS) await writeFile(`${process.env.COVE_LOADING_RESULTS}-tools-${browserName}.json`, JSON.stringify(result));
});
