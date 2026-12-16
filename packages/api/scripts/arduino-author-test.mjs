// Browser round-trip against the disposable classroom started by arduino-e2e-server.mjs.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

const directory = process.env.COVE_ARDUINO_FIXTURE_DIR;
const db = new URL(process.env.DATABASE_URL);
if (
  !directory ||
  !/^native-arduino-\d+$/.test(process.env.COVE_NATIVE_FIXTURE_ID ?? '') ||
  process.env.DOTENV_CONFIG_PATH !== '/dev/null' ||
  db.protocol !== 'postgresql:' ||
  db.hostname !== '127.0.0.1' ||
  db.pathname !== '/cove_native_test'
)
  throw new Error('Run with the disposable Arduino classroom environment');
const { ids, slug, auth } = JSON.parse(await readFile(resolve(directory, 'browser.json'), 'utf8'));
assert.equal(slug, 'arduino-lab-' + ids.academy.slice(0, 6));
assert.ok(auth.manager.cookies.every((cookie) => cookie.domain === '127.0.0.1'));

const studio = 'http://127.0.0.1:3317';
const course = '/academy/' + slug + '/content/courses/' + ids.course;
const builder = '/academy/' + slug + '/learn/courses/' + ids.course;
const base = course + '/lectures/' + ids.lecture + '/exercises/';
const title = 'Show a greeting on the LCD · ' + randomUUID().slice(0, 6);
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  storageState: auth.manager,
  locale: 'en-US',
  viewport: { width: 1440, height: 1050 },
  colorScheme: 'light',
});
page.setDefaultTimeout(35_000);
page.setDefaultNavigationTimeout(100_000);
const check = expect.configure({ timeout: 35_000 });
const button = (name) => page.getByRole('button', { name, exact: true });
const project = page
  .locator('section')
  .filter({ has: page.getByRole('heading', { name: 'Arduino sketch', exact: true }) })
  .last();
const code = project.locator('.monaco-editor .view-lines');
const input = page.getByLabel(/Problem title/);
const include = page.getByRole('checkbox', { name: 'Include in course score' });
const lock = page.getByRole('checkbox', { name: 'Read-only' });
const header = button('display.h');
const main = project.getByRole('button', { name: /^sketch\.ino/ });
const errors = [];
page.on('pageerror', (e) => errors.push(e.name));
page.on('response', (response) => {
  const url = new URL(response.url());
  if (url.origin === studio && response.status() >= 400 && response.request().method() === 'POST')
    errors.push(response.status() + ' ' + url.pathname.split('/').pop());
});

async function save(name) {
  const control = button(name);
  await check(control).toBeEnabled();
  await control.click();
  await page.waitForURL((url) => url.origin === studio && url.pathname === builder, {
    timeout: 60000,
    waitUntil: 'domcontentloaded',
  });
  await check(page.getByText(title, { exact: true })).toBeVisible();
}

try {
  await page.goto(studio + base + 'new', { waitUntil: 'domcontentloaded' });
  await check(project).toBeVisible();
  await check(page.getByText('Python programming', { exact: true })).toHaveCount(0);
  // Wait for the client-only rich text and Monaco editors before editing SSR fields.
  await check(page.locator('.ProseMirror[contenteditable=true]')).toBeVisible();
  await check(project.locator('.monaco-editor')).toBeVisible();
  await input.fill(title);
  await check(input).toHaveValue(title);
  await page.locator('.ProseMirror[contenteditable=true]').click();
  await page.keyboard.insertText(
    'Show a greeting on a 16 × 2 LCD. Change the message and compile for both boards. Submit your sketch for review.',
  );
  await button('LCD display').click();
  await check(code).toContainText('lcd.init()');
  await button('Add header').click();
  const filename = project.getByPlaceholder('helper.h');
  await filename.fill('display.h');
  await filename.press('Enter');
  await check(header).toBeVisible();
  await check(lock).toBeVisible();
  await project.locator('.monaco-editor').click({ position: { x: 125, y: 20 } });
  await page.keyboard.insertText('#define GREETING "Hello, Cove!"');
  await check(code).toContainText('GREETING');
  await lock.check();
  await main.click();
  await check(code).toContainText('lcd.init()');
  await check(include).toBeChecked();
  await page.getByRole('spinbutton', { name: 'Maximum points' }).fill('80');
  await save('Create problem');
  const link = page.getByRole('link', { name: title, exact: true });
  const linkTarget = new URL(await link.getAttribute('href'), studio);
  const preview = '/academy/' + slug + '/learn/exercises/';
  assert.ok(
    linkTarget.origin === studio && linkTarget.pathname.startsWith(preview),
    'New exercise belongs to this academy',
  );
  const material = linkTarget.pathname.slice(preview.length);
  const href = base + material;
  assert.match(material, /^[a-f\d-]{36}$/i);
  assert.ok(!Object.values(ids).includes(material), 'Do not edit a seeded exercise');
  await page.goto(studio + href, { waitUntil: 'domcontentloaded' });
  await check(page.locator('.ProseMirror[contenteditable=true]')).toBeVisible();
  await check(input).toHaveValue(title);
  await check(code).toContainText('lcd.init()');
  await check(page.getByRole('spinbutton', { name: 'Maximum points' })).toHaveValue('80');
  await header.click();
  await check(code).toContainText('GREETING');
  await check(lock).toBeChecked();
  await main.click();
  await check(code).toContainText('lcd.init()');
  await include.uncheck();
  await save('Save changes');

  // Reopen with a fresh HTTP navigation. Neither the form state nor React Query
  // may be responsible for a persisted header, title, policy or score setting.
  await page.goto(studio + href, { waitUntil: 'domcontentloaded' });
  await check(page.locator('.ProseMirror[contenteditable=true]')).toBeVisible();
  await check(input).toHaveValue(title);
  await check(include).not.toBeChecked();
  await check(header).toBeVisible();
  await check(code).toContainText('lcd.init()');
  await page.evaluate(() => document.fonts.ready);
  await project.evaluate((section) => {
    section.style.scrollMarginTop = '74px';
    section.scrollIntoView({ block: 'start', behavior: 'instant' });
    section.style.removeProperty('scroll-margin-top');
  });
  await check(project).toBeInViewport({ ratio: 0.85 });
  await page.screenshot({ path: resolve(directory, 'author-editor.png'), animations: 'disabled' });
  const picker = project.locator('input[accept=".ino,.h"]');
  const files = [
    { name: 'lesson.ino', mimeType: 'text/plain', buffer: Buffer.from('#include "display.h"\nvoid setup() {}\nvoid loop() {}') },
    { name: 'display.h', mimeType: 'text/plain', buffer: Buffer.from('#define CLASSROOM 1') },
  ];
  await picker.setInputFiles(files);
  await check(page.getByText('lesson.ino → sketch.ino')).toBeVisible();
  await page.screenshot({ path: resolve(directory, 'author-import.png'), animations: 'disabled' });
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await check(code).toContainText('lcd.init()');
  await picker.setInputFiles(files);
  await button('Replace draft files').click();
  await check(code).toContainText('display.h');
  await header.click();
  await check(lock).toBeChecked();
  await check(code).toContainText('CLASSROOM');
  assert.deepEqual(errors, []);
  console.log(
    'Arduino authoring passed: created, reopened and edited LCD exercise with a read-only header and manual scoring.',
  );
} catch (error) {
  console.error('Local authoring browser failures:', errors);
  await page
    .screenshot({ path: resolve(directory, 'author-failure.png'), animations: 'disabled' })
    .catch(() => {});
  throw error;
} finally {
  await browser.close();
}
