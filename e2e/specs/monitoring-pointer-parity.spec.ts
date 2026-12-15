import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import { routes } from '../../packages/web/src/lib/routes';
import { signInAs } from '../support/auth';

/**
 * The shared pointer, on two screens that do not match.
 *
 * Every earlier monitoring test runs both roles at the same size and the same
 * scroll offset, which is why two position bugs reached production through a
 * green suite: the coordinate was a fraction of the pane's *visible* box, and
 * then a fraction of the statement's *height*. Both are identical when the two
 * layouts are identical, and neither is otherwise.
 *
 * So the setup here is the test. Different viewport widths, different heights,
 * different scroll offsets, on the exercise that has hints — the case where
 * the two statements used to differ in length. The assertion is the only one
 * that matters: the teacher points at a piece of content, and the student's
 * arrow is on that same piece of content.
 *
 * Requires `pnpm --filter @cove/api db:seed` and `db:seed:e2e`.
 */
test.describe.configure({ mode: 'serial' });

const PASSWORD = process.env.E2E_STUDENT_PASSWORD ?? 'CoveDev123!';
const STUDENT_EMAIL = process.env.E2E_STUDENT_EMAIL ?? 'student@cove.test';
const TEACHER_EMAIL = 'teacher@cove.test';
const CLASS_NAME = 'E2E Cohort';
const CLASS_ID = 'e0000000-0000-4000-8000-000000000040';
/**
 * The hinted exercise, "Echo the input": the two roles used to render it at
 * different heights. Opened by id, as the other monitoring specs do, since
 * students now reach courses through My classes.
 */
const HINTED_ID = 'e0000000-0000-4000-8000-000000000030';
const HINTED_TITLE = 'Echo the input';

let academySlug = '';
let studentContext: BrowserContext;
let teacherContext: BrowserContext;
let studentPage: Page;
let teacherPage: Page;

const statementSurface = (page: Page) =>
  page.locator('[data-collab-surface="statement"]');

/** A block both roles render, far enough down to be worth pointing at. */
const target = (page: Page) =>
  page.getByTestId('problem-statement').getByText(/example 1|예제 1/i).first();

test.beforeAll(async ({ browser }) => {
  // Deliberately unequal, in both axes. The height difference is what forces
  // the two statements to sit at different scroll offsets.
  studentContext = await browser.newContext({
    viewport: { width: 1280, height: 620 },
  });
  teacherContext = await browser.newContext({
    viewport: { width: 1680, height: 900 },
  });
  studentPage = await studentContext.newPage();
  teacherPage = await teacherContext.newPage();

  academySlug = await signInAs({
    page: studentPage,
    identifier: STUDENT_EMAIL,
    password: PASSWORD,
  });
  await signInAs({
    page: teacherPage,
    identifier: TEACHER_EMAIL,
    password: PASSWORD,
  });
});

test.afterAll(async () => {
  await studentContext?.close();
  await teacherContext?.close();
});

test('the teacher opens a live watch on the hinted exercise', async () => {
  await studentPage.goto(routes.academyLearnExercise(academySlug, HINTED_ID, { classId: CLASS_ID }));
  await teacherPage.goto(routes.academyTeachClasses(academySlug));
  await teacherPage.getByRole('heading', { name: CLASS_NAME }).click();
  await teacherPage.waitForURL(/\/teach\/classes\/[0-9a-f-]+$/, {
    timeout: 30_000,
  });

  // A student enrolled in more than one class that teaches this course is
  // asked which class the work counts toward; the watch is on the cohort.
  const classChoice = studentPage.getByRole('link', { name: new RegExp(CLASS_NAME) });
  if (await classChoice.waitFor({ timeout: 5_000 }).then(() => true, () => false)) {
    await classChoice.click();
  }
  await expect(statementSurface(studentPage)).toBeVisible({ timeout: 30_000 });

  const row = teacherPage.getByRole('row').filter({ has: teacherPage.getByText('Cove Student', { exact: true }) });
  await expect(
    row.getByRole('link', { name: /^(?:open live|실시간 보기)$/i }),
  ).toBeVisible({ timeout: 30_000 });
  await row.getByRole('link', { name: /^(?:open live|실시간 보기)$/i }).click();
  await teacherPage.waitForURL(/\/students\/[0-9a-f-]+\/live$/, {
    timeout: 30_000,
  });
  await expect(statementSurface(teacherPage)).toBeVisible({ timeout: 30_000 });
});

test('both statements enter canvas mode once the document is shared', async () => {
  // The shared coordinate space only exists while collaborating. If this fails
  // the parity assertion below would be testing the fallback, not the design.
  for (const page of [studentPage, teacherPage]) {
    await expect(
      page.locator('[data-collab-canvas="statement"]'),
    ).toHaveCount(1, { timeout: 30_000 });
  }

  // Same document, and both say so — the guard that stops a teacher previewing
  // another exercise from drawing a confident arrow on this one.
  const material = async (page: Page) =>
    page
      .locator('[data-collab-canvas="statement"]')
      .getAttribute('data-collab-material');
  expect(await material(studentPage)).toBe(await material(teacherPage));
});

test('the arrow lands on the same content at different scroll offsets', async () => {
  // Diverge the two panes as far as the content allows. The student's viewport
  // is shorter, so their statement scrolls where the teacher's may not.
  await studentPage.evaluate(() => {
    document
      .querySelector('[data-collab-surface="statement"]')
      ?.scrollBy({ top: 140 });
  });
  await studentPage.waitForTimeout(200);

  const studentTarget = await target(studentPage).boundingBox();
  const teacherTarget = await target(teacherPage).boundingBox();
  expect(studentTarget).not.toBeNull();
  expect(teacherTarget).not.toBeNull();

  // The premise: the two layouts really are different. Without this the test
  // proves nothing that the existing suite did not already cover.
  expect(Math.abs(studentTarget!.y - teacherTarget!.y)).toBeGreaterThan(20);

  const peer = studentPage.getByTestId('peer-pointer');
  await expect
    .poll(
      async () => {
        // Re-moved every poll: the teacher's arrow fades from the student's
        // screen after three seconds of stillness, by design.
        await teacherPage.mouse.move(
          teacherTarget!.x + teacherTarget!.width / 2,
          teacherTarget!.y + teacherTarget!.height / 2,
        );
        if ((await peer.count()) === 0) return null;
        const box = await peer.boundingBox();
        return box ? { x: box.x, y: box.y } : null;
      },
      { timeout: 30_000, intervals: [250] },
    )
    .not.toBeNull();

  const arrow = (await peer.boundingBox())!;
  const fresh = (await target(studentPage).boundingBox())!;
  // The arrow's tip, which is its top-left corner, is inside the same block on
  // this screen — not at the same fraction of a differently sized pane.
  expect(arrow.x).toBeGreaterThanOrEqual(fresh.x - 4);
  expect(arrow.x).toBeLessThanOrEqual(fresh.x + fresh.width + 4);
  expect(arrow.y).toBeGreaterThanOrEqual(fresh.y - 4);
  expect(arrow.y).toBeLessThanOrEqual(fresh.y + fresh.height + 4);
});

/**
 * Where authored text sits on this screen, in viewport pixels.
 *
 * Student text already has viewport coordinates. For the teacher's preview,
 * account for the frame's origin and the surrounding canvas scale.
 */
async function statementTextBox(page: Page, text: string) {
  return page.evaluate((text) => {
    const frame = document.querySelector<HTMLIFrameElement>(
      '[data-collab-surface="statement"] iframe',
    );
    const root = frame?.contentDocument?.body ??
      document.querySelector('[data-collab-surface="statement"] [data-lesson-body]');
    if (!root) return null;
    const inner = root.ownerDocument;
    const walker = inner.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent?.indexOf(text) ?? -1;
      if (at < 0) continue;
      const range = inner.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + text.length);
      const word = range.getBoundingClientRect();
      if (!frame) return { x: word.x, y: word.y, width: word.width, height: word.height };
      const outer = frame.getBoundingClientRect();
      const scale = frame.offsetWidth > 0 ? outer.width / frame.offsetWidth : 1;
      return {
        x: outer.left + word.left * scale,
        y: outer.top + word.top * scale,
        width: word.width * scale,
        height: word.height * scale,
      };
    }
    return null;
  }, text);
}

/**
 * The authored text is what changes size when the statement's typography does
 * (QA S-12 moved it from 14.5px to Elice's 16px). Both screens lay it out from
 * the same shell at the student's width, so a word one person points at has to
 * carry the other's arrow, in both directions.
 */
test('the arrow lands on the same word inside the statement text, both ways', async () => {
  for (const page of [studentPage, teacherPage]) {
    await page.evaluate(() => {
      document
        .querySelector('[data-collab-surface="statement"]')
        ?.scrollTo({ top: 0 });
    });
  }
  await studentPage.waitForTimeout(200);

  const word = 'input';
  for (const [from, to] of [
    [teacherPage, studentPage],
    [studentPage, teacherPage],
  ] as const) {
    const source = await statementTextBox(from, word);
    const destination = await statementTextBox(to, word);
    expect(source).not.toBeNull();
    expect(destination).not.toBeNull();
    // The premise: the word is somewhere else on the other screen, so a raw
    // coordinate could not land on it.
    expect(
      Math.abs(source!.x - destination!.x) + Math.abs(source!.width - destination!.width),
    ).toBeGreaterThan(4);

    const peer = to.locator(
      '[data-testid="peer-pointer"][data-peer-surface="statement"]',
    );
    // Polled on the position, not on presence: an arrow from the previous test
    // can still be fading out somewhere else on the statement.
    await expect
      .poll(
        async () => {
          await from.mouse.move(
            source!.x + source!.width / 2,
            source!.y + source!.height / 2,
          );
          if ((await peer.count()) === 0) return 'no arrow';
          const arrow = await peer.boundingBox();
          const fresh = await statementTextBox(to, word);
          if (!arrow || !fresh) return 'no arrow';
          const inside =
            arrow.x >= fresh.x - 4 &&
            arrow.x <= fresh.x + fresh.width + 4 &&
            arrow.y >= fresh.y - 4 &&
            arrow.y <= fresh.y + fresh.height + 4;
          return inside
            ? 'on the word'
            : `arrow at (${Math.round(arrow.x)}, ${Math.round(arrow.y)}), word at (${Math.round(fresh.x)}, ${Math.round(fresh.y)}) ${Math.round(fresh.width)}×${Math.round(fresh.height)}`;
        },
        { timeout: 30_000, intervals: [250] },
      )
      .toBe('on the word');
  }
});

/**
 * The outline is a pane fraction's worst case: the two panels are different
 * heights, so "40% down the outline" is a different row on each screen. The
 * pointer names the row it is over, and the arrow has to land in that row.
 */
test('the arrow lands on the same outline row on panels of different heights', async () => {
  const row = (page: Page) =>
    page
      .locator('[data-collab-surface="curriculum"]')
      .getByText(HINTED_TITLE, { exact: true })
      .first();
  const teacherRow = (await row(teacherPage).boundingBox())!;
  const studentPanel = (await studentPage.locator('[data-collab-surface="curriculum"]').boundingBox())!;
  const teacherPanel = (await teacherPage.locator('[data-collab-surface="curriculum"]').boundingBox())!;
  // The premise: the panels really are different heights.
  expect(Math.abs(studentPanel.height - teacherPanel.height)).toBeGreaterThan(40);

  const peer = studentPage.locator('[data-testid="peer-pointer"][data-peer-surface="curriculum"]');
  await expect
    .poll(
      async () => {
        await teacherPage.mouse.move(teacherRow.x + 10, teacherRow.y + teacherRow.height / 2);
        return peer.count();
      },
      { timeout: 30_000, intervals: [250] },
    )
    .toBeGreaterThan(0);

  const arrow = (await peer.boundingBox())!;
  const studentRow = (await row(studentPage).boundingBox())!;
  expect(arrow.y + 2.5).toBeGreaterThanOrEqual(studentRow.y - 4);
  expect(arrow.y + 2.5).toBeLessThanOrEqual(studentRow.y + studentRow.height + 4);
});

test('a pointer over the hints dialog is not drawn on the statement', async () => {
  // The dialog is portaled clear of every collaboration surface, so there is
  // no shared coordinate for it to report. Nothing new should appear on the
  // student's statement while the teacher reads hints.
  await teacherPage.getByTestId('open-hints').click();
  await expect(teacherPage.getByRole('dialog')).toBeVisible();
  const dialogBox = (await teacherPage.getByRole('dialog').boundingBox())!;
  await teacherPage.mouse.move(
    dialogBox.x + dialogBox.width / 2,
    dialogBox.y + dialogBox.height / 2,
  );

  // Three seconds is the teacher marker's idle lifetime; after it the arrow is
  // gone rather than parked somewhere it was never pointing.
  await studentPage.waitForTimeout(3_500);
  await expect(studentPage.getByTestId('peer-pointer')).toHaveCount(0);
});
