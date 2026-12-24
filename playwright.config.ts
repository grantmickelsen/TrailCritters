import { defineConfig, devices } from '@playwright/test'

// TRAILCRITTERS_LIVE_E2E=1 runs only tests/live-data.spec.ts, against a build
// of the real release in dist-live on its own port, 4177. See DEVELOPMENT.md.
const live = process.env.TRAILCRITTERS_LIVE_E2E === '1'
const port = live ? 4177 : 4173
const hosted = live ? process.env.TRAILCRITTERS_LIVE_URL : undefined
const origin = hosted ? new URL(hosted).origin : `http://localhost:${port}`
const chrome = {
  channel: process.env.CI ? undefined : 'chrome',
  launchOptions: { args: ['--enable-unsafe-swiftshader'] },
}
export default defineConfig({
  testDir: './tests',
  testMatch: '*.spec.ts',
  timeout: 45000,
  workers: 1,
  use: {
    baseURL: origin,
    storageState: {
      cookies: [],
      origins: [{ origin, localStorage: [{ name: 'trailcritters-welcome', value: 'null' }] }],
    },
  },
  projects: live ? [
    { name: 'live-data', testMatch: /live-data\.spec\.ts$/, use: chrome },
  ] : [
    { name: 'desktop', testIgnore: /(?:mobile|live-data)\.spec/, use: chrome },
    { name: 'android-chromium', testMatch: /(?:mobile|on-trail|welcome|discover)\.spec\.ts$/, use: {
      ...devices['Pixel 7'], ...chrome,
    } },
    { name: 'iphone-webkit', testMatch: /(?:mobile|on-trail|welcome|discover)\.spec\.ts$/, use: devices['iPhone 13'] },
  ],
  webServer: hosted ? undefined : {
    command: `npm run preview -- --port ${port}` + (live ? ' --outDir dist-live' : ''),
    url: origin,
    // A live run never reuses a server: one already on its port may serve another build.
    reuseExistingServer: !process.env.CI && !live,
  },
})
