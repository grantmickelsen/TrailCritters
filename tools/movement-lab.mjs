import { chromium } from '@playwright/test'
import { writeFileSync, mkdirSync } from 'node:fs'

const browser = await chromium.launch({
  channel: process.env.CI ? undefined : 'chrome',
  args: ['--enable-unsafe-swiftshader'],
})
const base = process.env.LAB_URL || 'http://localhost:4173'
const runs = Number(process.env.RUNS || 20)
mkdirSync('.work', { recursive: true })
try {
  for (const [width, height] of [
    [1280, 800],
    [390, 844],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
    })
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
    let weatherCalls = 0
    page.on('request', (r) => {
      if (r.url().includes('open-meteo.com')) weatherCalls++
    })
    await page.goto(base + '/?lab=1', { waitUntil: 'domcontentloaded' })
    await page.locator('.maplibregl-canvas').waitFor()
    await page.getByPlaceholder('Trails, species, cities or ZIPs').fill('California Quail')
    await page.locator('.results button').first().click()
    await page.locator('.ranked').first().waitFor()
    await page.waitForTimeout(1000)
    const times = []
    const x = width > 768 ? 510 : 83,
      y = width > 768 ? 540 : 335
    for (let i = 0; i < runs; i++) {
      await page.evaluate(() => performance.clearMarks())
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + (i % 2 ? -12 : 12), y, { steps: 3 })
      await page.waitForTimeout(210)
      await page.mouse.up()
      await page
        .waitForFunction(
          () => {
            const at = performance.getEntriesByName('trailcritters-moveend').at(-1)
            return (
              at &&
              performance
                .getEntriesByName('trailcritters-ranked')
                .some((e) => e.startTime > at.startTime)
            )
          },
          null,
          { timeout: 5000 },
        )
        .catch(async (err) => {
          console.log(
            width,
            i,
            await page.evaluate(
              ([x, y]) => [
                document.elementFromPoint(x, y)?.outerHTML.slice(0, 120),
                performance.getEntriesByType('mark').map((m) => m.name),
                document.querySelector('h1')?.innerText,
              ],
              [x, y],
            ),
          )
          throw err
        })
      times.push(
        await page.evaluate(() => {
          const at = performance.getEntriesByName('trailcritters-moveend').at(-1).startTime
          return (
            performance.getEntriesByName('trailcritters-ranked').find((e) => e.startTime > at)
              .startTime - at
          )
        }),
      )
    }
    await page.mouse.move(x, y)
    await page.mouse.down()
    const recording = page.evaluate(async () => {
      const frames = []
      const list = document.querySelector('main')
      const start = performance.now()
      let previous = start
      await new Promise((resolve) => {
        function next(now) {
          if (now > previous) frames.push(now - previous)
          previous = now
          list.scrollTop =
            ((list.scrollHeight - list.clientHeight) *
              (1 + Math.sin(((now - start) * Math.PI) / 1250))) /
            2
          if (now - start >= 5000) resolve()
          else requestAnimationFrame(next)
        }
        requestAnimationFrame(next)
      })
      return frames
    })
    const began = Date.now()
    while (Date.now() - began < 5000) {
      await page.mouse.move(x + Math.sin(((Date.now() - began) * Math.PI) / 1250) * 75, y)
      await page.waitForTimeout(12)
    }
    await page.mouse.up()
    const trace = await recording
    const renderer = await page.locator('.maplibregl-canvas').evaluate(canvas => {
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl')
      const ext = gl?.getExtension('WEBGL_debug_renderer_info')
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl?.getParameter(gl.RENDERER)
    })
    await page.goto('about:blank')
    const emptyFrames = await page.evaluate(() => new Promise(resolve => {
      let start, count = 0
      function next(now) {
        if (start === undefined) start = now
        else count++
        if (now - start >= 5000) resolve(count)
        else requestAnimationFrame(next)
      }
      requestAnimationFrame(next)
    }))
    const data = {
      chrome: browser.version(),
      width,
      height,
      weatherCalls,
      times,
      trace,
      renderer,
      emptyFrames,
      p75: [...times].sort((a, b) => a - b)[Math.ceil(times.length * 0.75) - 1],
      overBudget: trace.filter((f) => f > 16.7).length / trace.length,
    }
    writeFileSync('.work/movement-' + width + '.json', JSON.stringify(data))
    console.log(
      width,
      'rank p75 ms',
      Math.round(data.p75),
      'frames',
      trace.length,
      'over 16.7ms',
      data.overBudget,
      'weather calls',
      weatherCalls,
      'empty-page frames',
      emptyFrames,
      'renderer',
      renderer,
    )
    await page.close()
  }
} finally {
  await browser.close()
}
