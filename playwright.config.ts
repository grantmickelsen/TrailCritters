import { defineConfig, devices } from '@playwright/test'
export default defineConfig({
  testDir: './tests',
  testMatch: '*.spec.ts',
  timeout: 45000,
  workers: 1,
  use: {
    baseURL: 'http://localhost:4173',
    storageState: {
      cookies: [],
      origins: [{ origin: 'http://localhost:4173', localStorage: [{ name: 'trailcritters-welcome', value: 'null' }] }],
    },
  },
  projects: [
    { name: 'desktop', testIgnore: /mobile\.spec/, use: {
      channel: process.env.CI ? undefined : 'chrome',
      launchOptions: { args: ['--enable-unsafe-swiftshader'] },
    } },
    { name: 'android-chromium', testMatch: /(?:mobile|welcome)\.spec\.ts$/, use: {
      ...devices['Pixel 7'], channel: process.env.CI ? undefined : 'chrome',
      launchOptions: { args: ['--enable-unsafe-swiftshader'] },
    } },
    { name: 'iphone-webkit', testMatch: /(?:mobile|welcome)\.spec\.ts$/, use: devices['iPhone 13'] },
  ],
  webServer: {
    command: 'npm run preview -- --port 4173',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
  },
})
