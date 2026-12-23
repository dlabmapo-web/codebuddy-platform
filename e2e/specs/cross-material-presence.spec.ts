import { test, expect, type APIRequestContext, type Page, type Route } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { monitoringClientEvents, monitoringServerEvents } from '../../packages/shared/src/monitoring/events';
import { observationEvents } from '../../packages/shared/src/monitoring/observation';
import { routes } from '../../packages/web/src/lib/routes';

const provider = `http://127.0.0.1:${Number(process.env.COVE_DLAB_TEST_PROVIDER_PORT ?? 4320)}`;
const studio = `http://127.0.0.1:${Number(process.env.COVE_DLAB_TEST_WEB_PORT ?? 3309)}`;
type Fixture = { id: string; academy: { id: string; slug: string } };
async function fixture(request: APIRequestContext, role: string, parentFixtureId?: string, name = role === 'student' ? 'Cove Student' : undefined): Promise<Fixture> {
  const response = await request.post(provider + '/fixtures', { data: { role, parentFixtureId, name } });
  expect(response.ok()).toBe(true); return response.json();
}
async function enter(page: Page, data: Fixture) {
  const response = await page.request.get('/sso/start', { maxRedirects: 0, timeout: 90_000 });
  const target = new URL(response.headers().location!); target.searchParams.set('fixture', data.id);
  await page.goto(provider + '/os/authorize?' + target.searchParams);
  await expect(page).toHaveURL(new RegExp('/academy/' + data.academy.slug + '/(?:classes|teach/classes|learn/classes)$'));
}
async function code(page: Page, value?: string) {
  return page.evaluate(next => {
    const monaco = (window as unknown as { monaco?: { editor: { getEditors(): Array<{ getDomNode(): HTMLElement | null; getModel(): { getValue(): string; setValue(value: string): void } | null }> } } }).monaco;
    const editor = monaco?.editor.getEditors().find(item => item.getDomNode()?.getClientRects().length && getComputedStyle(item.getDomNode()!).visibility !== 'hidden');
    const model = editor?.getModel();
    if (next !== undefined) model?.setValue(next);
    return model?.getValue();
  }, value);
}
const pointerOffsets = new WeakMap<Page, number>();
async function moveOverCode(page: Page) {
  const lines = page.locator('.monaco-editor .view-lines').first();
  await expect(lines).toBeVisible(); const box = await lines.boundingBox();
  // Each call must end at a new eligible point. Returning to the same pixel
  // can be coalesced into a no-op by the pointer publisher.
  const offset = pointerOffsets.get(page) === 60 ? 100 : 60;
  pointerOffsets.set(page, offset);
  expect(box).not.toBeNull(); await page.mouse.move(box!.x + offset, box!.y + 10, { steps: 4 });
}
const markers = '[data-testid="peer-pointer"], [data-testid="peer-pointer-elsewhere"], [data-testid="peer-pointer-direction"]';

async function printPosition(page: Page) {
  const line = page.locator('.monaco-editor:visible .view-line').first();
  await expect(line).toContainText('print');
  return line.evaluate((element) => {
    const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (text.nextNode()) {
      const index = text.currentNode.textContent?.indexOf('print') ?? -1;
      if (index < 0) continue;
      const range = document.createRange();
      range.setStart(text.currentNode, index + 2);
      range.setEnd(text.currentNode, index + 3);
      const bounds = range.getBoundingClientRect();
      return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    }
    throw new Error('The visible editor did not paint the print token');
  });
}

async function expectCodePointerAtPrint(from: Page, to: Page) {
  const point = await printPosition(from);
  await from.mouse.move(point.x, point.y, { steps: 4 });
  const arrow = to.locator('[data-testid="peer-pointer"][data-peer-surface="editor"]');
  await expect(arrow).toBeVisible();
  const target = await printPosition(to);
  await expect.poll(async () => {
    const bounds = await arrow.boundingBox();
    return bounds ? Math.hypot(bounds.x + 3.75 - target.x, bounds.y + 2 - target.y) : Infinity;
  }).toBeLessThan(5);
}

test('Pasting Example 1 waits for Enter before sending all four bracket input lines', async ({ page, browser, request }, info) => {
  const learnerContext = await browser.newContext({ baseURL: studio, viewport: { width: 1440, height: 1000 } });
  const sample = '3\n([]){}\n([)]\n{{[[(())]]}}';
  const expected = ['YES', 'NO', 'YES'];
  const program = [
    "pair = {')': '(', ']': '[', '}': '{'}",
    'for _ in range(int(input())):',
    '    stack = []',
    '    ok = True',
    '    for ch in input():',
    '        if ch in pair:',
    '            if not stack or stack.pop() != pair[ch]:',
    '                ok = False',
    '                break',
    '        else:',
    '            stack.append(ch)',
    "    print('YES' if ok and not stack else 'NO')",
  ].join('\n');
  const results = async (target: Page, terminal: string) =>
    (await target.getByTestId(terminal).innerText()).split(/\r?\n/).filter(line => /^(YES|NO)$/.test(line));
  try {
    const english = { name: 'i18next', value: 'en', url: studio };
    await page.context().addCookies([english]);
    await learnerContext.addCookies([english]);
    await learnerContext.grantPermissions(['clipboard-read', 'clipboard-write']);
    const manager = await fixture(request, 'lab_head');
    const student = await fixture(request, 'student', manager.id);
    const learner = await learnerContext.newPage();
    await Promise.all([enter(page, manager), enter(learner, student)]);
    const seeded = await request.post(`${provider}/fixtures/${manager.id}/classroom`, {
      data: { studentFixtureId: student.id, teacherFixtureId: manager.id, bracketExample: true },
    });
    expect(seeded.ok(), await seeded.text()).toBe(true);
    const room = await seeded.json();
    const slug = manager.academy.slug;
    const classId = room.classes[0].id;
    await learner.goto(routes.academyLearnExercise(slug, room.materialId, { classId }));
    await expect.poll(() => code(learner)).toBeTruthy();
    await code(learner, program);
    await page.goto(routes.academyTeachStudentLive(slug, classId, room.studentMembershipId));
    await expect(page.getByTestId('observation-connection')).toHaveText('Live');
    await expect.poll(() => code(page)).toBe(program);

    const run = learner.getByRole('button', { name: 'Run', exact: true });
    await run.click();
    const field = learner.getByRole('textbox', { name: 'Program input' });
    await expect(field).toBeVisible();
    const example = learner.getByRole('article').filter({
      has: learner.getByRole('heading', { name: 'Example 1', exact: true }),
    });
    const copyInput = example.getByRole('button', { name: 'Copy', exact: true }).first();
    await expect(copyInput).toHaveAccessibleDescription(/input/i);
    await copyInput.click();
    await expect.poll(() => learner.evaluate(() => navigator.clipboard.readText())).toBe(sample);
    await field.click();
    await learner.keyboard.press('ControlOrMeta+V');
    await expect(field).toHaveValue(sample);
    expect(await results(learner, 'terminal')).toEqual([]);
    await expect(page.getByTestId('mirrored-waiting')).toBeVisible();
    await expect(page.getByTestId('mirrored-terminal')).not.toContainText('([]){}');
    await learner.screenshot({ path: info.outputPath('student-paste-staged.png') });
    await field.press('Enter');
    try {
      await expect.poll(() => results(learner, 'terminal'), { timeout: 8_000 }).toEqual(expected);
    } finally {
      await learner.screenshot({ path: info.outputPath('student-after-paste.png') });
    }
    await expect(field).toHaveCount(0);
    await expect(run).toBeEnabled();
    await expect.poll(() => results(page, 'mirrored-terminal')).toEqual(expected);
    await expect(page.getByTestId('mirrored-waiting')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('teacher-mirrored-paste.png') });
  } finally {
    await learnerContext.close();
  }
});

test('Live problem description stays still at the scrollbar threshold', async ({ page, browser, request }, info) => {
  const studentContext = await browser.newContext({ baseURL: studio, viewport: { width: 1280, height: 900 } });
  const english = { name: 'i18next', value: 'en', url: studio };
  const frame = (target: Page) => target.frameLocator('iframe[title="Problem"]');
  const block = frame(page).locator('.cove-code-example--corner');
  const hide = (target: Page) => target.getByRole('button', { name: 'Hide problem description' });
  const screenshot = (target: Page, name: string) => target.screenshot({ path: info.outputPath(name), animations: 'disabled' });
  const paneFor = async (target: Page) => target.locator(`[id="${await hide(target).getAttribute('aria-controls')}"]`);
  const closeOutline = async (target: Page) => {
    const close = target.getByRole('button', { name: 'Close the course outline' });
    if (await close.isVisible()) await close.click();
  };
  let observationStarts = 0;
  let observationStops = 0;
  page.on('websocket', socket => socket.on('framesent', ({ payload }) => {
    if (typeof payload !== 'string') return;
    if (payload.includes(`"${observationEvents.start}"`)) observationStarts++;
    if (payload.includes(`"${observationEvents.stop}"`)) observationStops++;
  }));

  try {
    await page.context().addCookies([english]);
    await studentContext.addCookies([english]);
    const studentPage = await studentContext.newPage();
    const manager = await fixture(request, 'lab_head');
    const student = await fixture(request, 'student', manager.id);
    await Promise.all([enter(page, manager), enter(studentPage, student)]);
    const seeded = await request.post(`${provider}/fixtures/${manager.id}/classroom`, {
      data: { studentFixtureId: student.id, teacherFixtureId: manager.id, includeProblemCodeExample: true, includeTurtle: true, includeTurtleSolution: true },
    });
    expect(seeded.ok(), await seeded.text()).toBe(true);
    const room = await seeded.json();
    const classId = room.classes[0].id;
    const slug = manager.academy.slug;
    await studentPage.goto(routes.academyLearnExercise(slug, room.materialId, { classId }));
    await expect.poll(() => code(studentPage)).toContain('print');
    await closeOutline(studentPage);
    await page.goto(routes.academyTeachStudentLive(slug, classId, room.studentMembershipId));
    await expect(page.getByTestId('observation-connection')).toHaveText('Live');
    await closeOutline(page);
    const teacherPane = await paneFor(page);
    const studentPane = await paneFor(studentPage);
    const canvas = '[data-collab-canvas="statement"]';
    await expect(teacherPane.locator(canvas)).toBeVisible();
    await expect(studentPane.locator(canvas)).toBeVisible();
    await expect(block).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));

    // A sized native scrollbar forces classic geometry even on overlay hosts.
    // The pane's overflow policy and canvas sizing are still the application's.
    const classicClass = 'e2e-classic-statement-scrollbar';
    const classic = `:is(.${classicClass}, [id=${JSON.stringify(await teacherPane.getAttribute('id'))}])`;
    const classicStyle = await page.addStyleTag({ content: `
      ${classic}::-webkit-scrollbar { width: 16px }
      ${classic}::-webkit-scrollbar-thumb { background: #9399a5; border-radius: 8px }
    ` });
    const gutter = await page.evaluate(className => {
      const probe = document.createElement('div');
      probe.className = className;
      probe.style.cssText = 'position:absolute; width:100px; height:20px; overflow-y:scroll';
      document.body.append(probe);
      const width = probe.offsetWidth - probe.clientWidth;
      probe.remove();
      return width;
    }, classicClass);
    expect(gutter).toBe(16);

    const threshold = await teacherPane.evaluate((pane, scrollbar) => {
      const mirror = pane.querySelector<HTMLElement>('[data-collab-canvas="statement"]')!;
      const chrome = mirror.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;
      const outerWidth = (pane as HTMLElement).offsetWidth;
      const wide = mirror.offsetHeight * outerWidth / mirror.offsetWidth + chrome;
      const narrow = mirror.offsetHeight * (outerWidth - scrollbar) / mirror.offsetWidth + chrome;
      return { wide, narrow, height: Math.round((wide + narrow) / 2), current: pane.clientHeight };
    }, gutter);
    const desktop = page.viewportSize()!;
    await page.setViewportSize({ ...desktop, height: desktop.height + threshold.height - threshold.current });
    const actualHeight = await teacherPane.evaluate(pane => pane.clientHeight);
    expect(actualHeight).toBeGreaterThan(threshold.narrow);
    expect(actualHeight).toBeLessThan(threshold.wide);

    const readFrames = () => teacherPane.evaluate(async pane => {
      const frame = pane.querySelector<HTMLIFrameElement>('iframe[title="Problem"]')!;
      const example = frame.contentDocument!.querySelector('.cove-code-example--corner')!;
      // Allow a genuine resize to reach the canvas's animation-frame observer.
      for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      const samples: number[][] = [];
      for (let i = 0; i < 120; i++) {
        await new Promise(requestAnimationFrame);
        const bounds = frame.getBoundingClientRect();
        const box = example.getBoundingClientRect();
        const scale = bounds.width / frame.offsetWidth;
        samples.push([pane.clientWidth, pane.scrollHeight,
          bounds.x + box.x * scale, bounds.y + box.y * scale, box.width * scale, box.height * scale]);
      }
      return samples;
    });
    const expectStable = async (name: string) => {
      const samples = await readFrames();
      await info.attach(name, { body: JSON.stringify(samples), contentType: 'application/json' });
      expect(new Set(samples.map(sample => sample[0])).size, name).toBe(1);
      for (let column = 1; column < samples[0].length; column++) {
        const values = samples.map(sample => sample[column]);
        expect(Math.max(...values) - Math.min(...values), `${name} geometry column ${column}`).toBeLessThanOrEqual(1);
      }
    };
    await expectStable('classic scrollbar, 120 frames');
    expect(await teacherPane.evaluate(pane => (pane as HTMLElement).offsetWidth - pane.clientWidth)).toBe(gutter);
    await screenshot(page, '01-teacher-stable-description.png');

    // Drag the chevron while watching, then exercise the reading position
    // with a real wheel in the narrow layout.
    const widthBeforeDrag = (await teacherPane.boundingBox())!.width;
    const studentWidthBeforeDrag = (await studentPane.boundingBox())!.width;
    await hide(page).hover();
    const resize = (await hide(page).boundingBox())!;
    const grabX = resize.x + resize.width / 2;
    const grabY = resize.y + resize.height / 2;
    await page.mouse.move(grabX, grabY);
    await page.mouse.down();
    await page.mouse.move(grabX + 32, grabY, { steps: 4 });
    await page.mouse.up();
    await expect(hide(page)).toHaveAttribute('aria-expanded', 'true');
    await expect.poll(async () => (await teacherPane.boundingBox())!.width - widthBeforeDrag).toBeCloseTo(32, 0);
    expect((await studentPane.boundingBox())!.width).toBe(studentWidthBeforeDrag);
    await expectStable('after dragging the divider, 120 frames');
    await page.setViewportSize({ width: 720, height: 860 });
    await closeOutline(page);
    const studentGeometry = () => studentPane.evaluate(pane => [pane.clientWidth, pane.clientHeight, pane.scrollTop]);
    const before = await studentGeometry();
    const paneBox = (await teacherPane.boundingBox())!;
    await page.mouse.move(paneBox.x + 12, paneBox.y + 40);
    await page.mouse.wheel(0, 1500);
    await expect.poll(() => teacherPane.evaluate(pane => pane.scrollHeight - pane.clientHeight - pane.scrollTop)).toBeLessThanOrEqual(1);
    await page.mouse.wheel(0, -100);
    await expect.poll(() => teacherPane.evaluate(pane => pane.scrollHeight - pane.clientHeight - pane.scrollTop)).toBeGreaterThan(50);
    const mid = await teacherPane.evaluate(pane => pane.scrollTop);
    expect(mid).toBeGreaterThan(0);
    await hide(page).press('Enter');
    await expect(teacherPane).toBeHidden();
    await expectCodePointerAtPrint(studentPage, page);
    await expectCodePointerAtPrint(page, studentPage);
    await screenshot(page, '02-teacher-description-collapsed.png');
    await page.getByRole('button', { name: 'Show problem description' }).press('Enter');
    await expect(teacherPane).toBeVisible();
    await expect.poll(async () => Math.abs(await teacherPane.evaluate(pane => pane.scrollTop) - mid),
      { message: `reopening restores the reading position near ${mid}`, timeout: 5000 }).toBeLessThanOrEqual(2);
    expect(await studentGeometry()).toEqual(before);
    await screenshot(page, '03-teacher-stacked-description.png');

    await page.setViewportSize(desktop);
    const desktopPane = (await teacherPane.boundingBox())!;
    await page.mouse.move(desktopPane.x + 12, desktopPane.y + 35);
    await page.mouse.wheel(0, -1500);
    await expect.poll(() => teacherPane.evaluate(pane => pane.scrollTop), { timeout: 5000 }).toBe(0);
    const statementText = (target: Page) => target.getByTestId('problem-statement')
      .getByText('Two integers separated by a space.', { exact: true });
    for (const [from, to] of [[studentPage, page], [page, studentPage]] as const) {
      const sourceText = statementText(from);
      const targetText = statementText(to);
      await expect(sourceText).toBeInViewport();
      await expect(targetText).toBeInViewport();
      const arrow = to.locator('[data-testid="peer-pointer"][data-peer-surface="statement"]');
      let xOffset = 12;
      await expect.poll(async () => {
        const source = (await sourceText.boundingBox())!;
        await from.mouse.move(source.x + xOffset, source.y + source.height / 2, { steps: 3 });
        xOffset = xOffset === 12 ? 24 : 12;
        if (!(await arrow.isVisible())) return false;
        const target = (await targetText.boundingBox())!;
        const marker = await arrow.boundingBox({ timeout: 500 });
        return !!marker && marker.x >= target.x - 4 && marker.x <= target.x + target.width + 4
          && marker.y >= target.y - 4 && marker.y <= target.y + target.height + 4;
      }, { timeout: 10_000, message: 'the peer marker lands on the same statement text' }).toBe(true);
    }

    await classicStyle.evaluate(style => { style.parentNode?.removeChild(style); });
    await expectStable('default scrollbar, 120 frames');
    const run = studentPage.getByRole('button', { name: 'Run', exact: true });
    await expect(run).toBeEnabled();
    await run.click();
    const output = (target: Page, terminal: string) => target.getByTestId(terminal).getByText('5', { exact: true });
    await expect(output(page, 'mirrored-terminal')).toBeVisible({ timeout: 30_000 });
    await expect(output(studentPage, 'terminal')).toBeVisible();
    await screenshot(page, '04-teacher-mirrored-output.png');
    await screenshot(studentPage, '05-student-workspace.png');

    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: 'Show answer', exact: true }).click();
    const answerDialog = page.getByRole('dialog');
    const copyAnswer = answerDialog.getByRole('button', { name: 'Copy answer 1', exact: true });
    await expect(copyAnswer).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(copyAnswer).toHaveClass(/cove-copy-button--corner/);
    await copyAnswer.press('Enter');
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('print(sum(map(int, input().split())))');
    await screenshot(page, '06-teacher-answer-copy.png');
    await page.keyboard.press('Escape');
    await expect(answerDialog).toBeHidden();

    // A decoded image arriving after the frame's initial measurement should
    // increase its scroll range without starting the width/height loop again.
    const mirrorHeight = () => teacherPane.locator(canvas).evaluate(node => (node as HTMLElement).offsetHeight);
    const initialHeight = await mirrorHeight();
    await teacherPane.evaluate(async pane => {
      const frame = pane.querySelector<HTMLIFrameElement>('iframe[title="Problem"]')!;
      const doc = frame.contentDocument!;
      const image = doc.createElement('img');
      doc.getElementById('cove-rich-text-root')!.append(image);
      image.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="240"><rect width="200" height="240" fill="#93c5fd"/></svg>');
      await image.decode();
    });
    await expect.poll(mirrorHeight).toBeGreaterThan(initialHeight + 150);
    await expectStable('after the description image loads, 120 frames');
    expect({ observationStarts, observationStops }).toEqual({ observationStarts: 1, observationStops: 0 });

    // The same button is used on the real file-aware Turtle solution viewer.
    await page.goto(routes.academyLearnManual(slug, room.turtleMaterialId, { preview: true }));
    await page.getByRole('button', { name: 'View solution', exact: true }).click();
    const turtleSolution = page.getByRole('dialog', { name: 'View solution', exact: true });
    await turtleSolution.getByRole('tab', { name: 'palette.py' }).click();
    const turtleCopy = turtleSolution.getByRole('button', { name: 'Copy palette.py' });
    await expect(turtleCopy).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(turtleCopy.locator('svg')).toHaveCount(0);
    await turtleCopy.press('Enter');
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('COLOR = "red"\n');
    await expect(turtleCopy).toHaveText('Copied');
    expect(await turtleCopy.evaluate(button => button.scrollWidth <= button.clientWidth)).toBe(true);
    await screenshot(page, '07-turtle-solution-copy.png');
  } finally {
    await studentContext.close();
  }
});

test('Problem description divider resizes, collapses and reopens independently of the outline', async ({ page, browser, request }, info) => {
  const learnerContext = await browser.newContext({ baseURL: studio, viewport: { width: 1440, height: 1000 } });
  const english = { name: 'i18next', value: 'en', url: studio };
  const toolbar = (target: Page) => target.getByTestId('exercise-editor-toolbar');
  const divider = (target: Page) => target.getByTestId('problem-description-divider');
  const hide = { name: 'Hide problem description' };
  const show = { name: 'Show problem description' };
  const screenshot = (target: Page, name: string) => target.screenshot({ path: info.outputPath(name), animations: 'disabled' });
  try {
    await page.context().addCookies([english]);
    await learnerContext.addCookies([english]);
    const manager = await fixture(request, 'lab_head');
    const student = await fixture(request, 'student', manager.id);
    const learner = await learnerContext.newPage();
    await enter(page, manager);
    await enter(learner, student);
    const seeded = await request.post(`${provider}/fixtures/${manager.id}/classroom`, {
      data: { studentFixtureId: student.id, teacherFixtureId: manager.id, includeProblemCodeExample: true },
    });
    expect(seeded.ok(), await seeded.text()).toBe(true);
    const room = await seeded.json();
    const slug = manager.academy.slug;
    const classId = room.classes[0].id;

    await learner.goto(routes.academyLearnExercise(slug, room.materialId, { classId }));
    await expect(learner.locator('.monaco-editor')).toBeVisible();
    const outline = learner.getByRole('button', { name: 'Show or hide the course outline' });
    const outlineExpanded = await outline.getAttribute('aria-expanded');
    const collapse = divider(learner).getByRole('button', hide);
    const expand = divider(learner).getByRole('button', show);
    await expect(learner.getByRole('button', hide)).toHaveCount(1);
    await expect(toolbar(learner).getByRole('button', hide)).toHaveCount(0);
    await expect(collapse).toHaveAttribute('aria-expanded', 'true');
    const description = learner.locator(`[id="${await collapse.getAttribute('aria-controls')}"]`);
    await expect(description).toBeVisible();

    const block = learner.locator('[data-testid="problem-statement"] [data-lesson-body]').locator('.cove-code-example--corner');
    const copy = block.getByRole('button', { name: 'Copy', exact: true });
    await expect(copy).toBeVisible();
    const blockBox = (await block.boundingBox())!;
    const copyBox = (await copy.boundingBox())!;
    expect(copyBox.y - blockBox.y).toBeLessThan(10);
    expect(blockBox.x + blockBox.width - copyBox.x - copyBox.width).toBeLessThan(10);
    await learnerContext.grantPermissions(['clipboard-read', 'clipboard-write']);
    await copy.click();
    await expect.poll(() => learner.evaluate(() => navigator.clipboard.readText())).toBe('print(100)\nprint(15)\nprint(828)');
    await learner.mouse.move(blockBox.x + blockBox.width + 10, blockBox.y);
    await expect(copy).toHaveText('Copy');
    await block.screenshot({ path: info.outputPath('00-problem-code-copy.png'), animations: 'disabled' });

    const example = learner.getByRole('article').filter({
      has: learner.getByRole('heading', { name: 'Example 1', exact: true }),
    });
    const sampleCopies = example.getByRole('button', { name: 'Copy', exact: true });
    await expect(sampleCopies).toHaveCount(2);
    for (const [index, value, description] of [[0, '2 3', 'Input'], [1, '5', 'Expected output']] as const) {
      const button = sampleCopies.nth(index);
      await expect(button).toHaveAccessibleDescription(new RegExp(`^${description}$`, 'i'));
      await expect(button).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      const box = (await example.locator('pre').nth(index).boundingBox())!;
      const copyBounds = (await button.boundingBox())!;
      expect(copyBounds.y - box.y).toBeCloseTo(4, 0);
      expect(box.x + box.width - copyBounds.x - copyBounds.width).toBeCloseTo(4, 0);
      await button.click();
      await expect.poll(() => learner.evaluate(() => navigator.clipboard.readText())).toBe(value);
      await expect(button).toHaveText('Copied');
    }
    await expect(sampleCopies.last()).toHaveText('Copy');
    await example.screenshot({ path: info.outputPath('06-sample-input-output-copy.png'), animations: 'disabled' });

    const startWidth = (await description.boundingBox())!.width;
    const dragHandle = learner.getByTestId('problem-description-resize');
    const drag = (await dragHandle.boundingBox())!;
    await learner.mouse.move(drag.x + drag.width / 2, drag.y + 65);
    await learner.mouse.down();
    await learner.mouse.move(drag.x + drag.width / 2 - 65, drag.y + 65, { steps: 6 });
    await learner.mouse.up();
    await expect.poll(async () => (await description.boundingBox())!.width).toBeLessThan(startWidth - 20);
    const borderedWidth = (await description.boundingBox())!.width;
    const editor = learner.locator('.monaco-editor');
    const borderedEditorWidth = (await editor.boundingBox())!.width;

    await collapse.hover();
    const chevron = (await collapse.boundingBox())!;
    const x = chevron.x + chevron.width / 2;
    const y = chevron.y + chevron.height / 2;
    await learner.mouse.move(x, y);
    await learner.mouse.down();
    await learner.mouse.move(x - 48, y, { steps: 6 });
    await learner.mouse.up();
    await expect(collapse).toHaveAttribute('aria-expanded', 'true');
    await expect.poll(async () => borderedWidth - (await description.boundingBox())!.width).toBeCloseTo(48, 0);
    await expect.poll(async () => (await editor.boundingBox())!.width - borderedEditorWidth).toBeCloseTo(48, 0);
    const resizedWidth = (await description.boundingBox())!.width;
    const openEditorWidth = (await editor.boundingBox())!.width;

    await collapse.hover();
    await expect(collapse).toHaveCSS('opacity', '1');
    await screenshot(learner, '01-student-description-divider.png');
    // Sub-threshold hand movement is still a click, not a resize.
    const movedChevron = (await collapse.boundingBox())!;
    const clickX = movedChevron.x + movedChevron.width / 2;
    const clickY = movedChevron.y + movedChevron.height / 2;
    await learner.mouse.move(clickX, clickY);
    await learner.mouse.down();
    await learner.mouse.move(clickX + 2, clickY);
    await learner.mouse.up();
    await expect(description).toBeHidden();
    await expect(expand).toBeFocused();
    await expect(outline).toHaveAttribute('aria-expanded', outlineExpanded!);
    await expect.poll(async () => (await editor.boundingBox())!.width).toBeGreaterThan(openEditorWidth + 100);
    await screenshot(learner, '02-student-description-collapsed.png');
    await expand.press('Enter');
    await expect(description).toBeVisible();
    expect((await description.boundingBox())!.width).toBeCloseTo(resizedWidth, 0);

    if (outlineExpanded === 'true') await outline.click();
    await learner.setViewportSize({ width: 695, height: 900 });
    await expect(collapse).toBeHidden();
    await learner.getByRole('button', { name: 'Code', exact: true }).click();
    await expect(learner.locator('.monaco-editor')).toBeVisible();
    await expect(expand).toBeHidden();
    await learner.getByRole('button', { name: 'Problem', exact: true }).click();
    await expect(description).toBeVisible();
    await learner.setViewportSize({ width: 1440, height: 1000 });

    await page.goto(routes.academyLearnExercise(slug, room.materialId));
    await expect(divider(page).getByRole('button', hide)).toBeVisible();
    await page.getByRole('button', { name: 'Tutoring', exact: true }).click();
    await page.getByRole('dialog').getByLabel('Assigned Python class').getByRole('button', { name: /Cove Student/ }).click();
    await expect.poll(() => code(page)).toBeTruthy();
    await expect(page.getByRole('button', hide)).toHaveCount(1);
    await divider(page).getByRole('button', hide).click();
    await expect(divider(page).getByRole('button', show)).toBeVisible();
    await divider(page).getByRole('button', show).click();
    await screenshot(page, '03-staff-tutoring-divider.png');

    await page.setViewportSize({ width: 695, height: 900 });
    await page.goto(routes.academyTeachStudentLive(slug, classId, room.studentMembershipId, { materialId: room.materialId }));
    await expect(page.locator('.monaco-editor:visible')).toBeVisible();
    // At split widths the outline would cover the editor controls, so it waits to be opened.
    await expect(page.getByRole('button', { name: 'Close the course outline' })).toHaveCount(0);
    await expect(page.getByRole('button', hide)).toHaveCount(1);
    await expect(divider(page).getByRole('button', hide)).toBeVisible();
    await screenshot(page, '04-live-split-view-toggle.png');
    await divider(page).getByRole('button', hide).click();
    await expect(divider(page).getByRole('button', show)).toBeVisible();
    await expect(divider(learner).getByRole('button', hide)).toBeVisible();
    await screenshot(page, '05-live-split-view-collapsed.png');
  } finally {
    await learnerContext.close();
  }
});

test('Split View keeps tutor selection and maps pointers after collapsing the description', async ({ page, browser, request }) => {
  const learnerContext = await browser.newContext({ baseURL: studio, viewport: { width: 1440, height: 1000 } });
  const secondContext = await browser.newContext({ baseURL: studio });
  const english = { name: 'i18next', value: 'en', url: studio };
  const dark = { name: 'cove-theme', value: 'dark', url: studio };
  let observationStarts = 0;
  let observationStops = 0;
  page.on('websocket', (socket) => {
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') return;
      if (payload.includes(`"${observationEvents.start}"`)) observationStarts++;
      if (payload.includes(`"${observationEvents.stop}"`)) observationStops++;
    });
  });
  try {
    await page.context().addCookies([english]);
    await learnerContext.addCookies([english, dark]);
    const servePdf = (route: Route) => route.fulfill({
      path: resolve('e2e/fixtures/lecture-material.pdf'),
      contentType: 'application/pdf',
      headers: { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' },
    });
    const signedPdf = 'https://dlab-sso-provider.invalid/storage/v1/object/sign/**';
    await learnerContext.route(signedPdf, servePdf);
    await page.context().route(signedPdf, servePdf);
    const manager = await fixture(request, 'lab_head');
    const student = await fixture(request, 'student', manager.id);
    const secondStudent = await fixture(request, 'student', manager.id, 'Second Student');
    const learner = await learnerContext.newPage();
    await enter(page, manager);
    await enter(learner, student);
    await enter(await secondContext.newPage(), secondStudent);
    const seeded = await request.post(`${provider}/fixtures/${manager.id}/classroom`, { data: {
      studentFixtureId: student.id, teacherFixtureId: manager.id, reviewStudentFixtureId: secondStudent.id,
      includeSecondProgramming: true, includePdf: true, pdfPageCount: 2, materialLoading: true, readingContrast: true,
    } });
    expect(seeded.ok(), await seeded.text()).toBe(true);
    const room = await seeded.json();
    const slug = manager.academy.slug;
    const classId = room.classes[0].id;
    const studentPath = routes.academyLearnExercise(slug, room.materialId, { classId });
    const livePath = routes.academyTeachStudentLive(slug, classId, room.studentMembershipId);
    await learner.goto(studentPath);
    await expect.poll(() => code(learner)).toBeTruthy();
    const pdf = learner.getByTestId('pdf-reader');
    await expect(pdf.locator('.react-pdf__Page__canvas')).toBeVisible();
    await pdf.getByRole('button', { name: 'Next PDF page' }).click();
    await expect(pdf.getByRole('spinbutton', { name: 'PDF page' })).toHaveValue('2');
    const reader = await pdf.elementHandle();
    await learner.getByRole('button', { name: 'Hide problem description' }).click();
    await expect(pdf).toBeHidden();
    await learner.getByRole('button', { name: 'Show problem description' }).press('Enter');
    await expect(pdf).toBeVisible();
    await expect(pdf.getByRole('spinbutton', { name: 'PDF page' })).toHaveValue('2');
    expect(await reader?.evaluate((element) => element.isConnected)).toBe(true);
    await learner.getByRole('tab', { name: /problem|instructions/i }).click();
    await code(learner, 'print("TUTORING SPLIT VIEW")\n');

    await page.goto(routes.academyLearnExercise(slug, room.materialId));
    await page.getByRole('button', { name: 'Tutoring', exact: true }).click();
    await page.getByRole('dialog').getByLabel('Assigned Python class').getByRole('button', { name: /Cove Student/ }).click();
    await expect.poll(() => code(page)).toContain('TUTORING SPLIT VIEW');
    await page.getByRole('button', { name: 'Feedback', exact: true }).click();
    const feedback = page.getByRole('textbox', { name: 'Your note for this exercise' });
    await feedback.fill('Unsent feedback');
    page.once('dialog', (dialog) => dialog.dismiss());
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(page).toHaveURL(routes.academyLearnExercise(slug, room.materialId));
    await expect(feedback).toHaveValue('Unsent feedback');
    await page.getByRole('button', { name: 'Hide problem description' }).click();
    await code(page, 'print("TUTORING SPLIT VIEW")\n# Original draft edit\n');
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(page).toHaveURL(routes.academyTeachStudentLive(slug, classId, room.studentMembershipId, {
      materialId: room.writtenMaterialId, tutoring: true,
    }));
    await expect(page.getByTestId('observed-manual-workspace')).toBeVisible();
    await expect.poll(() => code(learner)).toContain('Original draft edit');
    await expect.poll(() => observationStarts).toBe(1);
    await moveOverCode(learner);
    await expect(page.locator(markers)).toHaveCount(0);

    await page.getByRole('button', { name: 'Previous', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${livePath}\\?materialId=${room.materialId}`));
    await expect.poll(() => code(page)).toContain('TUTORING SPLIT VIEW');
    const restore = page.getByRole('button', { name: 'Show problem description' });
    await expect(restore).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('button', { name: 'Edit code · Off' })).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId('observed-manual-workspace')).toBeVisible();
    await page.goForward();
    await expect.poll(() => code(page)).toContain('TUTORING SPLIT VIEW');

    const parallelWatch = await page.context().newPage();
    await parallelWatch.setViewportSize({ width: 695, height: 900 });
    await parallelWatch.goto(routes.academyTeachStudentLive(slug, classId, room.reviewStudentMembershipId, { materialId: room.materialId }));
    await expect(parallelWatch.getByRole('button', { name: 'Hide problem description' })).toBeVisible();
    await parallelWatch.goto(routes.academyTeachStudentLive(slug, classId, room.reviewStudentMembershipId, { materialId: randomUUID() }));
    await expect(parallelWatch.getByTestId('all-material-monitor').getByRole('alert')).toContainText('Live material is unavailable');
    await expect(parallelWatch.locator('.monaco-editor')).toHaveCount(0);
    await parallelWatch.close();

    await page.getByRole('button', { name: 'Close the course outline' }).click();
    await page.setViewportSize({ width: 695, height: 900 });
    const editor = page.locator('.monaco-editor:visible').first();
    await expect(editor).toBeVisible();
    expect((await editor.boundingBox())?.width).toBeGreaterThan(650);
    await expectCodePointerAtPrint(learner, page);
    await page.getByRole('button', { name: 'Edit code · Off' }).click();
    await expect(page.getByRole('button', { name: 'Edit code · On' })).toBeVisible();
    await expectCodePointerAtPrint(page, learner);

    await restore.press('Enter');
    await page.getByRole('tab', { name: /problem|instructions/i }).click();
    await learner.locator('[data-testid="problem-statement"] [data-lesson-body]').getByText('Imported charcoal instruction').hover();
    const statementArrow = page.locator('[data-testid="peer-pointer"][data-peer-surface="statement"]');
    await expect(statementArrow).toBeVisible();
    await page.getByRole('button', { name: 'Hide problem description' }).press('Enter');
    await expect(statementArrow).toHaveCount(0);
    await expect(page.getByTestId('peer-pointer-elsewhere')).toBeVisible();
    await restore.press('Enter');
    await expect(statementArrow).toBeVisible();

    // The learner can change layout mid-watch without resizing the teacher's
    // statement or invalidating the active live editor on either side.
    await learner.getByRole('button', { name: 'Hide problem description' }).click();
    await expect(page.getByRole('button', { name: 'Hide problem description' })).toBeVisible();
    await expectCodePointerAtPrint(page, learner);
    await expectCodePointerAtPrint(learner, page);
    await learner.getByRole('button', { name: 'Show problem description' }).click();
    expect({ observationStarts, observationStops }).toEqual({ observationStarts: 1, observationStops: 0 });
  } finally {
    await learnerContext.close();
    await secondContext.close();
  }
});

for (const [role, locale] of [['lab_head', 'en'], ['instructor', 'ko'], ['tutor', 'en']] as const) {
  test(`${role} (${locale}): presence follows the displayed material without restarting monitoring`, async ({ page, browser, request }, info) => {
    test.setTimeout(600_000);
    const ownerContext = await browser.newContext({ baseURL: studio });
    const learnerContext = await browser.newContext({ baseURL: studio, viewport: { width: 1440, height: 1000 } });
    let opened = 0, closed = 0, starts = 0, stops = 0, pointerFrames = 0;
    page.on('websocket', socket => {
      if (!socket.url().includes('/socket.io')) return;
      opened++; socket.on('close', () => { closed++; });
      socket.on('framesent', frame => {
        if (typeof frame.payload !== 'string') return;
        if (frame.payload.includes(`"${monitoringClientEvents.watchStart}"`)) starts++;
        if (frame.payload.includes(`"${monitoringClientEvents.watchStop}"`)) stops++;
      });
      socket.on('framereceived', frame => {
        if (typeof frame.payload === 'string' && frame.payload.includes(`"${monitoringServerEvents.awarenessChanged}"`) &&
          /"(?:pointer|editorPointer)":\{/.test(frame.payload)) pointerFrames++;
      });
    });
    const transport = () => ({ opened, closed, starts, stops });
    const capture = async (target: Page, name: string) => {
      const path = info.outputPath(`${locale}-${name}.png`);
      await target.screenshot({ path }); await info.attach(name, { path, contentType: 'image/png' });
    };
    try {
      await page.context().addCookies([{ name: 'i18next', value: locale, url: studio }]);
      await learnerContext.addCookies([{ name: 'i18next', value: locale, url: studio }]);
      const owner = await ownerContext.newPage(), learner = await learnerContext.newPage();
      const manager = await fixture(request, 'lab_head'); await enter(owner, manager);
      const student = await fixture(request, 'student', manager.id); await enter(learner, student);
      const staff = role === 'lab_head' ? manager : await fixture(request, role, manager.id); await enter(page, staff);
      const response = await request.post(`${provider}/fixtures/${manager.id}/classroom`, { data: { studentFixtureId: student.id, teacherFixtureId: staff.id, includeSecondProgramming: true } });
      expect(response.ok(), await response.text()).toBe(true);
      const data = await response.json() as { classes: Array<{ id: string }>; materialId: string; secondProgrammingMaterialId: string; writtenMaterialId: string; studentMembershipId: string };
      const classId = data.classes[0].id, slug = staff.academy.slug;
      await learner.goto(routes.academyLearnMaterial(slug, data.materialId, 'PROGRAMMING_EXERCISE', { classId }));
      await expect.poll(() => code(learner), { timeout: 90_000 }).toBeTruthy();
      await code(learner, '# STUDENT LIVE A\nprint(101)\n');
      await capture(learner, '01-student-current-lesson');
      await page.goto(routes.academyClassroom(slug, classId));
      await expect(page.getByTestId('classroom-live-counts')).toContainText(locale === 'ko' ? '접속 1명' : '1 online');
      await moveOverCode(page); await expect(learner.locator(markers)).toHaveCount(0);
      await capture(page, '02-private-teaching');
      await page.getByRole('button', { name: locale === 'ko' ? /^학생 전환,/ : /^Switch student,/ }).click();
      await page.getByRole('dialog').locator(`a[href="${routes.academyTeachStudentLive(slug, classId, data.studentMembershipId)}"]`).first().click();
      await expect.poll(() => code(page), { timeout: 90_000 }).toContain('STUDENT LIVE A');
      await expect(page.getByTestId('observation-connection')).toContainText(locale === 'ko' ? '실시간' : 'Live');
      await expect(page.locator(`[data-collab-anchor="exercise:${data.materialId}"]`)).toBeVisible();
      await moveOverCode(learner); await expect(page.getByTestId('peer-pointer').first()).toBeVisible();
      await capture(page, '03-same-lesson-pointer');
      const stable = transport();
      const panel = page.getByRole('complementary');
      const selectB = async () => {
        const branch = panel.getByRole('button', { name: /Another chapter/ });
        if (await branch.getAttribute('aria-expanded') === 'false') await branch.click();
        await panel.locator(`[data-collab-anchor="exercise:${data.secondProgrammingMaterialId}"]`).click();
        await expect.poll(() => code(page)).toContain('DIFFERENT CHAPTER');
      };
      const returnLive = async () => {
        await page.getByRole('button', { name: locale === 'ko' ? '실시간으로 돌아가기' : 'Return to live', exact: true }).click();
        await expect.poll(() => code(page)).toContain('STUDENT LIVE');
        await expect(page.getByTestId('programming-monitor')).toHaveAttribute('data-display-mode', 'live');
        await expect(page.getByTestId('programming-monitor')).toHaveAttribute('data-pointer-source-material', data.materialId);
      };
      await selectB();
      await expect(page.locator(markers)).toHaveCount(0);
      // Same title, different IDs: neither the title nor mouse movement can imply a match.
      const beforeMovement = pointerFrames;
      await moveOverCode(learner);
      await expect.poll(() => pointerFrames).toBeGreaterThan(beforeMovement);
      await page.setViewportSize({ width: 1400, height: 1000 });
      await expect(page.locator(markers)).toHaveCount(0);
      await expect.poll(() => code(page)).toContain('DIFFERENT CHAPTER');
      await page.locator('[data-collab-surface="header"]').first().hover();
      await expect(learner.locator(markers)).toHaveCount(0);
      await code(learner, '# STUDENT LIVE UPDATED WHILE PREVIEWING\nprint(102)\n');
      await moveOverCode(learner); await expect(page.locator(markers)).toHaveCount(0);
      expect(transport()).toEqual(stable);
      await capture(page, '04-different-chapter-no-pointer-or-banner');
      await returnLive();
      await expect.poll(() => code(page)).toContain('UPDATED WHILE PREVIEWING');
      await moveOverCode(learner); await expect(page.getByTestId('peer-pointer').first()).toBeVisible();
      expect(transport()).toEqual(stable);
      await capture(page, '05-return-live-updates-and-pointer');

      // Production regression: the student catches up to the lesson staff
      // already previewed. Observation alone must not stand in for rebinding
      // the authorized collaborative document.
      await selectB();
      const beforeHandoff = transport();
      await learner.goto(routes.academyLearnMaterial(slug, data.secondProgrammingMaterialId, 'PROGRAMMING_EXERCISE', { classId }));
      await expect.poll(() => code(learner), { timeout: 90_000 }).toContain('DIFFERENT CHAPTER');
      await code(learner, '# STUDENT CAUGHT UP TO PREVIEW B\nprint(202)\n');
      await expect.poll(() => code(page), { timeout: 15_000 }).toContain('CAUGHT UP TO PREVIEW B');
      await expect(page.getByTestId('observation-connection')).toContainText(locale === 'ko' ? '실시간' : 'Live');
      await expect(page.getByTestId('programming-monitor')).toHaveAttribute('data-display-mode', 'live');
      await moveOverCode(learner); await expect(page.getByTestId('peer-pointer').first()).toBeVisible();
      expect(transport()).toEqual({ ...beforeHandoff, starts: beforeHandoff.starts + 1 });
      await code(page, '# DIFFERENT CHAPTER\n# TEACHER LIVE AFTER PREVIEW HANDOFF\nprint(203)\n');
      await expect.poll(() => code(learner)).toContain('TEACHER LIVE AFTER PREVIEW HANDOFF');
      await moveOverCode(page); await expect(learner.getByTestId('peer-pointer').first()).toBeVisible();
      await capture(page, '05b-student-enters-previewed-lesson-live');
      // Repeat through the student's in-app outline, preserving its providers
      // and sockets as in the production reproduction.
      await panel.locator(`[data-collab-anchor="exercise:${data.materialId}"]`).click();
      await expect.poll(() => code(page)).toContain('UPDATED WHILE PREVIEWING');
      const beforeClientHandoff = transport();
      const learnerPanel = learner.getByRole('complementary');
      const firstLecture = learnerPanel.getByRole('button', { name: /Addition lesson/ });
      if (await firstLecture.getAttribute('aria-expanded') === 'false') await firstLecture.click();
      await learnerPanel.locator(`[data-collab-anchor="exercise:${data.materialId}"]`).click();
      await expect(page.getByText(locale === 'ko' ? 'Add two numbers 실시간' : 'Live on Add two numbers', { exact: true })).toBeVisible();
      await expect.poll(() => code(page)).toContain('UPDATED WHILE PREVIEWING');
      await expect(page.getByTestId('programming-monitor')).toHaveAttribute('data-display-mode', 'live');
      await expect(page.getByTestId('observation-connection')).toContainText(locale === 'ko' ? '실시간' : 'Live');
      await moveOverCode(learner); await expect(page.getByTestId('peer-pointer').first()).toBeVisible();
      expect(transport()).toEqual({ ...beforeClientHandoff, starts: beforeClientHandoff.starts + 1 });
      await capture(page, '05c-student-client-navigation-handoff-live');

      await learner.goto(routes.academyLearnMaterial(slug, data.writtenMaterialId, 'WRITTEN_RESPONSE', { classId }));
      // The server-rendered textarea can be visible before React restores
      // the draft. Wait for the mounted learner to announce this lesson.
      await expect(page.getByText(locale === 'ko' ? 'Explain your addition 실시간' : 'Live on Explain your addition', { exact: true })).toBeVisible();
      const answer = learner.locator('textarea').first();
      await answer.fill('LIVE WRITTEN RESPONSE');
      await expect(answer).toHaveValue('LIVE WRITTEN RESPONSE');
      await learner.locator('textarea').first().hover(); await expect(page.locator(markers)).toHaveCount(0);
      await expect.poll(() => code(page)).toContain('UPDATED WHILE PREVIEWING');
      await capture(page, '06-student-changes-lesson-instructor-stays');
      await page.getByRole('button', { name: locale === 'ko' ? '실시간으로 돌아가기' : 'Return to live', exact: true }).click();
      await expect(page.getByTestId('observed-manual-workspace').locator('textarea')).toHaveValue('LIVE WRITTEN RESPONSE');
      await learner.locator('textarea').first().hover();
      await expect(page.getByTestId('peer-pointer').first()).toBeVisible();
      await capture(page, '07-matching-written-response');
      await selectB(); await learner.locator('textarea').first().hover();
      await expect(page.locator(markers)).toHaveCount(0);
      await capture(page, '08-mixed-material-preview');

      if (role === 'lab_head') {
        await page.context().setOffline(true);
        await expect(page.locator(markers)).toHaveCount(0);
        await capture(page, '09-reconnecting-no-stale-pointer');
        await page.context().setOffline(false);
        await expect(page.getByTestId('observation-connection')).toContainText('Live', { timeout: 45_000 });
        await expect.poll(() => code(page)).toContain('DIFFERENT CHAPTER');
        await learner.locator('textarea').first().fill('LIVE AFTER RECONNECT');
        await expect(page.locator(markers)).toHaveCount(0);
        await capture(page, '10-reconnected-preview-still-independent');
      }
      await learner.goto(routes.academyLearnMaterial(slug, data.materialId, 'PROGRAMMING_EXERCISE', { classId }));
      await expect.poll(() => code(learner)).toContain('STUDENT LIVE');
      await code(learner, '# STUDENT LIVE FINAL\nprint(103)\n');
      // The student's editor can be ready before the observation channel has
      // announced the new material. Return must target the new lesson, rather
      // than the previous written response still shown by an older snapshot.
      await expect(page.getByText(locale === 'ko'
        ? /^(Add two numbers 실시간|학생의 현재 자료: Add two numbers)$/
        : /^(Live on Add two numbers|Student is on Add two numbers)$/)).toBeVisible();
      await returnLive(); await expect.poll(() => code(page)).toContain('STUDENT LIVE FINAL');
      await moveOverCode(learner); await expect(page.getByTestId('peer-pointer').first()).toBeVisible();
      await capture(page, '11-live-code-after-material-return');
      await page.setViewportSize({ width: 390, height: 844 });
      await capture(page, '12-compact-header-mobile');
      await info.attach('transport-checks', { body: JSON.stringify({ initial: stable, final: transport(), previewNavigationPreservedTransport: true }), contentType: 'application/json' });
    } finally { await page.context().setOffline(false); await ownerContext.close(); await learnerContext.close(); }
  });
}
