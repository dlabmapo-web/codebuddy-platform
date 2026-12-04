import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';
import monitoring from './cross-material-presence.playwright.config';

export default defineConfig({
  ...monitoring,
  testMatch: ['copy-control-pages.spec.ts', 'cross-material-presence.spec.ts', 'explanation-materials.spec.ts'],
  grep: /clipboard design|Live problem description stays still|Problem description divider|author creates an illustrated explanation/,
  outputDir: '../test-results/copy-controls',
  webServer: Array.isArray(monitoring.webServer)
    ? monitoring.webServer.map(server => server.command.includes('dlab-e2e-server') ? {
        ...server,
        // Start in the fixture directory so a developer's API dotenv and
        // email credentials cannot send these synthetic invitations.
        cwd: resolve(__dirname),
        command: 'env -u EMAIL_API_KEY -u EMAIL_FROM node ../packages/api/scripts/dlab-e2e-server.mjs',
        env: {
          ...server.env,
          TURTLE_TRIAL_ENABLED: 'true',
          TURTLE_TRIAL_PIN_PEPPER: 'isolated-copy-controls-pin-pepper-only',
          TURTLE_TRIAL_SERVICE_URL: 'http://127.0.0.1:4010',
          TURTLE_TRIAL_SERVICE_SECRET: 'isolated-copy-controls-service-secret',
          TURTLE_TRIAL_PUBLIC_WS_URL: 'ws://127.0.0.1:4010/turtle-display',
        },
      } : server)
    : monitoring.webServer,
});
