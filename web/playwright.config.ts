import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests',
  workers: 1,
  timeout: 45000,
  expect: { timeout: 10000 },
  reporter: 'list',
  use: {
    baseURL: process.env.AIM_WEB_URL ?? 'http://127.0.0.1:8765/',
    headless: true,
    actionTimeout: 6000,
    browserName: 'chromium',
    channel: process.env.AIM_BROWSER ?? (process.platform === 'win32' ? 'msedge' : undefined),
    viewport: { width: 1440, height: 900 },
    launchOptions: {
      args: [
        '--disable-background-networking',
        '--no-first-run',
        '--enable-unsafe-swiftshader',
        '--use-angle=swiftshader',
      ],
    },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
})
