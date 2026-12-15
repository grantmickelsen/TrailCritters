import { chromium } from '@playwright/test'
import { readFileSync } from 'node:fs'

const base = process.env.LAB_URL || 'http://localhost:4173'
const california = process.argv.includes('--california')
const url = new URL(base)
if (california) url.searchParams.set('catalog', 'california')
const runs = Number(process.env.RUNS || 20)
const browser = await chromium.launch({
  channel: process.env.CI ? undefined : 'chrome',
  args: ['--enable-unsafe-swiftshader'],
})
const build = JSON.parse(readFileSync('dist/data/' + (california ? 'baseline' : 'current') + '.json', 'utf8')).release
console.log({
  browser: browser.version(),
  build,
  runs,
  network: '9 Mbps down, 1.5 Mbps up, 150ms RTT, 4x CPU',
  cache: 'new, empty browser context settled for 1.6 s before navigation, warm query and trail',
})
async function measure(width, height) {
  const times = []
  for (let i = 0; i < runs; i++) {
    const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: 'block' })
    try {
      await page.addInitScript(() => localStorage.setItem('trailcritters-welcome', 'null'))
      const devtools = await page.context().newCDPSession(page)
      await devtools.send('Network.enable')
      await devtools.send('Emulation.setCPUThrottlingRate', { rate: 4 })
      await devtools.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 150,
        downloadThroughput: 9000000 / 8,
        uploadThroughput: 1500000 / 8,
      })
      await devtools.send('Network.setBlockedURLs', { urls: ['*api.open-meteo.com*'] })
      // Let Chrome initialize its network service before navigation. No URLs are prefetched.
      await page.waitForTimeout(1600)
      await page.goto(url.href, { waitUntil: 'domcontentloaded' })
      await page.waitForFunction(() => performance.getEntriesByName('california-map').length > 0, null, {
        timeout: 18000,
      })
      const search = page.getByPlaceholder('Trails, species, cities or ZIPs')
      const coldStart = await page.evaluate(() => performance.now())
      await search.fill('mist')
      await page.locator('.results button').first().waitFor()
      const coldSuggest = (await page.evaluate(() => performance.now())) - coldStart
      await page.locator('.results button').first().click()
      const card = california ? '.facts' : '.animal'
      await page.locator(card).first().waitFor()
      await page.getByLabel('Close field guide').click()
      await page.waitForTimeout(700)
      const metrics = await page.evaluate(async (card) => {
        const input = document.querySelector('.field input')
        const observe = (selector, act) =>
          new Promise((resolve) => {
            const before = performance.now()
            const observer = new MutationObserver(() => {
              if (document.querySelector(selector)) {
                observer.disconnect()
                requestAnimationFrame(() => resolve(performance.now() - before))
              }
            })
            observer.observe(document.body, { subtree: true, childList: true, characterData: true })
            act()
          })
        const suggest = await observe('.results button', () => {
          input.value = 'mist'
          input.dispatchEvent(new Event('input', { bubbles: true }))
        })
        while (!document.querySelector('.results button')) await new Promise(requestAnimationFrame)
        const open = await observe(card, () => document.querySelector('.results button').click())
        const nav = performance.getEntriesByType('navigation')[0]
        return { requestStart:nav.requestStart, map: performance.getEntriesByName('california-map')[0].startTime, suggest, open }
      }, card)
      metrics.coldSuggest = coldSuggest
      times.push(metrics)
      console.log(width, i + 1, metrics)
    } finally {
      await page.close()
    }
  }
  for (const key of ['requestStart', 'map', 'coldSuggest', 'suggest', 'open']) {
    const sorted = times.map((v) => v[key]).sort((a, b) => a - b)
    console.log(width, height, key, 'p75 ms', Math.round(sorted[Math.ceil(0.75 * runs) - 1]))
  }
}
try {
  await measure(1280, 800)
  await measure(390, 844)
} finally {
  await browser.close()
}
