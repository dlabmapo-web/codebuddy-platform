import { defineConfig, devices } from "@playwright/test";
import { resolve } from "node:path";
const scenario = process.env.COVE_LIBRARY_SYNC_SCENARIO;

export default defineConfig({
  testDir: "./specs",
  testMatch:
    scenario === "visibility" ? "library-visibility.spec.ts" : scenario === "legacy-setup" ? "legacy-library-setup.spec.ts" : scenario === "academy-copy"
      ? "academy-library-copy.spec.ts"
      : scenario === "ten-problems" ? "library-sync-ten-problems.spec.ts"
      : scenario === "test-case-review" ? "library-sync-test-case-review.spec.ts"
      : scenario === "course-trash" ? "course-trash.spec.ts" : "library-sync.spec.ts",
  workers: 1,
  fullyParallel: false,
  timeout: scenario === "visibility" ? 360_000 : scenario === "ten-problems" ? 600_000 : scenario === "academy-copy" ? 360_000 : 180_000,
  expect: { timeout: 30_000 },
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://127.0.0.1:3342",
    viewport:
      scenario === "ten-problems" || scenario === "course-trash"
        ? { width: 1600, height: 1000 }
        : devices["Desktop Chrome"].viewport,
    trace: "retain-on-failure",
  },
  outputDir:
    scenario === "visibility" ? "../test-results/library-visibility" : process.env.COVE_LIBRARY_SYNC_SCENARIO === "ten-problems"
      ? "../test-results/library-sync-ten-problems/run"
      : scenario === "test-case-review" ? "../test-results/library-sync-test-case-review/run"
      : scenario === "course-trash" ? "../test-results/course-trash/run" : "../test-results/library-sync",
  webServer: [
    {
      cwd: resolve(__dirname, ".."),
      command: "node packages/api/scripts/library-sync-e2e-server.mjs",
      url: "http://127.0.0.1:4342/api/health",
      timeout: 120_000,
      reuseExistingServer: false,
      stdout: "pipe",
    },
    {
      cwd: resolve(__dirname, ".."),
      command: "pnpm --filter @cove/web dev --hostname 127.0.0.1 --port 3342",
      url: "http://127.0.0.1:3342/login",
      timeout: 180_000,
      reuseExistingServer: false,
      stdout: "ignore",
      env: {
        COVE_LIBRARY_SYNC_E2E: "1",
        BFF_SHARED_SECRET: "local-library-sync-browser-only-never-production",
        NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:3342",
        NEXT_PUBLIC_API_URL: "http://127.0.0.1:4342/api/rpc",
        NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:4343",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "local-sync-browser-key",
        NEXT_PUBLIC_TURNSTILE_SITE_KEY: "",
      },
    },
  ],
});
