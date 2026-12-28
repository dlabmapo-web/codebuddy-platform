// Part of test:arduino:local. Exercise the real author, learner and staff routes.
import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const check = expect.configure({ timeout: 30_000 });
const guide = fileURLToPath(new URL('../../../e2e/fixtures/lecture-material.pdf', import.meta.url));
const button = (page, name) => page.getByRole('button', { name, exact: true });

export async function checkPdfPractice({ academy, ids, open, snap, installSerialFixture }) {
  const author = await open('manager');
  const course = academy + '/learn/courses/' + ids.course;
  const title = 'Blink with a PDF · ' + randomUUID().slice(0, 6);
  await author.goto(course, { timeout: 120_000 });
  await author.getByRole('button', { name: /Expand or collapse.*Physical computing/ }).click();
  await author.getByRole('button', { name: /Expand or collapse.*Your first Arduino/ }).click();
  const choices = button(author, 'New material');
  await choices.nth(1).click();
  await check(author.getByRole('dialog')).toBeVisible();
  await check(author.locator('input[value=pdfPractice]')).toHaveCount(0);
  await author.keyboard.press('Escape');
  await choices.first().click();
  await author.getByRole('dialog').getByText('PDF + Arduino Practice', { exact: true }).click();
  await snap(author, 'arduino-pdf-picker');
  await button(author, 'Next').click();
  await check(author).toHaveURL(/\/exercises\/new\?referencePdf=required$/);
  await check(author.locator('.monaco-editor').first()).toBeVisible();
  await author.getByLabel(/Problem title/).fill(title);
  await button(author, 'Blink').click();
  await check(author.getByRole('radio', { name: /^Practice only/ })).toHaveAttribute('aria-checked', 'true');
  const create = button(author, 'Create problem');
  await check(create).toBeDisabled();
  await button(author, 'Add PDF material').click();
  const dialog = author.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Title' }).fill('Blink reference');
  await dialog.locator('input[type=file]').setInputFiles(guide);
  await button(dialog, 'Save').click();
  await check(dialog).toHaveCount(0);
  await check(create).toBeEnabled();
  await create.click();
  await check(author).toHaveURL(course);
  const link = author.getByRole('link', { name: title, exact: true });
  await check(link).toBeVisible();
  const exercise = new URL(await link.getAttribute('href'), course);
  expect(exercise.pathname).toContain('/learn/exercises/');
  const id = exercise.pathname.split('/').pop();
  await author.goto(academy + '/content/courses/' + ids.course + '/lectures/' + ids.lecture + '/exercises/' + id, { timeout: 120_000 });
  await check(button(author, 'Reference PDF')).toContainText('Blink reference');
  await check(author.getByRole('radio', { name: /^Practice only/ })).toHaveAttribute('aria-checked', 'true');
  await author.close();

  async function workspace(role) {
    const page = await open(role);
    await page.addInitScript(installSerialFixture);
    // Forward only the disposable provider's signed object reads to loopback.
    await page.route('https://arduino-fixture.invalid/storage/v1/object/sign/course-documents/**', async route => {
      const url = new URL(route.request().url());
      await route.fulfill({ response: await route.fetch({ url: 'http://127.0.0.1:4327' + url.pathname + url.search }) });
    });
    await page.goto(exercise.href + (role === 'student' ? '?classId=' + ids.class : ''), { timeout: 120_000 });
    const welcome = page.getByRole('dialog', { name: 'Welcome to the Arduino Lab!' });
    await welcome.getByRole('checkbox').check();
    await button(welcome, 'Close').click();
    await check(page.locator('.react-pdf__Page__textContent')).toContainText('page one');
    await check(page.locator('.monaco-editor .view-lines:visible').first()).toContainText('LED_BUILTIN');
    await check(button(page, 'Submit')).toHaveCount(0);
    return page;
  }
  const student = await workspace('student');
  const panel = student.getByTestId('arduino-console');
  const lines = student.locator('.monaco-editor .view-lines:visible').first();
  await lines.click({ position: { x: 40, y: 10 } });
  await student.keyboard.press('Home');
  await student.keyboard.insertText('// Student draft\n');
  await button(student, 'Next PDF page').click();
  await check(student.locator('.react-pdf__Page__textContent')).toContainText('page two');
  await student.getByRole('tab', { name: 'Problem statement' }).click();
  await button(student, 'Open reference PDF').click();
  await check(student.getByRole('spinbutton', { name: 'PDF page' })).toHaveValue('2');
  await check(lines).toContainText('Student draft');
  await student.getByTestId('arduino-compile').click();
  await check(panel.getByText('Compiled successfully')).toBeVisible({ timeout: 45_000 });
  await button(panel, 'Connect').click();
  await button(student, 'Zoom in').click();
  await check(panel).toContainText('Uno R3 connected');
  const upload = student.getByTestId('arduino-upload');
  await upload.click();
  await check(panel).toContainText('Upload verified');
  await snap(student, 'arduino-pdf-student');
  await lines.click({ position: { x: 35, y: 10 } });
  await student.keyboard.insertText('edited');
  await check(upload).toBeDisabled();
  await student.setViewportSize({ width: 390, height: 844 });
  await button(student, 'Code').click();
  await check(lines).toContainText('edited');
  await button(student, 'Materials').click();
  await check(student.getByRole('spinbutton', { name: 'PDF page' })).toHaveValue('2');
  await student.setViewportSize({ width: 1550, height: 980 });
  await student.reload();
  await check(lines).toContainText('edited');
  await student.close();

  const teacher = await workspace('teacher');
  await check(teacher.getByText('Staff practice', { exact: true }).first()).toBeVisible();
  await check(teacher.locator('.monaco-editor .view-lines:visible').first()).not.toContainText('Student draft');
  await snap(teacher, 'arduino-pdf-staff');
  await teacher.close();
  console.log('Arduino PDF practice passed for manager, student and staff with simulated USB');
}
