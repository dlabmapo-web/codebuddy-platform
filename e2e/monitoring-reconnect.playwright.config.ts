import { defineConfig } from '@playwright/test';
import classroom from './class-feedback.playwright.config';

const servers = Array.isArray(classroom.webServer) ? classroom.webServer : [];
export default defineConfig({
  ...classroom,
  testMatch: ['classroom-monitoring-reconnect.spec.ts', 'classroom-live.spec.ts'],
  timeout: 540_000,
  outputDir: '../test-results/monitoring-reconnect',
  webServer: servers.map(server => server.env?.NEXT_PUBLIC_SITE_URL ? {
    ...server,
    command: 'pnpm --filter @cove/web build && pnpm --filter @cove/web start --hostname 127.0.0.1 --port ' +
      new URL(server.env.NEXT_PUBLIC_SITE_URL).port,
    env: { ...server.env, COVE_MONITORING_RECONNECT_E2E: '1' },
    timeout: 600_000,
  } : server),
});
