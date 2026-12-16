// Only use the synthetic identity and serial ports in the disposable local suite.
import { chromium, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.env.COVE_ARDUINO_FIXTURE_DIR;
if (
  !root ||
  process.env.DOTENV_CONFIG_PATH !== '/dev/null' ||
  !/^native-arduino-\d+$/.test(process.env.COVE_NATIVE_FIXTURE_ID)
)
  throw Error('Use the Arduino fixture');
const { auth, ids, slug, studentMembership } = JSON.parse(await readFile(resolve(root, 'browser.json')));
const origin = 'http://127.0.0.1:3317';
const academy = origin + '/academy/' + slug;
const browser = await chromium.launch();
const viewport = { width: 1550, height: 980 };
const pages = [];
async function open(role) {
  const page = await browser.newPage({ storageState: auth[role], viewport, locale: 'en-US' });
  pages.push(page);
  page.setDefaultTimeout(30000);
  return page;
}
async function snap(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: resolve(root, name + '.png'), animations: 'disabled' });
}
// Browser transport double with page-addressed flash and readback.
// All source, grading, compiler output and firmware downloads use real Cove.
function installSerialFixture() {
  const device = { board: 'uno', writes: 0, prompts: 0 };
  window.fixtureSerial = device;
  Object.defineProperty(navigator, 'serial', {
    value: {
      async requestPort() {
        device.prompts++;
        const mega = device.board === 'mega';
        const flash = new Uint8Array(253952);
        let addr = 0;
        return {
          getInfo: () => ({ usbVendorId: 0x2341, usbProductId: mega ? 0x42 : 0x43 }),
          async open({ baudRate }) {
            let rx;
            this.readable = new ReadableStream({
              start(controller) {
                rx = controller;
              },
            });
            if (baudRate !== 115200)
              rx.enqueue(
                new TextEncoder().encode('Simulated USB port · ' + (mega ? 'Mega 2560' : 'Uno R3') + '\n'),
              );
            this.writable = new WritableStream({
              write(frame) {
                if (baudRate !== 115200) {
                  rx.enqueue(frame);
                  return;
                }
                const p = mega ? frame.slice(5, -1) : frame.slice(0, -1);
                let data = [];
                switch (p[0]) {
                  case 1:
                    data = [8, ...new TextEncoder().encode('AVRISP_2')];
                    break;
                  case 0x75:
                    data = [0x1e, 0x95, 0x0f];
                    break;
                  case 0x1b:
                    data = [[0x1e, 0x98, 0x01][p[4]], 0];
                    break;
                  case 0x55:
                    addr = 2 * (p[1] + 256 * p[2]);
                    break;
                  case 6:
                    addr = 2 * (65536 * p[2] + 256 * p[3] + p[4]);
                    break;
                  case 0x64:
                  case 0x13:
                    flash.set(p.slice(mega ? 10 : 4), addr);
                    device.writes++;
                    break;
                  case 0x74:
                  case 0x14:
                    data = [...flash.slice(addr, addr + p[1] * 256 + p[2])];
                    if (mega) data.push(0);
                    break;
                  case 0x30:
                  case 0x10:
                  case 0x11:
                  case 0x50:
                  case 0x51:
                    break;
                  default:
                    throw Error('Unexpected command');
                }
                const reply = mega
                  ? [27, frame[1], (data.length + 2) >> 8, (data.length + 2) & 255, 14, p[0], 0, ...data]
                  : [20, ...data, 16];
                if (mega) reply.push(reply.reduce((a, b) => a ^ b, 0));
                rx.enqueue(Uint8Array.from(reply));
              },
            });
          },
          async setSignals() {},
          async close() {
            this.readable = this.writable = null;
          },
        };
      },
    },
  });
}
try {
  const student = await open('student');
  await student.addInitScript(installSerialFixture);
  // A transitioning lesson can briefly have a hidden workspace in the DOM.
  const panel = student.getByTestId('arduino-console').filter({ visible: true });
  const run = panel.getByTestId('arduino-compile');
  const upload = panel.getByTestId('arduino-upload');
  const submit = panel.getByRole('button', { name: 'Submit', exact: true });
  async function lesson(key) {
    await student.goto(academy + '/learn/exercises/' + ids[key] + '?classId=' + ids.class, {
      timeout: 120000,
    });
    await expect(panel).toHaveCount(1, { timeout: 30000 });
    await expect(run).toBeEnabled({ timeout: 30000 });
    await student.locator('.monaco-editor .view-lines:visible').first().waitFor();
  }
  async function build(ok) {
    const receipt = student.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url() === origin + '/api/arduino/builds',
    );
    await run.click();
    const res = await receipt;
    expect(res.status()).toBe(201);
    const id = (await res.json()).id;
    await expect(panel.getByText(ok ? 'Compiled successfully' : 'Compilation failed')).toBeVisible({
      timeout: 45000,
    });
    const result = await (await student.request.get(origin + '/api/arduino/builds/' + id)).json();
    expect(result.targets.map((t) => [t.board, t.ok])).toEqual([
      ['uno', ok],
      ['mega', ok],
    ]);
    console.log(
      result.status,
      result.targets.map((t) => t.durationMs),
    );
    return id;
  }
  await lesson('blink');
  await snap(student, 'welcome');
  await build(true);
  await snap(student, 'compiled');
  await lesson('lcd');
  const original = await build(true);
  const originalUrl = origin + '/api/arduino/builds/' + original;
  const first = await student.request.get(originalUrl + '/firmware/uno');
  expect(first.status()).toBe(200);
  const lcd = await build(true);
  expect(lcd).not.toBe(original);
  await expect(panel.getByText('Reused build', { exact: true })).toHaveCount(2);
  const repeat = await student.request.get(origin + '/api/arduino/builds/' + lcd + '/firmware/uno');
  expect(repeat.status()).toBe(200);
  expect((await first.body()).equals(await repeat.body())).toBe(true);
  expect((await student.request.get(originalUrl + '/firmware/uno')).status()).toBe(409);
  await snap(student, 'lcd');
  const peer = await open('peer');
  const url = origin + '/api/arduino/builds/' + lcd;
  expect((await peer.request.get(url)).status()).toBe(404);
  expect((await peer.request.get(url + '/firmware/uno')).status()).toBe(404);
  await panel.getByText('Run history', { exact: true }).click();
  await expect(panel.getByText('Compiled successfully').first()).toBeVisible();
  await snap(student, 'runs');
  await submit.click();
  await expect(panel.getByText('Submission saved').first()).toBeVisible();
  await snap(student, 'receipt');
  await lesson('bad');
  const bad = await build(false);
  await expect(upload).toBeDisabled();
  expect((await student.request.get(origin + '/api/arduino/builds/' + bad + '/firmware/uno')).status()).toBe(
    410,
  );
  await snap(student, 'errors');
  await lesson('empty');
  await expect(submit).toBeDisabled();
  await build(false);
  await lesson('echo');
  await expect(student.getByText(/Compile your sketch and upload it to a connected board/)).toBeVisible();
  await expect(submit).toHaveCount(0);
  await student.locator('.monaco-editor .view-lines').first().click();
  await student.keyboard.press('ControlOrMeta+End');
  await student.keyboard.type(' // Test the serial monitor');
  const echoId = await build(true);
  const snapshot = await (await student.request.get(origin + '/api/arduino/builds/' + echoId)).json();
  expect(snapshot.code).toContain('// Test the serial monitor');
  for (const board of ['uno', 'mega']) {
    await student.evaluate((board) => {
      window.fixtureSerial.board = board;
      window.fixtureSerial.writes = 0;
    }, board);
    await upload.click();
    await expect(panel.getByText('Upload verified')).toBeVisible({ timeout: 20000 });
    expect(await student.evaluate(() => window.fixtureSerial.writes)).toBeGreaterThan(0);
    const message = 'Testing serial echo on ' + board;
    await panel.getByLabel('Message to board').fill(message);
    await panel.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(panel.locator('pre')).toContainText(message);
    await snap(student, 'simulated-' + board);
    const plot = panel.getByRole('button', { name: 'Plot', exact: true });
    for (const raw of [200, 285, 412, 679, 915, 746, 523, 298, 56, 95, 351, 546, 817]) {
      const sample = 'raw:' + raw + ' mapped:' + Math.round(raw * 5 / 1023);
      await panel.getByLabel('Message to board').fill(sample);
      await panel.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(panel.locator('pre')).toContainText(sample);
    }
    await plot.click();
    await expect(panel.getByRole('img', { name: 'mapped' })).toBeVisible();
    await expect(panel.getByRole('img', { name: 'raw' })).toBeVisible();
    await snap(student, 'plot-' + board);
    await plot.click();
    await expect(panel.locator('pre')).toContainText('raw:817');
    await panel.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await expect(panel.getByRole('button', { name: 'Connect', exact: true })).toBeEnabled();
  }
  await student.locator('.monaco-editor .view-lines').first().click();
  await student.keyboard.press('ControlOrMeta+End');
  await student.keyboard.type(' // saved edit');
  await expect(upload).toBeDisabled();
  await panel.getByText('Build output', { exact: true }).first().click();
  await expect(panel.getByText(/Sketch changed/)).toBeVisible();
  await expect(student.locator('.view-lines').first()).toContainText('saved edit');
  const teacher = await open('teacher');
  const id = execFileSync('docker', [
    'exec',
    process.env.COVE_NATIVE_FIXTURE_ID + '-pg',
    'psql',
    '-U',
    'postgres',
    '-d',
    'cove_native_test',
    '-Atc',
    "SELECT id FROM submissions WHERE material_id='" + ids.lcd + "' ORDER BY created_at DESC LIMIT 1",
  ])
    .toString()
    .trim();
  await teacher.goto(
    academy + '/teach/classes/' + ids.class + '/students/' + studentMembership + '/submissions/' + id,
    { timeout: 120000 },
  );
  await teacher.locator('.monaco-editor .view-lines').first().waitFor();
  await teacher.getByLabel('Final score').fill('95');
  const feedback = 'Your LCD sketch uses the header correctly. Try adding a second line.';
  await teacher.getByLabel('Feedback (optional)').fill(feedback);
  await teacher.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(teacher.getByText('Awaiting teacher grading', { exact: true })).toHaveCount(0, {
    timeout: 15000,
  });
  await expect(teacher.getByText(feedback, { exact: true }).first()).toBeVisible();
  const explorer = teacher.getByRole('button', { name: 'Hide files', exact: true });
  if (await explorer.isVisible()) await explorer.click();
  await expect(teacher.locator('.monaco-editor .view-lines').first()).toContainText('setup');
  await snap(teacher, 'graded');
  await lesson('lcd');
  await panel.getByText('Submission', { exact: true }).first().click();
  await expect(panel.getByText(feedback, { exact: true }).first()).toBeVisible();
  await snap(student, 'feedback');
  await student.goto(academy + '/learn/tests/' + ids.test + '/attempts/' + ids.attempt, { timeout: 120000 });
  await expect(run).toBeEnabled({ timeout: 30000 });
  await build(true);
  await upload.click();
  await expect(panel.getByText('Upload verified')).toBeVisible({ timeout: 20000 });
  await snap(student, 'exam-practical');
  await submit.click();
  await expect(student.getByText('Which comes first?')).toBeVisible({ timeout: 15000 });
  const picture = student.frameLocator('iframe').getByAltText('Sketch to firmware to Uno');
  await expect(picture).toHaveAttribute('src', /^data:image\/png;base64,/);
  await expect.poll(() => picture.evaluate(image => image.naturalWidth)).toBe(510);
  const rows = student.locator('li[draggable=true]');
  await expect(rows).toHaveCount(2);
  await rows.first().dragTo(rows.last());
  await expect(student.getByText('Use this order')).toHaveCount(0);
  if ((await rows.first().innerText()).includes('Upload')) {
    await rows.first().getByRole('button', { name: 'Move down 1' }).click();
  }
  await expect(rows.first()).toContainText('Compile');
  await snap(student, 'exam-order');
  await student.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(student.getByText(/Last submitted/).first()).toBeVisible({ timeout: 15000 });
  await expect(student).toHaveURL(/item=2/);
  await student.reload();
  await expect(rows.first()).toContainText('Compile', { timeout: 15000 });
  await expect(student.getByText('Use this order')).toHaveCount(0);
  console.log(
    'Browser: compile, access isolation, receipt, diagnostics, simulated USB, stale edit and review passed',
  );
} catch (error) {
  for (const [i, page] of pages.entries()) await snap(page, 'failure-' + i).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
