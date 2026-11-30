import { defineConfig, devices } from '@playwright/test';

const webPort = Number(process.env.E2E_WEB_PORT ?? 3000);
const baseURL = process.env.E2E_BASE_URL ?? `http://localhost:${webPort}`;
// Cloudflare's documented always-pass key keeps CAPTCHA enabled in browser
// coverage without tying the test suite to a production widget or secret.
const turnstileTestSiteKey =
  process.env.E2E_TURNSTILE_SITE_KEY ?? '1x00000000000000000000AA';

/**
 * Runs against the development Supabase project and the users created by
 * `pnpm --filter @cove/api db:seed`, plus the course fixture from
 * `db:seed:e2e`. Both are idempotent, so reruns are safe.
 *
 * The API and web servers are started here rather than assumed, so a single
 * `pnpm e2e` is enough from a cold checkout.
 */
export default defineConfig({
  testDir: './specs',
  // Dedicated isolated OS/provider harness: pnpm e2e:dlab.
  testIgnore: ['classroom-monitoring-reconnect.spec.ts', 'ai-assistant*.spec.ts', 'dlab-sso.spec.ts', 'class-feedback.spec.ts', 'library-sync*.spec.ts', 'exercise-image-navigation.spec.ts'],
  globalSetup: './global-setup.ts',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [['github'], ['list']] : [['list']],
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL,
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    { name: 'webkit-solutions', testMatch: /multiple-solutions\.spec\.ts/, use: { ...devices['Desktop Safari'] } },
    {
      name: 'webkit-input-prompts',
      testMatch: /input-prompt-policy\.spec\.ts/,
      use: { ...devices['Desktop Safari'] },
    },
    {
      name: 'webkit-mixed',
      testMatch: /mixed-material-navigation\.spec\.ts/,
      use: { ...devices['Desktop Safari'] },
    },
    {name:"webkit-video",testMatch:/video-materials\.spec\.ts/,use:{...devices["Desktop Safari"]}},
    {name:"webkit-multiple-choice", testMatch:/multiple-choice-materials\.spec\.ts/, use:{...devices["Desktop Safari"]}},
    { name: 'webkit-short-answer', testMatch: /short-answer-materials\.spec\.ts/, use: { ...devices['Desktop Safari'] } },
    { name: 'webkit-turtle', testMatch: /turtle-materials\.spec\.ts/, use: { ...devices['Desktop Safari'] } },
    { name: 'webkit-pdf-grading', testMatch: /pdf-grading-policy\.spec\.ts/, use: { ...devices['Desktop Safari'] } },
    { name: 'webkit-pdf-practice', testMatch: /pdf-practice\.spec\.ts/, use: { ...devices['Desktop Safari'] } },
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    {
      name: 'webkit-my-page',
      testMatch: /my-page\.spec\.ts/,
      use: { ...devices['Desktop Safari'] },
    },
    {
      name: 'firefox-my-page',
      testMatch: /my-page\.spec\.ts/,
      use: { ...devices['Desktop Firefox'] },
    },
    {
      name: 'mobile-my-page',
      testMatch: /my-page\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      // The curriculum dock changes the containing block for a percentage-
      // sized split pane. Safari has historically resolved flex percentages
      // differently here, so the reported student layout stays covered by
      // the engine that exposed it.
      name: 'webkit-navigator',
      testMatch: /curriculum-navigator\.spec\.ts/,
      use: { ...devices['Desktop Safari'] },
    },
    {
      // The live-monitoring pointer crosses a sandboxed iframe boundary. Keep
      // that path covered by WebKit because Safari's document/event behavior
      // is the browser-specific failure a teacher reported in production use.
      name: 'webkit-monitoring',
      grepInvert:
        /teacher runs|submitting stays|feedback is stored|temporary disconnect|indicator clears/,
      testMatch: /(?:teacher-live-monitoring|multi-tab-monitoring|monitoring-recovery|monitoring-student-switcher|student-help-requests)\.spec\.ts/,
      use: { ...devices['Desktop Safari'] },
    },
    {
      // The reveal row wraps inside a percentage-sized split pane, which is
      // where a control that fits at desktop stops fitting. Narrow enough to
      // wrap, wide enough to stay in the two-pane layout the design assumes.
      name: 'chromium-hints-narrow',
      testMatch: /student-hints\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 900, height: 800 } },
    },
    {
      name: 'webkit-hints',
      testMatch: /student-hints\.spec\.ts/,
      use: { ...devices['Desktop Safari'] },
    },
    {
      // Safari does not implement COEP `credentialless`; this project guards
      // the `require-corp` isolation contract needed by SharedArrayBuffer and
      // exercises real stdin wake-up through the Pyodide worker.
      name: 'webkit-python',
      testMatch: /interactive-python\.spec\.ts/,
      use: { ...devices['Desktop Safari'] },
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : [
        {
          command: 'pnpm --filter @cove/api dev',
          env: {GUI_ENABLED:process.env.E2E_GUI_ENABLED === "1" ? "true" : "false",VIDEO_LESSONS_ENABLED:process.env.E2E_VIDEO_ENABLED === "1"?"true":"false",MULTIPLE_CHOICE_ENABLED:process.env.E2E_MULTIPLE_CHOICE_ENABLED === "1" ? "true" : "false",SHORT_ANSWER_ENABLED:process.env.E2E_SHORT_ANSWER_ENABLED === '1' ? 'true' : 'false'},
          url: 'http://localhost:4000/api/health',
          reuseExistingServer: !process.env.CI,
          timeout: 120_000,
          stdout: 'ignore',
        },
        {
          command: 'JUDGE_HEALTH_PORT=4101 pnpm --filter @cove/judge-worker dev',
          url: 'http://127.0.0.1:4101/health',
          reuseExistingServer: !process.env.CI,
          timeout: 120_000,
          stdout: 'ignore',
        },
        {
          command: `pnpm --filter @cove/web dev --port ${webPort}`,
          env: { NEXT_PUBLIC_VIDEO_LESSONS_ENABLED:process.env.E2E_VIDEO_ENABLED === "1"?"true":"false", NEXT_PUBLIC_MULTIPLE_CHOICE_ENABLED:process.env.E2E_MULTIPLE_CHOICE_ENABLED === "1" ? "true" : "false", NEXT_PUBLIC_SHORT_ANSWER_ENABLED: process.env.E2E_SHORT_ANSWER_ENABLED === '1' ? 'true' : 'false', NEXT_PUBLIC_TURNSTILE_SITE_KEY: turnstileTestSiteKey, NEXT_PUBLIC_GUI_ENABLED: process.env.E2E_GUI_ENABLED === '1' ? 'true' : 'false' },
          url: baseURL,
          reuseExistingServer: !process.env.CI,
          timeout: 180_000,
          stdout: 'ignore',
        },
      ],
});
