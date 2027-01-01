import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './qa/browser',
  testMatch: '**/*.spec.mjs',
  // Frame-budget captures are diagnostics, not a CI browser regression gate.
  // Still runnable on demand; don't spend every PR shard on a 5s sample.
  testIgnore: process.env.CI && process.env.TRACKFORGE_PERFORMANCE_QA !== '1'
    ? ['**/race-performance.spec.mjs', ...(process.env.TRACKFORGE_EDITOR_PERF_TRACK ? [] : ['**/editor-drag-performance.spec.mjs'])] : undefined,
  // Extended Shop Studio screenshot permutations remain locally runnable.
  grepInvert: process.env.CI ? /@shop-visual/ : undefined,
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
  ],
  use: {
    ...devices['Pixel 7'],
    // Retain mobile input and logical viewport; avoid high-DPI rasterization in QA.
    deviceScaleFactor: 1,
    browserName: 'chromium',
    // Fail fast on missing locators, independently of the full test budget.
    actionTimeout: 15_000,
    navigationTimeout: 15_000,
    launchOptions: { executablePath: process.env.TRACKFORGE_CHROMIUM_EXECUTABLE },
    baseURL: 'http://127.0.0.1:4174',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 4174 --strictPort',
    url: 'http://127.0.0.1:4174',
    reuseExistingServer: !process.env.CI,
    timeout: 45_000,
  },
})
