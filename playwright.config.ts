import { defineConfig } from '@playwright/test'

/**
 * The browser acceptance tests for the local review harness.
 *
 * They run against the ISOLATED local stack: the local approval application
 * on 127.0.0.1:8001 and the panel's LOCAL review entry point on
 * 127.0.0.1:5273. Nothing here touches the production API.
 *
 * The browser is the system Edge: no browser download is needed.
 */
export default defineConfig({
  testDir: './tests/browser',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: [
    ['list'],
    ['json', { outputFile: 'test-results/results.json' }],
  ],
  use: {
    baseURL: process.env.LOCAL_REVIEW_PANEL_URL ?? 'http://127.0.0.1:5273',
    channel: 'msedge',
    headless: true,
    trace: 'off',
    launchOptions: {
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    },
  },
})
