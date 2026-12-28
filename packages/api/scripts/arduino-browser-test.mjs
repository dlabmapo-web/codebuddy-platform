// Only use the synthetic identity and serial ports in the disposable local suite.
import { exam, responses, weights } from './arduino-midterm.mjs';
import { checkPdfPractice } from './arduino-pdf-practice.mjs';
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
  await student.setViewportSize({ width: 1440, height: 778 });
  const guide = student.getByRole('dialog', { name: 'Welcome to the Arduino Lab!' });
  const info = panel.getByRole('button', { name: 'Arduino guide' });
  const connect = panel.getByRole('button', { name: 'Connect', exact: true });
  const hideGuide = guide.getByRole('checkbox');
  const closeGuide = guide.getByRole('button', { name: 'Close' });
  await lesson('blink');
  await expect(guide).toBeVisible();
  await expect(guide.getByRole('listitem')).toHaveCount(4);
  await snap(student, 'welcome');
  await closeGuide.click();
  await expect(panel.getByText('Editor connected')).toBeVisible();
  await expect(panel.getByText('Arduino board not connected')).toBeVisible();
  await expect(panel.locator('select')).toHaveCount(0);
  const toolbar = student.getByTestId('exercise-editor-toolbar');
  const outline = student.locator('#workspace-curriculum');
  const statement = student.getByTestId('problem-statement');
  await expect(toolbar).toBeVisible();
  await expect(outline).toBeVisible();
  await expect(statement).toBeVisible();
  expect((await outline.boundingBox()).x).toBeLessThan((await statement.boundingBox()).x);
  expect((await statement.boundingBox()).x).toBeLessThan((await toolbar.boundingBox()).x);
  const actions = panel.getByTestId('exercise-actions');
  const reset = actions.getByRole('button', { name: 'Reset', exact: true });
  await expect(reset).toBeVisible();
  await expect(actions.getByTestId('latest-submission-summary')).toBeVisible();
  // The shared workspace keeps Reset first and the score beside Submit.
  const controls = await Promise.all([reset, run, upload, submit, actions.getByTestId('latest-submission-summary')].map(button => button.boundingBox()));
  for (const [index, box] of controls.entries()) {
    expect(box).not.toBeNull();
    expect(Math.abs(box.y + box.height / 2 - controls[0].y - controls[0].height / 2)).toBeLessThan(3);
    if (index) expect(box.x).toBeGreaterThanOrEqual(controls[index - 1].x + controls[index - 1].width);
  }
  // Compare to the active Cove palette so this works in both themes.
  const brand = await student.evaluate(() => {
    const sample = document.createElement('span');
    sample.style.color = 'var(--brand)';
    document.body.append(sample);
    const color = getComputedStyle(sample).color;
    sample.remove();
    return color;
  });
  // Submit is the only primary action. Board controls share Reset's background.
  const secondary = await reset.evaluate(button => getComputedStyle(button).backgroundColor);
  expect(secondary).not.toBe(brand);
  await expect(submit).toHaveCSS('background-color', brand);
  await expect(connect).toHaveCSS('background-color', secondary);
  await expect(upload).toHaveCSS('background-color', secondary);
  await expect(run).toHaveCSS('background-color', secondary);
  const board = await panel.getByText('Arduino board not connected').boundingBox();
  const usb = await connect.boundingBox();
  expect(usb.x).toBeGreaterThan(board.x);
  expect((await info.boundingBox()).x).toBeGreaterThan(usb.x);
  await reset.click();
  const resetDialog = student.getByRole('dialog');
  await resetDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(resetDialog).toHaveCount(0);
  await expect(outline).toBeVisible();
  await build(true);
  await snap(student, 'compiled');
  await lesson('lcd');
  await expect(guide).toBeVisible();
  await student.setViewportSize({ width: 1024, height: 480 });
  await guide.getByRole('button', { name: /Need a usage guide/ }).click();
  await expect(guide.getByText(/Port unavailable/)).toBeInViewport();
  await expect(closeGuide).toBeInViewport();
  await hideGuide.check();
  await closeGuide.click();
  await info.click();
  await expect(hideGuide).toBeChecked();
  await student.keyboard.press('Escape');
  await expect(guide).toHaveCount(0);
  await student.setViewportSize({ width: 1440, height: 778 });
  await expect(panel.getByText('Last submit score')).toBeVisible();
  // Keep the USB controls beside the output tabs on a laptop with the outline open.
  const logs = await panel.getByRole('button', { name: 'Build output', exact: true }).boundingBox();
  const connection = await connect.boundingBox();
  expect(Math.abs(connection.y + connection.height / 2 - logs.y - logs.height / 2)).toBeLessThan(3);
  await snap(student, 'workspace');
  await student.setViewportSize(viewport);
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
  await expect(panel.getByRole('button', { name: /^Refresh/ })).toHaveCount(1);
  await snap(student, 'receipt');
  await lesson('lcd');
  // Reuse the student's live exercise and the same Web Serial double.
  // The helper must never be prompted for access to a device.
  const helper = await open('teacher');
  await helper.goto(academy + '/teach/classes/' + ids.class + '/students/' + studentMembership + '/live', {
    timeout: 120000,
  });
  const status = helper.getByTestId('arduino-live');
  const lines = (page) => page.locator('.monaco-editor .view-lines:visible').first();
  async function comment(page, marker) {
    await lines(page).click({ position: { x: 25, y: 10 } });
    await page.keyboard.press('Home');
    await page.keyboard.insertText('// ' + marker + '\n');
  }
  await expect(status).toContainText('Arduino board not connected', { timeout: 30000 });
  await expect(student.locator('body')).toContainText(/teacher is helping/i);
  await expect(helper.getByRole('button', { name: 'Connect', exact: true })).toHaveCount(0);
  await expect(helper.getByTestId('arduino-upload')).toHaveCount(0);
  const marker = 'live' + Date.now();
  await comment(helper, marker);
  await expect(lines(student)).toContainText(marker);
  await connect.click();
  await expect(status).toContainText('Uno R3 connected');
  await build(true);
  await expect(upload).toBeEnabled();
  await upload.click();
  await expect(status).toContainText('Upload verified', { timeout: 30000 });
  await expect(status).not.toContainText('Simulated USB');
  await snap(helper, 'live-upload');
  await helper.reload();
  await expect(status).toContainText('Upload verified', { timeout: 30000 });
  await student.getByRole('tab', { name: /display\.h/ }).click();
  await expect(lines(helper)).toContainText('GREETING');
  await comment(student, 'header' + marker);
  await expect(lines(helper)).toContainText('header' + marker);
  await expect(upload).toBeDisabled();
  await expect(status).toContainText('Earlier sketch');
  await helper.getByRole('tab', { name: /sketch\.ino/ }).click();
  await expect(lines(helper)).toContainText(marker);
  await expect(lines(student)).toContainText('GREETING');
  await helper.getByRole('button', { name: 'Return to live' }).click();
  await expect(lines(helper)).toContainText('GREETING');
  await lesson('bad');
  await expect(status).toContainText('Arduino board not connected', { timeout: 20000 });
  await expect(status).not.toContainText('Upload verified');
  await expect(guide).toHaveCount(0);
  const bad = await build(false);
  await expect(status).toContainText('Compilation failed');
  await status.getByRole('button', { name: /sketch\.ino:3:/ }).first().click();
  await snap(helper, 'live-diagnostics');
  await helper.close();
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
  await info.click();
  await expect(guide.getByRole('listitem')).toHaveCount(3);
  await closeGuide.click();
  await connect.click();
  await expect(panel.getByRole('button', { name: 'Disconnect' })).toBeEnabled();
  await expect(panel.getByText(/Uno R3 connected/)).toBeVisible();
  const baud = panel.getByRole('button', { name: 'Baud rate' });
  await baud.click();
  await student.getByRole('menuitemradio', { name: '19200 baud' }).click();
  await expect(baud).toHaveText('19200 baud');
  const ending = panel.getByRole('button', { name: 'Line ending' });
  await ending.click();
  await snap(student, 'serial-menu');
  await student.getByRole('menuitemradio', { name: 'CR+LF' }).click();
  await expect(ending).toHaveText('CR+LF');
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
    expect(await student.evaluate(() => window.fixtureSerial.prompts)).toBe(board === 'uno' ? 1 : 2);
    await expect(ending).toHaveText('CR+LF');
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
  await student.goto(academy + '/learn/tests/' + ids.rehearsal + '?classId=' + ids.class, {
    timeout: 120000,
  });
  await student.getByRole('checkbox').check();
  await student.getByRole('button', { name: 'Start test', exact: true }).click();
  await expect(student).toHaveURL(/\/attempts\//, { timeout: 30000 });
  const attempt = new URL(student.url()).pathname.split('/').pop();
  expect(attempt).toMatch(/^[a-f0-9-]{36}$/);
  const submitted = student.locator('nav').getByText('Submitted', { exact: true });
  const handIn = student.getByRole('button', { name: 'Submit', exact: true });
  for (let i = 0; i < weights.length; i++) {
    if (i) await expect(student).toHaveURL(new RegExp('item=' + (i + 1) + '(&|$)'), { timeout: 15000 });
    if (i === 1 || i === 2) {
      const img = student.frameLocator('iframe').getByAltText('Numbered components');
      await expect(img).toBeVisible({ timeout: 15000 });
      await expect.poll(() => img.evaluate((el) => el.naturalWidth)).toBeGreaterThan(400);
    }
    if (i === 1) {
      await expect(rows).toHaveCount(13);
      await rows.first().getByRole('button', { name: 'Move down 1' }).click();
      for (let j = 0; j < exam.sensors.length; j++) {
        const row = rows.filter({ hasText: exam.sensors[j] });
        const pos = await row.evaluate((el) => Array.from(el.parentElement.children).indexOf(el));
        for (let k = pos; k > j; k--) {
          await row.getByRole('button', { name: 'Move up ' + (k + 1), exact: true }).click();
        }
        await expect(rows.nth(j)).toContainText(exam.sensors[j]);
      }
    } else if (i < 8) {
      await student.getByPlaceholder('Please fill in the answer.').fill(responses[i]);
    } else {
      const source = await readFile(
        new URL('./arduino-rehearsal/' + (i === 8 ? 'claps' : 'crossing') + '.ino', import.meta.url),
        'utf8',
      );
      await expect(run).toBeEnabled({ timeout: 30000 });
      await student.locator('.monaco-editor .view-lines:visible').first().click();
      await student.keyboard.press('ControlOrMeta+a');
      await student.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
      await student.evaluate((text) => navigator.clipboard.writeText(text), source);
      await student.keyboard.press('ControlOrMeta+v');
      const buildId = await build(true);
      const result = await (await student.request.get(origin + '/api/arduino/builds/' + buildId)).json();
      expect(result.code.replace(/^\s+/gm, '')).toContain(source.trim().replace(/^\s+/gm, ''));
      await upload.click();
      await expect(panel.getByText('Upload verified')).toBeVisible({ timeout: 20000 });
      await expect(submitted).toHaveCount(i);
      await snap(student, 'midterm-' + (i + 1));
    }
    await handIn.click();
    await expect(submitted).toHaveCount(i + 1, { timeout: 15000 });
    console.log('Midterm submitted', i + 1);
  }
  const end = student.getByRole('button', { name: 'End test', exact: true });
  await end.click();
  await student.getByRole('checkbox').check();
  await end.last().click();
  await expect(student.getByText('The test has ended.')).toBeVisible({ timeout: 15000 });
  await snap(student, 'midterm-end');
  const record = JSON.parse(
    execFileSync(
      'docker',
      [
        'exec',
        process.env.COVE_NATIVE_FIXTURE_ID + '-pg',
        'psql',
        '-U',
        'postgres',
        '-d',
        'cove_native_test',
        '-Atc',
        `SELECT json_build_object('finished',ended_at IS NOT NULL,'seconds',extract(epoch from deadline_at-started_at),
      'items',items_snapshot,'practical',(SELECT count(DISTINCT material_id) FROM submissions WHERE test_attempt_id=a.id),
      'written',(SELECT json_agg(coalesce(s.score_hundredths,m.score_hundredths) ORDER BY t.position)
        FROM manual_submissions t0 JOIN materials t ON t.id=t0.material_id
        LEFT JOIN short_answer_assessments s ON s.submission_id=t0.id
        LEFT JOIN multiple_choice_assessments m ON m.submission_id=t0.id WHERE t0.test_attempt_id=a.id))
      FROM test_attempts a WHERE id='${attempt}'`,
      ],
      { encoding: 'utf8' },
    ),
  );
  expect(record.items.map((item) => item.pointsHundredths)).toEqual(weights.map((v) => v * 100));
  expect(record).toMatchObject({
    finished: true,
    seconds: 3000,
    practical: 2,
    written: [null, 10000, 10000, 10000, 10000, null, 10000, null],
  });
  console.log('Midterm completed and verified');
  await student.goto(academy + '/learn/tests/' + ids.rehearsal + '?classId=' + ids.class, {
    timeout: 120000,
  });
  await expect(student.getByText('Grading in progress')).toBeVisible({ timeout: 15000 });
  const grades = academy + '/teach/classes/' + ids.class + '/tests/' + ids.rehearsal;
  await teacher.goto(grades, { timeout: 120000 });
  const studentRow = teacher.getByRole('row').filter({ hasText: 'Alex Kim' });
  const links = studentRow.locator('td a');
  await expect(links).toHaveCount(10, { timeout: 15000 });
  const urls = await links.evaluateAll((anchors) => anchors.map((a) => a.href));
  for (const n of [1, 6, 8, 9, 10]) {
    const note = 'Local rehearsal feedback for question ' + n;
    await teacher.goto(urls[n - 1], { timeout: 120000 });
    if (n < 9) {
      await teacher.getByRole('spinbutton', { name: 'Score' }).fill('100');
      await teacher.locator('form').getByRole('checkbox').check();
      await teacher.getByLabel('Feedback', { exact: true }).fill(note);
      await teacher.getByRole('button', { name: 'Publish review' }).click();
      await expect(teacher.getByText('Review published to the learner')).toBeVisible({ timeout: 15000 });
    } else {
      await teacher.locator('.monaco-editor .view-lines').first().waitFor();
      await teacher.getByLabel('Final score').fill('80');
      await teacher.getByLabel('Feedback (optional)').fill(note);
      await teacher.getByRole('button', { name: 'Apply', exact: true }).click();
      await expect(teacher.getByText(note, { exact: true }).first()).toBeVisible({ timeout: 15000 });
    }
    console.log('Midterm reviewed', n);
  }
  await teacher.goto(grades, { timeout: 120000 });
  await expect(studentRow.locator('td').nth(2)).toHaveText('91');
  await expect(links).toHaveText(['5', '5', '5', '5', '10', '5', '10', '10', '16', '20']);
  await snap(teacher, 'midterm-grades');
  await student.reload();
  await expect(student.getByText('Score 91 / 100 pts')).toBeVisible({ timeout: 15000 });
  await snap(student, 'midterm-score');
  console.log('Verified weighted midterm score on both screens');
  await checkPdfPractice({ academy, ids, open, snap, installSerialFixture });
  console.log(
    'Browser: compile, access isolation, receipt, diagnostics, simulated USB, stale edit and review passed',
  );
} catch (error) {
  for (const [i, page] of pages.entries()) await snap(page, 'failure-' + i).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
