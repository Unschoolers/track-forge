import { defineConfig } from '@playwright/test'
import mobile from './playwright.mobile.config.mjs'

const baseURL = 'http://127.0.0.1:4175'
const preview = 'npm run preview -- --host 127.0.0.1 --port 4175 --strictPort'

export default defineConfig({
  ...mobile,
  testDir: './qa/production',
  outputDir: './test-results/production',
  reporter: 'list',
  use: { ...mobile.use, baseURL },
  webServer: {
    // GitHub Actions downloads the exact verified web-build artifact. Fail if
    // it is missing instead of rebuilding a different bundle. Local QA still
    // builds from source before starting preview.
    command: process.env.GITHUB_ACTIONS === 'true'
      ? `test -f dist/index.html && ${preview}`
      : `npm run build && ${preview}`,
    url: baseURL,
    timeout: 120_000,
  },
})
