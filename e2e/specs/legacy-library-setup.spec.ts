import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { routes } from "../../packages/web/src/lib/routes";

test("connects a legacy course, reviews grading and delivers the next publish to its original student exercise", async ({
  browser,
  page,
}) => {
  const f = JSON.parse(
    await readFile(
      resolve(process.env.COVE_LIBRARY_SYNC_BUILD_DIR!, "browser.json"),
      "utf8",
    ),
  );
  await page.context().addCookies(f.auth.admin.cookies);
  const editor = await browser.newContext({ storageState: f.auth.manager });
  const manager = await editor.newPage();
  const target = {
    academyId: f.ids.academy,
    classId: f.ids.classId,
    materialId: f.exerciseId,
  };
  const cookie = f.auth.student.cookies.find(
    (c: { name: string }) => c.name === "sb-127-auth-token",
  );
  const token = JSON.parse(
    Buffer.from(cookie.value.slice(7), "base64url").toString(),
  ).access_token;
  async function student(method: string, input: unknown) {
    const res = await page.request.post(
      "http://127.0.0.1:4342/api/rpc/learn/" + method,
      {
        headers: {
          Authorization: "Bearer " + token,
          "X-Cove-Bff-Secret":
            "local-library-sync-browser-only-never-production",
        },
        data: { json: input },
      },
    );
    const body = await res.json();
    expect(res.ok(), JSON.stringify(body)).toBe(true);
    return body.json;
  }
  const policy = async () =>
    (await student("getExerciseWorkspace", target)).exercise.submissionPolicy;
  expect(await policy()).toBe("AUTOMATIC");
  await page.goto(routes.adminLibrary);
  await page.getByRole("button", { name: /1 not connected/ }).click();
  const usage = page.getByRole("dialog");
  await expect(usage.getByText("Mapo pilot", { exact: true })).toBeVisible();
  await usage.getByRole("button", { name: "Set up sync" }).click();
  await expect(
    usage.getByText(/Release 2 → Sync academy · Mapo pilot/),
  ).toBeVisible();
  await usage.getByRole("button", { name: "Link this copy" }).click();
  const matches = usage.getByRole("link", { name: "Match existing materials" });
  await expect(matches).toBeVisible();
  await manager.goto((await matches.getAttribute("href"))!);
  for (const path of [
    "Module",
    "Module › Lecture",
    "Module › Lecture › Solved problem",
  ]) {
    await manager
      .getByRole("checkbox", {
        name: "Suggested academy item · " + path,
        exact: true,
      })
      .check();
    await manager
      .getByRole("button", {
        name: "Confirm selected matches (1)",
        exact: true,
      })
      .click();
    await expect(
      manager.getByRole("checkbox", {
        name: "Suggested academy item · " + path,
        exact: true,
      }),
    ).toHaveCount(0);
  }
  expect(await policy()).toBe("AUTOMATIC");
  await manager.getByRole("link", { name: "Review changes" }).click();
  await manager
    .getByRole("button", { name: /Solved problem.*Submission settings/ })
    .click();
  await expect(
    manager.getByText("Automatic grading", { exact: true }),
  ).toBeVisible();
  await expect(
    manager.getByText("Teacher grading", { exact: true }),
  ).toBeVisible();
  await manager.getByRole("button", { name: "Use admin version" }).click();
  await expect.poll(policy).toBe("MANUAL_REVIEW");
  const submitted = await student("submit", {
    ...target,
    code: "print(2)",
    manualAssessmentVersion: 1,
    requestId: randomUUID(),
  });
  expect(submitted.result.submissionPolicy).toBe("MANUAL_REVIEW");
  await page.goto(routes.adminLibraryCourse(f.ids.master));
  await page
    .getByRole("button", { name: "Publish updates", exact: true })
    .click();
  await expect.poll(policy).toBe("AUTOMATIC");
  const previous = await student("getSubmission", {
    academyId: f.ids.academy,
    submissionId: submitted.submissionId,
  });
  expect(previous).toMatchObject({
    materialId: f.exerciseId,
    submissionPolicy: "MANUAL_REVIEW",
  });
  await editor.close();
});
