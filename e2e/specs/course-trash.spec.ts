import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { routes } from "../../packages/web/src/lib/routes";
import { openOutline } from "../support/outline";

const print = "Print practice";
const quiz = "Warm-up quiz";
const intro = "Introduction to Python";
const statement = "Write a program that reads an integer and prints twice its value.";
const trashButton = (page: Page) => page.getByRole("button", { name: "Trash", exact: true });
const actions = (page: Page, title: string) => page.getByRole("button", { name: new RegExp(`^Actions for .*“${title}”$`) });
const modal = (page: Page) => page.getByRole("dialog");
const details = (page: Page, title: string) => modal(page).getByRole("button", { name: `View details for ${title}`, exact: true });
const capture = (page: Page, name: string) => page.screenshot({
  path: `test-results/course-trash/screenshots/${name}.png`, caret: "initial", animations: "disabled",
  style: "nextjs-portal { visibility: hidden; }",
});

async function trash(page: Page, title: string) {
  await actions(page, title).click();
  await page.getByRole("menuitem", { name: "Move to Trash", exact: true }).click();
  await modal(page).getByRole("button", { name: "Move to Trash", exact: true }).click();
  await expect(actions(page, title)).toHaveCount(0);
}

async function publish(page: Page) {
  await page.getByRole("button", { name: "Publish updates", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: /published/i })).toBeVisible();
}

test("course Trash keeps history, reviews campus changes, and restores copies after Admin publishes", async ({ browser, page: admin }) => {
  const dir = process.env.COVE_LIBRARY_SYNC_BUILD_DIR;
  if (!dir) throw Error("Run the isolated course-trash browser harness");
  const f = JSON.parse(await readFile(resolve(dir, "browser.json"), "utf8"));
  const baseURL = "http://127.0.0.1:3342";
  await admin.context().addCookies(f.auth.admin.cookies);
  const managerContext = await browser.newContext({ baseURL, storageState: f.auth.manager, viewport: { width: 1600, height: 1000 } });
  const campus = await managerContext.newPage();
  const course = routes.academyLearnCourse(f.slug, f.copyId);
  await Promise.all([admin.goto(routes.adminLibraryCourse(f.ids.master)), campus.goto(course)]);

  await Promise.all([openOutline(admin), openOutline(campus)]);
  await expect(actions(admin, print)).toBeVisible();
  const originalCampusLink = await campus.getByRole("link", { name: print, exact: true }).getAttribute("href");
  expect(originalCampusLink).toContain(f.exerciseId);
  await capture(admin, "01-admin-trash-button");
  await trash(admin, quiz);
  await trash(admin, print);
  await trashButton(admin).click();
  await expect(modal(admin).getByText(print, { exact: true })).toBeVisible();
  await expect(modal(admin).getByText(quiz, { exact: true })).toBeVisible();
  expect((await modal(admin).boundingBox())?.width).toBeGreaterThan(900);
  await capture(admin, "02-admin-trash-before-publish");
  await details(admin, print).click();
  await expect(modal(admin).getByText(statement, { exact: true })).toBeVisible();
  await expect(modal(admin).getByText(/# Print twice the number\./)).toBeVisible();
  await expect(modal(admin).getByText("Expected output", { exact: true })).toBeVisible();
  await expect(modal(admin).getByText("1001", { exact: true })).toHaveCount(0);
  await capture(admin, "09-admin-trash-problem-preview");
  await admin.keyboard.press("Escape");
  await expect(trashButton(admin)).toBeFocused();
  await expect(actions(admin, print)).toHaveCount(0);
  await expect(actions(campus, quiz)).toBeVisible();
  await expect(actions(campus, print)).toBeVisible();

  await publish(admin);
  await campus.getByRole("button", { name: "Notifications", exact: true }).click();
  await expect(campus.getByText("Admin changes need your review", { exact: true })).toBeVisible();
  await capture(campus, "03-campus-notification");
  await campus.getByRole("button", { name: "View course", exact: true }).click();
  await openOutline(campus);
  await expect(actions(campus, print)).toBeVisible();
  await expect(actions(campus, quiz)).toHaveCount(0);
  await campus.getByRole("link").filter({ hasText: "Admin changes to review" }).click();
  await expect(campus.getByRole("button", { name: "Use admin version", exact: true })).toBeVisible();
  await capture(campus, "04-campus-review-edited-problem");
  await campus.getByRole("button", { name: "Use admin version", exact: true }).click();
  await expect(campus).toHaveURL(course);
  await openOutline(campus);
  await expect(actions(campus, print)).toHaveCount(0);

  await trash(campus, intro);
  await trashButton(campus).click();
  await expect(modal(campus).getByText(print, { exact: true })).toBeVisible();
  await expect(modal(campus).getByText(quiz, { exact: true })).toBeVisible();
  await expect(modal(campus).getByText(intro, { exact: true })).toBeVisible();
  await capture(campus, "05-campus-trash-with-admin-and-local-items");
  await campus.setViewportSize({ width: 390, height: 844 });
  await expect(modal(campus).getByRole("button", { name: "Restore all", exact: true })).toBeVisible();
  await capture(campus, "06-campus-trash-mobile");
  await details(campus, quiz).click();
  await expect(modal(campus).getByText("What is double 4?", { exact: true })).toBeVisible();
  for (const choice of ["4", "8", "16"]) {
    await expect(modal(campus).getByText(choice, { exact: true })).toBeVisible();
  }
  await capture(campus, "10-campus-trash-mobile-quiz-preview");
  await modal(campus).getByRole("button", { name: "Back to Trash list", exact: true }).click();
  await expect(details(campus, quiz)).toBeVisible();
  await campus.setViewportSize({ width: 1600, height: 1000 });
  await campus.keyboard.press("Escape");

  await trashButton(admin).click();
  await modal(admin).getByRole("button", { name: "Restore all", exact: true }).click();
  await expect(modal(admin).getByText(print, { exact: true })).toHaveCount(0);
  await expect(modal(admin).getByText(quiz, { exact: true })).toHaveCount(0);
  await admin.keyboard.press("Escape");
  await expect(actions(admin, print)).toBeVisible();
  await publish(admin);
  // Untouched automatic restores do not need a review notification. Poll the
  // actual campus outline until the queued release is rendered from storage.
  await expect.poll(async () => {
    await campus.reload();
    await openOutline(campus);
    return actions(campus, print).isVisible();
  }, { timeout: 30_000 }).toBe(true);
  await expect(actions(campus, quiz)).toBeVisible();
  await expect(campus.getByRole("link", { name: print, exact: true })).toHaveAttribute("href", originalCampusLink!);
  await expect(actions(campus, intro)).toHaveCount(0);
  await capture(campus, "07-campus-auto-restored-after-publish");

  await trashButton(campus).click();
  await expect(modal(campus).getByText(intro, { exact: true })).toBeVisible();
  await expect(modal(campus).getByText(print, { exact: true })).toHaveCount(0);
  await modal(campus).getByRole("button", { name: `Restore ${intro}`, exact: true }).click();
  await expect(modal(campus).getByText(intro, { exact: true })).toHaveCount(0);
  await campus.keyboard.press("Escape");
  await expect(actions(campus, intro)).toBeVisible();

  const studentContext = await browser.newContext({ baseURL, storageState: f.auth.student });
  const student = await studentContext.newPage();
  await student.goto(routes.academyLearnCourse(f.slug, f.copyId, { classId: f.ids.classId }));
  await openOutline(student);
  await expect(student.getByText(print, { exact: true }).first()).toBeVisible();
  await expect(student.getByText("Solved", { exact: true }).first()).toBeVisible();
  await capture(student, "08-student-progress-preserved");
  await Promise.all([managerContext.close(), studentContext.close()]);
});
