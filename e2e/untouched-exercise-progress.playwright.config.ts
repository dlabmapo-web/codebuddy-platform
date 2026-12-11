import { defineConfig } from '@playwright/test';

import dlab from './dlab.playwright.config';

/**
 * Run with the existing disposable Postgres/Redis and real judge harness:
 * COVE_AI_ASSISTANT_SKIP_UNIT=1 COVE_AI_ASSISTANT_DOCKER_JUDGE=1 \
 *   bash packages/api/scripts/test-ai-assistant.sh \
 *   --config e2e/untouched-exercise-progress.playwright.config.ts
 *
 * The Docker judge measures runner memory on Linux, including on a Mac host.
 * With the isolated stack already running, set E2E_BASE_URL to reuse it.
 */
export default defineConfig({
  ...dlab,
  testMatch: 'untouched-exercise-progress.spec.ts',
  outputDir: '../test-results/untouched-exercise-progress',
  webServer: process.env.E2E_BASE_URL ? undefined : dlab.webServer,
  use: {
    ...dlab.use,
    baseURL: process.env.E2E_BASE_URL ?? dlab.use?.baseURL,
    screenshot: 'only-on-failure',
  },
});
