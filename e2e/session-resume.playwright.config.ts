import { defineConfig } from "@playwright/test";
import courses from "./web-courses.playwright.config";

// The isolated web-courses harness (disposable Postgres and Redis, the DLab
// and Supabase double, a production web build when COVE_WEB_COURSES_PRODUCTION
// is set), running the session-resume suite. Run it through
// `COVE_E2E_CONFIG=e2e/session-resume.playwright.config.ts
// COVE_WEB_COURSES_PRODUCTION=1 packages/api/scripts/test-web-courses.sh`.
export default defineConfig({
  ...courses,
  testMatch: "session-resume.spec.ts",
  timeout: 300_000,
  outputDir: "../test-results/session-resume",
});
