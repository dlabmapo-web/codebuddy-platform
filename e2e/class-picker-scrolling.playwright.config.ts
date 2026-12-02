import { defineConfig, devices } from '@playwright/test';
import base from './class-feedback.playwright.config';

export default defineConfig({
  ...base,
  testMatch: 'class-picker-scrolling.spec.ts',
  outputDir: '../test-results/class-picker-scrolling',
  maxFailures: 0,
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    {
      name: 'mobile-touch',
      use: { ...devices['Pixel 7'], deviceScaleFactor: 1 },
    },
  ],
});
