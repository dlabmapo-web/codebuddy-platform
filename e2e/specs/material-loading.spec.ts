import { replaceReadingText, withLessonChrome } from '../support/lesson-translation';
import { test, expect, type Locator, type Page, type APIRequestContext } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { routes } from '../../packages/web/src/lib/routes';
const provider='http://127.0.0.1:4320';
type Fixture={id:string;academy:{id:string;slug:string}};
async function fixture(request:APIRequestContext,role:string,parentFixtureId?:string):Promise<Fixture>{
  const result=await request.post(provider+'/fixtures',{data:{role,parentFixtureId}});
  expect(result.ok(),await result.text()).toBe(true); return result.json();
}
async function enter(page:Page,fixture:Fixture){
  await page.context().addCookies([{name:'i18next',value:'en',url:'http://127.0.0.1:3309'}]);
  const response=await page.request.get('/sso/start',{maxRedirects:0,timeout:180_000});
  const target=new URL(response.headers().location!); target.searchParams.set('fixture',fixture.id);
  await page.goto(provider+'/os/authorize?'+target.searchParams);
  await expect(page).toHaveURL(/\/(?:academy\/|admin(?:\/|$))/);
}

async function renderedContrast(locator: Locator, placeholder = false) {
  return locator.evaluate((element, usePlaceholder) => {
    const document = element.ownerDocument;
    const view = document.defaultView!;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const paint = canvas.getContext('2d', { willReadFrequently: true })!;
    const surfaces: string[] = [];
    for (let layer: Element | null = element; layer;) {
      const layerView: Window = layer.ownerDocument.defaultView!;
      surfaces.unshift(layerView.getComputedStyle(layer).backgroundColor);
      layer = layer.parentElement ?? layerView.frameElement;
    }
    paint.fillStyle = '#0e1117';
    paint.fillRect(0, 0, 1, 1);
    const fill = (color: string) => {
      paint.fillStyle = color;
      paint.fillRect(0, 0, 1, 1);
    };
    surfaces.forEach(fill);
    const luminance = () => {
      const [red, green, blue] = paint.getImageData(0, 0, 1, 1).data;
      return [red, green, blue].reduce((sum, byte, index) => {
        const channel = byte / 255;
        const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        return sum + [0.2126, 0.7152, 0.0722][index] * linear;
      }, 0);
    };
    const background = luminance();
    const foreground = view.getComputedStyle(element, usePlaceholder ? '::placeholder' : null);
    paint.globalAlpha = Number(foreground.opacity);
    fill(foreground.color);
    const text = luminance();
    return (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05);
  }, placeholder);
}

test('Dark Learn text reaches readable contrast', async ({ page, browser, request }, testInfo) => {
  const author = await fixture(request, 'lab_head');
  const learner = await fixture(request, 'student', author.id);
  const origin = 'http://127.0.0.1:3309';
  const teacher = await browser.newPage({ baseURL: origin });
  try {
    await enter(teacher, author);
  } finally {
    await teacher.close();
  }
  const setCookie = (name: string, value: string) => page.context().addCookies([{ name, value, url: origin }]);
  await setCookie('cove-theme', 'dark');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await enter(page, learner);
  await page.route('https://dlab-sso-provider.invalid/storage/v1/object/sign/**', (route) =>
    route.fulfill({
      path: resolve('e2e/fixtures/lecture-material.pdf'),
      contentType: 'application/pdf',
      headers: { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' },
    }),
  );
  const seeded = await request.post(`${provider}/fixtures/${author.id}/classroom`, {
    data: { studentFixtureId: learner.id, emptyWork: true, readingContrast: true, includeExplanation: true, includePdf: true, includeTurtle: true, materialLoading: true },
  });
  expect(seeded.ok(), await seeded.text()).toBe(true);
  const room = await seeded.json();
  const slug = author.academy.slug;
  const query = { classId: room.classes[0].id };
  const screenshot = async (name: string) => {
    await expect(page.getByText(/Loading the course outline…|코스 목차를 불러오는 중…/).first()).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath(name), animations: 'disabled' });
  };
  const readable = (locator: Locator, placeholder = false) =>
    expect.poll(() => renderedContrast(locator, placeholder)).toBeGreaterThanOrEqual(4.5);

  await page.goto(routes.academyLearnCourse(slug, room.courseId, query));
  const search = page.getByRole('searchbox');
  await search.focus();
  await readable(search, true);
  await screenshot('01-course-search.png');
  await search.fill('addition');
  await readable(search);

  await page.goto(routes.academyLearnMaterial(slug, room.materialId, 'PROGRAMMING_EXERCISE', query));
  const pdf = page.getByTestId('pdf-reader');
  await expect(pdf.getByRole('button', { name: 'Fit page', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(pdf.locator('.react-pdf__Page__canvas').first()).toBeVisible({ timeout: 60_000 });
  await screenshot('02-pdf-fit-page.png');
  await page.getByRole('tab', { name: 'Problem statement' }).click();
  const statement = page.locator('[data-testid="problem-statement"] [data-lesson-body]');
  for (const text of ['Imported charcoal instruction', 'Imported gray hint', 'Imported blue emphasis', 'White on a dark highlight']) {
    await readable(statement.getByText(text, { exact: true }));
  }
  await readable(page.locator('.monaco-editor .line-numbers:not(.active-line-number)').first());
  await readable(page.locator('.monaco-editor .line-numbers.active-line-number').first());
  const terminal = page.getByTestId('terminal');
  await readable(terminal.getByText('Run your code to see output here.'));
  await screenshot('03-coding-statement.png');
  await page.getByRole('button', { name: 'Hide problem description' }).click();
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  await screenshot('04-editor-expanded.png');
  await page.getByRole('button', { name: 'Show problem description' }).click();
  await page.getByTestId('open-hints').click();
  await page.getByTestId('reveal-hint').click();
  await readable(page.getByRole('dialog').getByText('Use the plus operator to add both inputs.', { exact: true }));
  await screenshot('16-revealed-hint.png');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Run', exact: true }).click({ timeout: 60_000 });
  await readable(terminal.getByText('5', { exact: true }).first());
  await readable(terminal.getByText(/ValueError: Check the inputs/).first());
  await screenshot('17-terminal-error.png');

  await page.goto(routes.academyLearnMaterial(slug, room.writtenMaterialId, 'WRITTEN_RESPONSE', query));
  const answer = page.getByRole('textbox').first();
  await readable(answer, true);
  await screenshot('05-written-response.png');
  await answer.focus();
  await readable(answer, true);
  await answer.fill('My program prints the sum.');
  await readable(answer);
  await screenshot('06-written-response-focused.png');
  await page.goto(routes.academyLearnMaterial(slug, room.shortMaterialId, 'WRITTEN_RESPONSE', query));
  await readable(answer, true);
  await screenshot('07-short-answer.png');

  await page.goto(routes.academyLearnMaterial(slug, room.explanationMaterialId, 'EXPLANATION', query));
  const lesson = page.frameLocator('iframe').first();
  const charcoal = lesson.getByText('Imported charcoal instruction', { exact: true });
  for (const text of [
    'Readable link', 'Inherited emphasis', 'Charcoal on a light highlight',
    'Translucent text on a translucent fill', 'Text over a gradient', 'Text in a table',
    'Practice · Add two numbers', 'Mission · Print the result',
  ]) {
    await readable(lesson.getByText(text, { exact: true }));
  }
  const link = lesson.getByRole('link', { name: 'Readable link' });
  await expect(link).toHaveCSS('color', 'rgb(146, 188, 255)');
  await expect(link).toHaveCSS('text-decoration-line', 'underline');
  await expect(lesson.getByText('Charcoal on a light highlight')).toHaveCSS('color', 'rgb(51, 51, 51)');
  await expect(lesson.getByText('Text over a gradient')).toHaveCSS('background-color', 'rgb(23, 28, 38)');
  await readable(lesson.locator('.cove-code-numbers'));
  await screenshot('08-explanation-callouts.png');

  await setCookie('cove-theme', 'light');
  await page.reload();
  await expect(charcoal).toHaveCSS('color', 'rgb(51, 51, 51)');
  await screenshot('09-explanation-light.png');
  await setCookie('cove-theme', 'dark');
  await page.reload();
  await readable(charcoal);

  await page.goto(routes.academyLearnMaterial(slug, room.quizMaterialId, 'MULTIPLE_CHOICE', query));
  await page.getByRole('radio').first().check();
  const submit = page.getByRole('button', { name: 'Submit', exact: true });
  await readable(submit);
  await screenshot('10-quiz-selected.png');
  await page.getByRole('radio').last().check();
  await submit.click();
  await readable(page.getByRole('status').filter({ hasText: 'Incorrect · 0 / 100' }).first());
  await screenshot('13-quiz-feedback.png');
  await page.getByRole('radio', { name: /\+/ }).first().check();
  await submit.click();
  await readable(page.getByTestId('short-answer-explanation').getByText('The plus operator adds two values.', { exact: true }));

  await page.goto(routes.academyLearnMaterial(slug, room.turtleMaterialId, 'TURTLE_EXERCISE', query));
  await expect(page.getByText('Draw a red square', { exact: true }).first()).toBeVisible();
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  await screenshot('11-turtle.png');

  await page.goto(routes.academyLearnMaterial(slug, room.videoMaterialId, 'VIDEO_LESSON', query), { waitUntil: 'domcontentloaded' });
  const videoControls = page.getByRole('group', { name: 'Video controls' });
  await expect(videoControls.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await readable(videoControls.getByRole('button', { name: 'Playback speed' }));
  await screenshot('14-video-controls.png');

  await setCookie('i18next', 'ko');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(routes.academyLearnMaterial(slug, room.writtenMaterialId, 'WRITTEN_RESPONSE', query));
  await expect(answer).toHaveAttribute('placeholder', /[가-힣]/);
  await readable(answer, true);
  await answer.scrollIntoViewIfNeeded();
  await screenshot('12-korean-mobile-answer.png');

  await setCookie('i18next', 'en');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(routes.academyLearnTest(slug, room.contrastTestId, query));
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Start test' }).click();
  const examAnswer = page.getByPlaceholder('Please fill in the answer.');
  await readable(examAnswer, true);
  await readable(page.frameLocator('iframe').first().getByText('Explain what the plus operator does.'));
  await screenshot('15-exam-short-answer.png');
});

test('student outline remembers open and closed lectures across material changes', async ({ page, browser, request }, info) => {
  const author = await fixture(request, 'lab_head');
  const learner = await fixture(request, 'student', author.id);
  await enter(page, author);
  const student = await browser.newPage({ baseURL: 'http://127.0.0.1:3309', viewport: { width: 1440, height: 1120 } });
  try {
    await enter(student, learner);
    const response = await request.post(provider + '/fixtures/' + author.id + '/classroom', {
      data: { studentFixtureId: learner.id, emptyWork: true, includePdf: true, includeSecondProgramming: true },
    });
    expect(response.ok(), await response.text()).toBe(true);
    const room = await response.json();
    await student.route('https://dlab-sso-provider.invalid/storage/v1/object/sign/**', route => route.fulfill({
      path: resolve('e2e/fixtures/lecture-material.pdf'), contentType: 'application/pdf', headers: { 'Access-Control-Allow-Origin': '*' },
    }));
    await student.goto(routes.academyLearnMaterial(author.academy.slug, room.pdfMaterialId, 'PDF_DOCUMENT', {
      classId: room.classes[0].id,
    }));
    const other = student.getByRole('button', { name: /Another chapter/ });
    const current = student.getByRole('button', { name: /Addition lesson/ });
    await expect(other).toHaveAttribute('aria-expanded', 'false');
    await other.click();
    await expect(other).toHaveAttribute('aria-expanded', 'true');
    await student.getByRole('button', { name: /Explain your addition/ }).click();
    await expect(student).toHaveURL(new RegExp(room.writtenMaterialId));
    await expect(other).toHaveAttribute('aria-expanded', 'true', { timeout: 5000 });
    await expect(current).toHaveAttribute('aria-expanded', 'true');
    await student.screenshot({ path: info.outputPath('open-lectures.png') });
    await other.click();
    await student.getByRole('button', { name: /Lesson reference PDF/ }).click();
    await expect(student).toHaveURL(new RegExp(room.pdfMaterialId));
    await expect(student.getByTestId('pdf-reader').locator('canvas').first()).toBeVisible();
    await expect(other).toHaveAttribute('aria-expanded', 'false');
    await expect(current).toHaveAttribute('aria-expanded', 'true');
    await student.screenshot({ path: info.outputPath('collapsed-lecture.png') });
  } finally {
    await student.close();
  }
});

test('PDF keyboard navigation in Teaching and Learn', async ({ page: teacher, browser, request }, info) => {
  const academy = await request.post(provider + '/fixtures', { data: { role: 'lab_head', enableVietnamese: true } });
  expect(academy.ok(), await academy.text()).toBe(true);
  const manager: Fixture = await academy.json();
  const learner = await fixture(request, 'student', manager.id);
  const tutor = await fixture(request, 'tutor', manager.id);
  const owner = await browser.newPage({ baseURL: 'http://127.0.0.1:3309' });
  try {
    await enter(owner, manager);
  } finally {
    await owner.close();
  }
  const student = await browser.newPage({ baseURL: 'http://127.0.0.1:3309', viewport: { width: 1440, height: 960 } });
  const reader = (target: Page) => target.getByTestId('pdf-reader');
  const slides = (target: Page) => reader(target).getByRole('region');
  const pageField = (target: Page) => reader(target).getByRole('spinbutton', { name: /PDF page|PDF 페이지/ });
  const slide = async (target: Page, n: number) => {
    const sheet = reader(target).locator(`[data-collab-anchor="pdf-page:${n}"]`);
    await expect(sheet.locator('canvas')).toBeVisible({ timeout: 60_000 });
    await expect(sheet.locator('.react-pdf__Page__textContent')).toContainText(`0${n} / 03`);
    await expect(pageField(target)).toHaveValue(String(n));
    await expect(reader(target).getByRole('button', { name: /Previous PDF page|이전 PDF 페이지/ })).toBeEnabled({ enabled: n > 1 });
    await expect(reader(target).getByRole('button', { name: /Next PDF page|다음 PDF 페이지/ })).toBeEnabled({ enabled: n < 3 });
  };
  const capture = (target: Page, name: string) =>
    target.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' });
  const documentReads: string[] = [];
  try {
    for (const target of [teacher, student]) {
      // Use a real three-slide PowerPoint export. Only the signed storage object is stubbed.
      await target.context().route('https://dlab-sso-provider.invalid/storage/v1/object/sign/**', route =>
        route.fulfill({ path: resolve('e2e/fixtures/addition-slides.pdf'), contentType: 'application/pdf',
          headers: { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' } }));
      target.on('request', req => {
        if (req.method() === 'GET' && new URL(req.url()).pathname === '/api/documents') documentReads.push(req.url());
      });
    }
    await enter(teacher, tutor);
    await enter(student, learner);
    const seeded = await request.post(`${provider}/fixtures/${manager.id}/classroom`, {
      data: { studentFixtureId: learner.id, teacherFixtureId: tutor.id, emptyWork: true,
        includePdf: true, pdfPageCount: 3, materialLoading: true },
    });
    expect(seeded.ok(), await seeded.text()).toBe(true);
    const room = await seeded.json();
    const slug = manager.academy.slug, classId = room.classes[0].id;
    await teacher.context().addCookies([{ name: 'i18next', value: 'ko', url: 'http://127.0.0.1:3309' }]);
    await teacher.setViewportSize({ width: 1440, height: 960 });
    await teacher.goto(routes.academyClassroomMaterial(slug, classId, room.pdfMaterialId));
    await slide(teacher, 1);
    await student.goto(routes.academyLearnMaterial(slug, room.pdfMaterialId, 'PDF_DOCUMENT', { classId }));
    await slide(student, 1);
    const teacherUrl = teacher.url(), studentUrl = student.url();
    const initialReads = documentReads.length;
    const surface = slides(teacher);
    await expect(surface).toHaveAccessibleName('PDF 페이지');
    await expect(reader(teacher).getByRole('button', { name: '다음 PDF 페이지' })).toHaveAttribute('title', '다음 PDF 페이지 (→)');
    // Keyboard-only entry, then no refocusing between turns.
    await expect(surface).not.toBeFocused();
    for (let i = 0; i < 35 && !await surface.evaluate(el => el === document.activeElement); i++) {
      await teacher.keyboard.press('Tab');
    }
    await expect(surface).toBeFocused();
    await capture(teacher, 'teacher-1');
    const turn = async (key: string, n: number) => {
      await teacher.keyboard.press(key);
      await slide(teacher, n);
      await expect(surface).toBeFocused();
      expect(teacher.url()).toBe(teacherUrl);
    };
    await turn('ArrowRight', 2);
    await capture(teacher, 'teacher-2');
    await turn('ArrowRight', 3);
    await turn('ArrowRight', 3);
    await turn('ArrowLeft', 2);
    await turn('Home', 1);
    await turn('PageUp', 1);
    await turn('End', 3);
    await turn('PageUp', 2);
    await turn('PageDown', 3);
    await slide(student, 1);
    const fullscreen = reader(teacher).getByRole('button', { name: '전체 화면 전환' });
    await fullscreen.click();
    await expect(surface).toBeFocused();
    const mode = () => reader(teacher).evaluate(el => document.fullscreenElement === el
      ? 'native' : getComputedStyle(el).position === 'fixed' ? 'fallback' : 'normal');
    await expect.poll(mode).not.toBe('normal');
    console.info('SLIDE_FULLSCREEN', info.project.name, await mode());
    await turn('ArrowLeft', 2);
    await turn('ArrowRight', 3);
    await capture(teacher, 'fullscreen-3');
    await fullscreen.click();
    await expect.poll(mode).toBe('normal');
    await reader(teacher).evaluate(el => {
      el.requestFullscreen = () => Promise.reject(new Error('Fullscreen denied'));
    });
    await fullscreen.click();
    await expect.poll(mode).toBe('fallback');
    await turn('Home', 1);
    await fullscreen.click();
    await expect.poll(mode).toBe('normal');

    await reader(student).getByRole('button', { name: 'Fit width' }).click();
    await slides(student).locator('.react-pdf__Page').click({ position: { x: 34, y: 28 } });
    await expect(slides(student)).toBeFocused();
    await student.keyboard.press('PageDown');
    await slide(student, 2);
    await expect(reader(student).getByRole('button', { name: 'Fit width' })).toHaveAttribute('aria-pressed', 'true');
    const zoom = reader(student).getByRole('spinbutton', { name: /zoom/i });
    await zoom.fill('150');
    await zoom.press('Home');
    await pageField(student).press('ArrowRight');
    await slide(student, 2);
    await slides(student).press('End');
    await slide(student, 3);
    await expect(zoom).toHaveValue('150');
    await reader(student).getByRole('button', { name: 'Fit page' }).click();
    await student.getByRole('button', { name: 'Close the course outline' }).click();
    await student.setViewportSize({ width: 390, height: 844 });
    await slides(student).press('ArrowLeft');
    await slide(student, 2);
    await expect(reader(student).locator('canvas')).toBeInViewport({ ratio: 0.99 });
    await expect(pageField(student)).toBeInViewport();
    await capture(student, 'student-narrow');
    await slide(teacher, 1);
    expect(student.url()).toBe(studentUrl);
    expect(documentReads).toHaveLength(initialReads);

    await student.setViewportSize({ width: 1440, height: 960 });
    await student.goto(routes.academyLearnMaterial(slug, room.materialId, 'PROGRAMMING_EXERCISE', { classId }));
    await slide(student, 1);
    const closeOutline = student.getByRole('button', { name: 'Close the course outline' });
    if (await closeOutline.isVisible()) await closeOutline.click();
    await slides(student).press('ArrowRight');
    await slide(student, 2);
    const pane = student.getByTestId('exercise-reference-pane');
    const tabs = pane.getByRole('tab');
    await tabs.first().press('ArrowRight');
    await expect(tabs.last()).toHaveAttribute('aria-selected', 'true');
    await expect(reader(student)).toBeHidden();
    const editor = student.locator('.monaco-editor').first();
    await editor.locator('.view-line').filter({ hasText: 'print(' }).click();
    await student.keyboard.press('End');
    await student.keyboard.type('  # Add the numberx');
    await student.keyboard.press('ArrowLeft');
    await student.keyboard.press('Delete');
    await student.keyboard.type('s');
    await tabs.last().press('Home');
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
    await slide(student, 2);
    await expect(editor.locator('.view-lines')).toContainText('print(a + b)  # Add the numbers');
    await student.getByRole('button', { name: 'Run', exact: true }).click({ timeout: 60_000 });
    const input = student.getByRole('textbox', { name: /program input/i });
    await input.fill('2 4');
    await input.press('ArrowLeft');
    await input.press('Delete');
    await input.press('3');
    await expect(input).toHaveValue('2 3');
    await input.press('Enter');
    await expect(student.getByTestId('terminal').getByText('5', { exact: true })).toBeVisible();
    await slide(student, 2);
    const toolbar = reader(student).getByRole('button', { name: 'Toggle fullscreen' });
    await expect(toolbar).toBeInViewport({ ratio: 1 });
    await expect.poll(() => toolbar.evaluate(button => {
      const rect = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    })).toBe(true);
    await capture(student, 'student-reference');

    // The new shortcut hints keep the original translated accessible names.
    await student.context().addCookies([{
      name: `cove_academy_locale_${manager.academy.id}`, value: 'vi', url: 'http://127.0.0.1:3309',
    }]);
    await student.goto(studentUrl);
    await expect(slides(student)).toHaveAccessibleName('PDF trang');
    const next = reader(student).getByRole('button', { name: 'PDF trang tiếp theo', exact: true });
    await expect(next).toHaveAttribute('title', 'PDF trang tiếp theo (→)');
    await next.press('ArrowRight');
    await expect(reader(student).getByRole('spinbutton', { name: 'PDF trang' })).toHaveValue('2');
    await student.setViewportSize({ width: 390, height: 844 });
    await next.press('End');
    await expect(slides(student)).toBeFocused();
    await expect(reader(student).getByRole('spinbutton', { name: 'PDF trang' })).toHaveValue('3');
  } finally {
    await student.close();
  }
});

test('PDF lessons open in Fit page', async ({ page, browser, request }) => {
  const author = await fixture(request, 'lab_head');
  const learner = await fixture(request, 'student', author.id);
  await enter(page, author);
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3309',
    viewport: { width: 1440, height: 700 },
  });
  try {
    await context.route('https://dlab-sso-provider.invalid/storage/v1/object/sign/**', (route) =>
      route.fulfill({
        path: resolve('e2e/fixtures/lecture-material.pdf'),
        contentType: 'application/pdf',
        headers: { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' },
      }),
    );
    const student = await context.newPage();
    await enter(student, learner);
    const seeded = await request.post(`${provider}/fixtures/${author.id}/classroom`, {
      data: { studentFixtureId: learner.id, emptyWork: true, includePdf: true },
    });
    expect(seeded.ok(), await seeded.text()).toBe(true);
    const room = await seeded.json();
    await student.goto(routes.academyLearnMaterial(author.academy.slug, room.pdfMaterialId, 'PDF_DOCUMENT', {
      classId: room.classes[0].id,
    }));

    const reader = student.getByTestId('pdf-reader');
    const fitPage = reader.getByRole('button', { name: 'Fit page', exact: true });
    const canvas = reader.locator('.react-pdf__Page__canvas');
    const expectPageFits = async () => {
      await expect(canvas).toBeVisible({ timeout: 60_000 });
      await expect.poll(() => canvas.evaluate((element) => {
        const page = element.getBoundingClientRect();
        // The canvas can be replaced between polling and measuring after a resize.
        const viewport = element.closest('[role="region"]')?.getBoundingClientRect();
        if (!element.isConnected || !viewport || !page.width || !page.height) return false;
        return page.left >= viewport.left && page.right <= viewport.right &&
          page.top >= viewport.top && page.bottom <= viewport.bottom;
      })).toBe(true);
    };

    await expect(fitPage).toHaveAttribute('aria-pressed', 'true');
    await expect(student.getByRole('complementary', { name: 'Course', exact: true })).toBeVisible();
    await expectPageFits();
    await student.getByRole('button', { name: 'Close the course outline' }).click();

    await student.setViewportSize({ width: 390, height: 844 });
    await expectPageFits();
    await reader.getByRole('button', { name: 'Fit width', exact: true }).click();
    await expect(fitPage).toHaveAttribute('aria-pressed', 'false');
    await student.reload();
    await expect(fitPage).toHaveAttribute('aria-pressed', 'true');
    await expectPageFits();
  } finally {
    await context.close();
  }
});

test('PDF programming, mixed materials and recovery on localhost',async({page,browser,request},testInfo)=>{
  const shots=resolve('docs/research/assets/2026-11-17-material-loading-localhost',testInfo.project.name);
  await mkdir(shots,{recursive:true});
  console.info('MATERIAL_BROWSER',testInfo.project.name,'signing in');
  const author=await fixture(request,'lab_head'),learner=await fixture(request,'student',author.id),tutor=await fixture(request,'tutor',author.id);
  await enter(page,author);
  const context=await browser.newContext({baseURL:'http://127.0.0.1:3309',viewport:{width:1440,height:1000}});
  await context.route('https://dlab-sso-provider.invalid/storage/v1/object/sign/**',route=>route.fulfill({path:resolve('e2e/fixtures/lecture-material.pdf'),contentType:'application/pdf',headers:{'Access-Control-Allow-Origin':'*','Cross-Origin-Resource-Policy':'cross-origin'}}));
  const student=await context.newPage(); await enter(student,learner);
  const teacherContext=await browser.newContext({baseURL:'http://127.0.0.1:3309'}),teacher=await teacherContext.newPage(); await enter(teacher,tutor);
  const seeded=await request.post(`${provider}/fixtures/${author.id}/classroom`,{data:{studentFixtureId:learner.id,teacherFixtureId:tutor.id,emptyWork:true,includePdf:true,includeTurtle:true,includeExplanation:true,includeSecondProgramming:true,materialLoading:true}});
  expect(seeded.ok(),await seeded.text()).toBe(true);
  const room=await seeded.json(),slug=author.academy.slug,classId=room.classes[0].id;
  const material=(id:string,type:string)=>routes.academyLearnMaterial(slug,id,type as 'PROGRAMMING_EXERCISE',{classId});
  await student.goto(material(room.materialId,'PROGRAMMING_EXERCISE'));
  await expect(student.getByRole('heading',{name:'Add two numbers',exact:true})).toBeVisible();
  await expect(student.getByText('Lesson reference PDF',{exact:true}).first()).toBeVisible();
  await expect(student.locator('.react-pdf__Page__canvas').first()).toBeVisible({timeout:60_000});
  await student.screenshot({path:resolve(shots,'01-linked-pdf-programming.png'),animations:'disabled'});
  for(const [id,type,title] of [
    [room.secondProgrammingMaterialId,'PROGRAMMING_EXERCISE','Add two numbers'],
    [room.writtenMaterialId,'WRITTEN_RESPONSE','Explain your addition'],
    [room.shortMaterialId,'WRITTEN_RESPONSE','Name the language'],
    [room.quizMaterialId,'MULTIPLE_CHOICE','Choose the operator'],
    [room.pdfMaterialId,'PDF_DOCUMENT','Lesson reference PDF'],
    [room.videoMaterialId,'VIDEO_LESSON','Lesson video'],
    [room.explanationMaterialId,'EXPLANATION','How addition works'],
    [room.turtleMaterialId,'TURTLE_EXERCISE','Draw a red square'],
  ]){
    console.info('MATERIAL_BROWSER',testInfo.project.name,type);
    await student.goto(material(id,type));
    await expect(student.getByRole('heading',{name:title,exact:true}).first()).toBeVisible();
    await expect(student.getByText('This academy is not available')).toHaveCount(0);
    await expect(student.getByRole('alert').filter({hasText:/could not be loaded|불러오지 못/})).toHaveCount(0);
    if(type==='WRITTEN_RESPONSE') await expect(student.getByRole('textbox').first()).toBeVisible();
    if(type==='PDF_DOCUMENT') await expect(student.locator('.react-pdf__Page__canvas').first()).toBeVisible({timeout:60_000});
    if(type==='VIDEO_LESSON'){
      // The streamed copy leaves once the page takes over; one player must remain.
      await expect(student.locator('video')).toHaveCount(1);
      await expect(student.locator('video')).toBeVisible();
    }
    if(type==='TURTLE_EXERCISE') await expect(student.locator('.monaco-editor').first()).toBeVisible();
    await student.screenshot({path:resolve(shots,`material-${type}-${id===room.shortMaterialId?'short':type==='PROGRAMMING_EXERCISE'?'plain':'lesson'}.png`),animations:'disabled'});
    if(type==='MULTIPLE_CHOICE') await student.screenshot({path:resolve(shots,'02-quiz.png'),animations:'disabled'});
  }
  await student.goto(material(room.pdfMaterialId,'PDF_DOCUMENT'));
  await student.locator('footer:visible').getByText(/^(Next|다음)$/).click();
  await expect(student.getByRole('heading',{name:'Name the language',exact:true})).toBeVisible();
  await student.locator('footer:visible').getByText(/^(Next|다음)$/).click();
  await expect(student.getByRole('heading',{name:'Choose the operator',exact:true})).toBeVisible();
  await student.getByRole('complementary').getByRole('button',{name:/Lesson reference PDF/}).click();
  await expect(student.getByRole('heading',{name:'Lesson reference PDF',exact:true})).toBeVisible();
  // Real staff read for the same exercise, without changing the user's role.
  for(const viewer of [page,teacher]){
    await viewer.context().route('https://dlab-sso-provider.invalid/storage/v1/object/sign/**',route=>route.fulfill({path:resolve('e2e/fixtures/lecture-material.pdf'),contentType:'application/pdf',headers:{'Access-Control-Allow-Origin':'*','Cross-Origin-Resource-Policy':'cross-origin'}}));
    await viewer.goto(routes.academyLearnMaterial(slug,room.materialId,'PROGRAMMING_EXERCISE'));
    await expect(viewer.getByRole('button',{name:/View solution|정답 보기/}).first()).toBeVisible();
    await expect(viewer.getByText('Lesson reference PDF',{exact:true}).first()).toBeVisible();
    await expect(viewer.locator('.react-pdf__Page__canvas').first()).toBeVisible();
    if(viewer===page) await page.close();
  }
  await student.goto(material(room.materialId,'PROGRAMMING_EXERCISE'));
  await teacher.goto(routes.academyTeachStudentLive(slug,classId,room.studentMembershipId)+'?materialId='+room.materialId);
  await expect(teacher.getByText('Lesson reference PDF',{exact:true}).first()).toBeVisible();
  await expect(teacher.locator('.react-pdf__Page__canvas').first()).toBeVisible({timeout:60_000});
  await teacher.screenshot({path:resolve(shots,'staff-monitoring.png'),animations:'disabled'});
  await teacherContext.close();
  console.info('MATERIAL_BROWSER',testInfo.project.name,'server recovery');
  // An upstream failure during the server render must reach the retry boundary.
  await request.post(provider+'/testing/failure',{data:{enabled:true,operation:'/getExerciseBootstrap',materialId:room.materialId}});
  await student.goto(material(room.materialId,'PROGRAMMING_EXERCISE'));
  await expect(student.getByRole('heading',{name:/could not be loaded|불러오지 못/})).toBeVisible();
  await student.screenshot({path:resolve(shots,'03-server-error-retry.png'),animations:'disabled'});
  await request.post(provider+'/testing/failure',{data:{enabled:false}});
  await student.getByRole('button',{name:/Try again|다시 시도/}).click();
  await expect(student.getByRole('heading',{name:'Add two numbers',exact:true})).toBeVisible();
  await expect(student.getByText('Lesson reference PDF',{exact:true}).first()).toBeVisible();
  // Unknown REST 404 is a transport fault. A named PDF denial is unavailable.
  for(const [status,body,recoverable] of [[502,{code:'INTERNAL_SERVER_ERROR'},true],[404,{},true],[404,{code:'PDF_NOT_AVAILABLE'},false]] as const){
    await context.route('**/api/documents?**',route=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)}));
    await request.post(provider+'/testing/failure',{data:{enabled:true,operation:'/documents',materialId:room.pdfMaterialId}});
    await student.goto(material(room.pdfMaterialId,'PDF_DOCUMENT'));
    await expect(student.getByRole('heading',{name:recoverable?/could not be loaded|불러오지 못/:/activity is not available|이용할 수 없/})).toBeVisible();
    await expect(student.getByRole('button',{name:/Try again|다시 시도/})).toHaveCount(recoverable?1:0);
    await context.unroute('**/api/documents?**');
    await request.post(provider+'/testing/failure',{data:{enabled:false}});
    if(recoverable){await student.getByRole('button',{name:/Try again|다시 시도/}).click();await expect(student.locator('.react-pdf__Page__canvas').first()).toBeVisible({timeout:60_000});}
    else await student.screenshot({path:resolve(shots,'04-activity-unavailable.png'),animations:'disabled'});
  }
  for(const [id,type,endpoint,title] of [
    [room.shortMaterialId,'WRITTEN_RESPONSE','manual','Name the language'],
    [room.quizMaterialId,'MULTIPLE_CHOICE','manual','Choose the operator'],
    [room.videoMaterialId,'VIDEO_LESSON','videos','Lesson video'],
    [room.explanationMaterialId,'EXPLANATION','explanations','How addition works'],
  ]){
    console.info('MATERIAL_BROWSER',testInfo.project.name,'recovery',type);
    await request.post(provider+'/testing/failure',{data:{enabled:true,operation:'/'+endpoint,materialId:id}});
    await context.route(`**/api/${endpoint}?**`,route=>route.fulfill({status:502,contentType:'text/html',body:'Local failed gateway'}));
    await student.goto(material(id,type));
    await expect(student.getByRole('heading',{name:/could not be loaded|불러오지 못/})).toBeVisible();
    await request.post(provider+'/testing/failure',{data:{enabled:false}});
    await context.unroute(`**/api/${endpoint}?**`);
    await student.getByRole('button',{name:/Try again|다시 시도/}).click();
    await expect(student.getByRole('heading',{name:title,exact:true}).first()).toBeVisible();
  }
  await student.goto(routes.academyLearnMaterial(slug,room.materialId,'PROGRAMMING_EXERCISE',{classId:'00000000-0000-4000-8000-000000000001'}));
  await expect(student.getByRole('heading',{name:/activity is not available|이용할 수 없/})).toBeVisible();
  await expect(student.getByText('This academy is not available')).toHaveCount(0);
  await context.addCookies([{name:'i18next',value:'ko',url:'http://127.0.0.1:3309'}]);
  // The server reads the PDF first, so both reads must fail to reach recovery.
  await context.route('**/api/documents?**',route=>route.fulfill({status:502,contentType:'application/json',body:'{}'}));
  await request.post(provider+'/testing/failure',{data:{enabled:true,operation:'/documents',materialId:room.pdfMaterialId}});
  await student.goto(material(room.pdfMaterialId,'PDF_DOCUMENT'));
  await expect(student.getByRole('heading',{name:'학습 자료를 불러오지 못했습니다'})).toBeVisible();
  await student.evaluate(()=>document.documentElement.classList.add('dark'));
  await student.screenshot({path:resolve(shots,'05-korean-dark-recovery.png'),animations:'disabled'});
  await request.post(provider+'/testing/failure',{data:{enabled:false}});
  await context.unroute('**/api/documents?**');
  await context.close();
});

async function translationRoom(request: APIRequestContext, staff: Page, student: Page) {
  const author = await fixture(request, 'lab_head');
  const learner = await fixture(request, 'student', author.id);
  await enter(staff, author);
  await enter(student, learner);
  const response = await request.post(provider + '/fixtures/' + author.id + '/classroom', {
    data: { studentFixtureId: learner.id, emptyWork: true, lessonTranslation: true,
      includeExplanation: true, includeProblemCodeExample: true, includeSecondProgramming: true },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const room = await response.json();
  const material = (id: string, type: string) => routes.academyLearnMaterial(author.academy.slug, id, type, { classId: room.classes[0].id });
  return {
    problem: material(room.materialId, 'PROGRAMMING_EXERCISE'),
    lesson: material(room.explanationMaterialId, 'EXPLANATION'),
    quiz: material(room.quizMaterialId, 'MULTIPLE_CHOICE'),
    short: material(room.shortMaterialId, 'WRITTEN_RESPONSE'),
    course: routes.academyLearnCourse(author.academy.slug, room.courseId, { classId: room.classes[0].id }),
  };
}

test('Chrome translation fallback in the English student interface', async ({ page: staff, request, browserName }, info) => {
  test.skip(browserName !== 'chromium' || process.env.COVE_NATIVE_TRANSLATE !== '1', 'Opt in to installed Chrome');
  await withLessonChrome(null, async page => {
    const urls = await translationRoom(request, staff, page);
    await page.goto(urls.problem);
    const output = process.env.COVE_TRANSLATION_SHOTS ?? info.outputDir;
    await mkdir(output, { recursive: true });
    const statement = page.getByTestId('problem-statement');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(statement.locator('pre').first()).toContainText('print("안녕")');
    await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('안녕');
    await page.getByTestId('translate-problem').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('인사말을 출력하는');
    await expect(dialog).toContainText('print');
    await expect(dialog).not.toContainText('안녕');
    await expect(dialog).toContainText('입력은 없습니다.');
    await page.screenshot({ path: resolve(output, 'translation-options.png') });
    const trigger = dialog.getByRole('button', { name: 'Translate to English' });
    if (await trigger.isVisible()) {
      await trigger.click();
      await expect(dialog.getByRole('status')).toHaveText(/^(Translation|On-device translation is unavailable.*)$/, { timeout: 120_000 });
    }
    const result = dialog.locator('[lang="en"]');
    if (process.env.COVE_REQUIRE_DEVICE_TRANSLATION === '1') await expect(result).toBeVisible();
    if (await result.isVisible()) {
      await expect(result).toContainText(/[a-z]{3}/i);
      await expect(result).toContainText('print');
      expect(await result.innerText()).toContain('\n\n');
      await expect(result).not.toContainText(/[가-힣]/);
      console.info('On-device translation', await result.innerText());
      await page.screenshot({ path: resolve(output, 'on-device-translation.png') });
      await dialog.getByRole('button', { name: 'Show original' }).click();
    } else {
      await expect(dialog.getByRole('status')).toContainText('unavailable');
      console.info('On-device translation unavailable in this profile. Verifying copy.');
      await page.screenshot({ path: resolve(output, 'translation-copy.png') });
    }
    // Keep the system clipboard untouched, even in the installed browser.
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { value: {
        writeText: async (text: string) => { document.body.dataset.copiedInstructions = text; },
      } });
    });
    await dialog.getByRole('button', { name: 'Copy instructions' }).click();
    await expect(dialog.getByText('Copied')).toBeVisible();
    const copied = await page.locator('body').getAttribute('data-copied-instructions');
    expect(copied).toContain('인사말을 출력하는');
    expect(copied).toContain('print');
    expect(copied).not.toContain('안녕');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(statement.locator('pre').first()).toContainText('print("안녕")');
    await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('안녕');
  });
});

for (const target of ['en', 'vi', null] as const) {
  test(`Chrome translation in installed Chrome · ${target ?? 'disabled'}`, async ({ page: staff, request, browserName }, info) => {
    test.skip(browserName !== 'chromium' || process.env.COVE_NATIVE_TRANSLATE !== '1', 'Opt in to installed Chrome and network translation');
    await withLessonChrome(target, async page => {
      const urls = await translationRoom(request, staff, page);
      const errors: string[] = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.context().addCookies([{ name: 'i18next', value: 'ko', url: 'http://127.0.0.1:3309' }]);
      const directory = process.env.COVE_TRANSLATION_SHOTS ?? info.outputDir;
      await mkdir(directory, { recursive: true });
      const shot = (name: string) => page.screenshot({ path: resolve(directory, (target ?? 'ko') + '-' + name + '.png'), animations: 'disabled' });
      const open = async (url: string, name: string) => {
        await page.goto(url);
        await expect(page.locator('meta[name="google"]')).toHaveCount(0);
        if (!target) return;
        // Chrome sometimes misses language detection during a cold local
        // navigation. Retry only an untranslated document before any input.
        // Never reload to bypass a failure in a translated page or frame.
        const translated = page.locator('html.translated-ltr');
        if (!await translated.waitFor({state:'attached', timeout:12_000}).then(() => true, () => false)) {
          console.log(name, 'Chrome did not start automatically. Reloading once before editing.');
          await page.reload();
          await expect(translated).toHaveCount(1, {timeout:20_000});
        }
      };
      const prose = async (locator: Locator) => {
        await expect(locator).toBeVisible();
        const inLanguage = target === 'en' ? /[a-zA-Z]{3,}/ : target === 'vi' ? /[à-ÿăđơưạ-ỹ]/i : /[가-힣]/;
        await expect(locator).toHaveText(inLanguage, { timeout: 35_000 });
        if (target) await expect(locator).not.toHaveText(/[가-힣]/);
      };
      try {
        await open(urls.problem, 'Problem');
        const body = page.getByTestId('problem-statement').locator('[data-lesson-body]');
        await expect(page.locator('meta[name="google"]')).toHaveCount(0);
        await expect(page.locator('.monaco-editor').first()).toBeVisible();
        await prose(body.locator('p').first());
        await prose(page.locator('[data-testid="problem-statement"] dd').first());
        await expect(body.locator('pre')).toHaveText('print("안녕")');
        await expect(page.getByTestId('problem-statement').locator('article pre').last()).toHaveText('안녕');
        await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('안녕');
        await expect(page.getByRole('button', { name: '실행', exact: true })).toBeVisible();
        console.log('Problem', await body.locator('p').first().innerText());
        await shot('problem');
        await expect(page.getByTestId('translation-text')).toHaveCount(0);
        await page.getByTestId('open-hints').click();
        await page.getByTestId('reveal-hint').click();
        await prose(page.getByRole('dialog').locator('p[translate="yes"]'));
        await shot('hint');
        await page.keyboard.press('Escape');
        await open(urls.lesson, 'Lesson');
        const panes = page.locator('[data-lesson-body][translate="yes"]');
        await expect(panes).toHaveCount(2);
        const left = panes.first(), right = panes.last();
        await expect(page.getByTestId('translation-text')).toHaveCount(0);
        await prose(left.locator('p').first());
        await prose(left.locator('[data-callout]'));
        await prose(left.locator('p').last());
        await prose(right.locator('p').first());
        await prose(right.locator('h2'));
        console.log('Direct panes', await left.locator('p').first().innerText(), await right.locator('p').innerText());
        await expect(right.locator('pre')).toHaveText('<div class="greeting">안녕</div>');
        await expect.poll(() => left.locator('img').evaluate(el => (el as HTMLImageElement).naturalWidth)).toBe(320);
        await shot('lesson');
        await open(urls.quiz, 'Quiz');
        await prose(page.locator('aside .choice-rich p').last());
        await prose(page.locator('fieldset h2 [translate="yes"]'));
        await prose(page.locator('label .choice-rich p').first());
        await expect(page.locator('aside .choice-rich pre')).toHaveText('print("안녕")');
        await page.getByRole('radio').first().check();
        await shot('quiz');
        await open(urls.short, 'Written response');
        await prose(page.locator('h2 span[translate="yes"]'));
        await prose(page.locator('aside [data-lesson-body] p').first());
        await expect(page.getByTestId('translation-text')).toHaveCount(0);
        await page.locator('textarea').first().fill('Python');
        await expect(page.locator('textarea').first()).toHaveValue('Python');
        await shot('short');
        expect(errors).toEqual([]);
      } catch (error) {
        await shot('diagnostic');
        console.log('Document', await page.locator('html').getAttribute('class'), await page.locator('body').innerText().then(t => t.slice(0, 400)), errors);
        throw error;
      }
    });
  });
}

test('Chrome translation DOM changes preserve the student workspace and answers', async ({ browser, browserName, page, request }) => {
  const staff = await browser.newPage({ baseURL: 'http://127.0.0.1:3309' });
  const errors: string[] = [];
  let navigating = false;
  const navigate = async (url?: string) => {
    navigating = true;
    try {
      if (url) await page.goto(url);
      else await page.reload();
    } finally {
      navigating = false;
    }
  };
  page.on('pageerror', error => {
    // WebKit reports the outgoing page's cancelled requests, such as its
    // notifications and early downloads, as access checks during navigation.
    if (browserName === 'webkit' && navigating && error.message.endsWith('due to access control checks.')) return;
    errors.push(error.message);
  });
  try {
    const urls = await translationRoom(request, staff, page);
    const meta = page.locator('head meta[name="google"][content="notranslate"]');
    await navigate(urls.course);
    await expect(meta).toHaveCount(1);
    await navigate(urls.problem);
    await expect(meta).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('translate', 'no');
    const statement = page.getByTestId('problem-statement');
    const reader = statement.locator('[data-lesson-body]');
    await expect(statement.locator('iframe,details')).toHaveCount(0);
    await expect(reader).toHaveAttribute('translate', 'yes');
    await expect(reader.locator('code').first()).toHaveAttribute('translate', 'no');
    await expect(reader.locator('pre')).toHaveAttribute('translate', 'no');
    const editor = page.locator('.monaco-editor').first();
    await editor.locator('.view-line').filter({hasText:'print('}).click();
    await page.keyboard.press('End');
    await page.keyboard.insertText('  # draft');
    await expect(editor.locator('.view-lines')).toContainText('print("안녕")  # draft');
    expect(await replaceReadingText(page)).toBeGreaterThanOrEqual(5);
    await page.keyboard.insertText(' preserved');
    await expect(reader.locator('p').first()).toContainText('Longer replacement');
    await expect(reader.locator('pre')).toHaveText('print("안녕")');
    await expect(statement.locator('article pre').last()).toHaveText('안녕');
    await expect(editor.locator('.view-lines')).toContainText('print("안녕")  # draft preserved');
    await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();
    expect(await reader.evaluate(node => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);
    await page.evaluate(() => {
      // Monaco also prepares a ClipboardItem on pointer events in WebKit.
      // Isolate both paths from the system clipboard during the copy checks.
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        write: async (items: ClipboardItem[]) => {
          await Promise.all(items.map(item => item.getType('text/plain'))).catch(() => {});
        },
        writeText: async (text: string) => { document.body.dataset.copied = text; },
      } });
    });
    await expect(reader.getByRole('button')).toHaveCount(1);
    // The teaching frame trims the last block's margin. An extra line of
    // space here would move all shared pointers below the code example.
    await expect(reader.locator('.cove-code-example').last()).toHaveCSS('margin-bottom', '0px');
    await reader.getByRole('button').click();
    await expect(page.locator('body')).toHaveAttribute('data-copied', 'print("안녕")');
    await statement.locator('article button').last().click();
    await expect(page.locator('body')).toHaveAttribute('data-copied', '안녕');
    await page.evaluate(() => Reflect.deleteProperty(navigator, 'clipboard'));
    await page.getByTestId('open-hints').click();
    await page.getByTestId('reveal-hint').click();
    await expect(page.getByRole('dialog').locator('p[translate="yes"]')).toContainText('괄호');
    expect(await replaceReadingText(page)).toBe(1);
    await page.keyboard.press('Escape');
    await replaceReadingText(page, true);
    await expect(reader.locator('p').first()).toContainText('인사말');
    await navigate();
    await expect(editor.locator('.view-lines')).toContainText('print("안녕")  # draft preserved');
    await page.getByRole('button', {name:'Run',exact:true}).click({ timeout: 60_000 });
    await expect(page.getByTestId('terminal').getByText('안녕', {exact:true}).first()).toBeVisible();

    await page.context().addCookies([{name:'cove-theme',value:'dark',url:'http://127.0.0.1:3309'}]);
    await navigate(urls.lesson);
    const panes = page.locator('[data-lesson-body][translate="yes"]');
    await expect(panes).toHaveCount(2);
    const left = panes.first(), right = panes.last();
    await expect(left).toHaveAttribute('translate','yes');
    await expect(right.locator('.cove-code-example')).toHaveAttribute('translate','no');
    await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
    expect(await replaceReadingText(page)).toBeGreaterThanOrEqual(6);
    await expect(left.locator('p').first()).toContainText('Longer replacement');
    await expect(right.locator('p')).toContainText('Longer replacement');
    await expect(right.locator('pre')).toHaveText('<div class="greeting">안녕</div>');
    await expect(right.locator('button')).toHaveCount(1);
    await page.setViewportSize({width:390,height:844});
    await page.getByRole('tab').last().click();
    await expect(right.locator('pre')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await replaceReadingText(page, true);
    await expect(right.locator('p')).toContainText('복사');
    await page.setViewportSize({ width:1440,height:960 });

    await navigate(urls.quiz);
    const radios = page.getByRole('radio');
    await radios.last().check();
    await expect(page.locator('fieldset label .choice-rich p').last()).toBeVisible();
    expect(await replaceReadingText(page)).toBeGreaterThanOrEqual(5);
    await expect(radios.last()).toBeChecked();
    await expect(page.locator('fieldset h2')).toContainText('Longer replacement');
    await expect(page.locator('aside .choice-rich pre')).toHaveText('print("안녕")');
    await radios.first().check();
    const submit = page.getByRole('button', {name:'Submit',exact:true});
    const submission = () => page.waitForRequest(r => r.url().endsWith('/manual/submit') && r.method() === 'POST');
    const quiz = submission();
    await submit.click();
    const requestBody = (await quiz).postDataJSON();
    expect(requestBody.selectedOptionIds).toEqual([requestBody.displayOrder[0]]);
    await expect(page.getByRole('status').filter({hasText:'Correct · 100 / 100'}).first()).toBeVisible();

    await navigate(urls.short);
    const field = page.locator('textarea').first();
    await expect(page.locator('aside [data-lesson-body]')).toHaveAttribute('data-reader-ready', 'true');
    await field.fill('Python');
    await expect(submit).toBeEnabled();
    await expect(page.locator('h2 span[translate="yes"]')).toBeVisible();
    expect(await replaceReadingText(page)).toBeGreaterThanOrEqual(1);
    await expect(field).toHaveValue('Python');
    await replaceReadingText(page, true);
    const written = submission();
    await submit.click();
    expect((await written).postDataJSON().answer).toBe('Python');
    // The live evaluation label can lag the recorded score. Check that
    // the saved attempt itself reopens with the correct grade and answer.
    await expect(page.getByText('100 / 100', { exact:true }).first()).toBeVisible();
    await navigate();
    await expect(field).toHaveValue('Python');
    await expect(page.getByText(/Correct · 100 \/ 100/).first()).toBeVisible();
    await page.locator('a[href*="/learn/courses/"]').first().click();
    await expect(meta).toHaveCount(1);
    await staff.goto(urls.lesson + '&preview=true');
    await expect(staff.locator('meta[name="google"][content="notranslate"]')).toHaveCount(1);
    await expect(staff.locator('[data-lesson-body],iframe[translate="yes"]')).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await staff.close();
  }
});
