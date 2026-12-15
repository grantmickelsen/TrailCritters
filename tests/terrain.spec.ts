import { test, expect } from '@playwright/test'
import { secondaryLayers } from '../src/features'

test.use({ serviceWorkers: 'block' })

test.beforeEach(async ({ page }) => {
  // Pixel comparisons must have identical weather, imagery and animation state.
  // Use a regular expression: the glob 'https://**' matches only URLs that end
  // in '/', so real satellite tiles got through and, when they arrived after
  // the first snapshot, repainted the model mid-comparison.
  await page.route(/^https:\/\//, (route) => route.abort())
})

test('search flies to ranked trails and opens a rotatable, isolated model', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-06-21T17:00Z'))
  await page.goto('/')
  const input = page.getByPlaceholder('Trails, species, cities or ZIPs')
  await input.fill('Callipepla')
  await page.locator('.results button').first().click()
  await expect(page.locator('.critter')).toHaveAttribute('data-kind', 'quail')
  await expect(page.locator('.critter svg')).toBeVisible()
  await expect(page.locator('.critter')).toHaveCount(0)
  await page.locator('.ranked').first().click()
  await expect(page.locator('.critter')).toHaveAttribute('data-kind', 'quail')
  const canvas = page.locator('.diorama canvas')
  await expect(canvas).toBeVisible()
  await expect(page.locator('.legend')).toContainText('ft contours')
  await expect(page.locator('.pin')).toHaveCount(0)
  await expect(page.locator('.critter')).toHaveCount(0)
  // Freeze water while comparing the same camera angle pixel for pixel.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  await page.evaluate(() => document.fonts.ready.then(() => true))
  const pixels = () => canvas.evaluate((c: HTMLCanvasElement) => {
    const thumbnail = document.createElement('canvas')
    thumbnail.width = thumbnail.height = 64
    const ctx = thumbnail.getContext('2d')!
    ctx.drawImage(c, 0, 0, 64, 64)
    return Array.from(ctx.getImageData(0, 0, 64, 64).data)
  })
  const initial = await pixels()
  const difference = async () => (await pixels()).reduce((sum, v, i) =>
    sum + Math.abs(v - initial[i]), 0) / initial.length
  const compass = page.getByLabel('Reset terrain view')
  const rotation = () => compass.locator('svg').evaluate(el => {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(el).transform)
    return Math.atan2(matrix.b, matrix.a)
  })
  const north = await rotation()
  await page.getByLabel('Rotate terrain left').click()
  await expect.poll(difference).toBeGreaterThan(2)
  await compass.click()
  await expect.poll(rotation).toBe(north)
  await expect.poll(difference).toBeLessThan(0.5)

  const box = (await canvas.boundingBox())!
  const x = box.x + box.width / 2, y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + box.height / 5, { steps: 4 })
  await page.mouse.up()
  await expect.poll(difference).toBeGreaterThan(2)
  expect(await rotation()).toBe(north)
  await page.mouse.down()
  await page.mouse.move(x + box.width / 8, y + box.height / 5, { steps: 4 })
  await page.mouse.up()
  await expect.poll(rotation).toBeLessThan(north)
  await compass.click()
  await expect.poll(difference).toBeLessThan(0.5)

  const coverage = async () => (await pixels()).filter((v, i) => i % 4 === 3 && v > 127).length
  const initialCoverage = await coverage()
  await page.mouse.move(x, y)
  await page.mouse.wheel(0, -120)
  await expect.poll(coverage).toBeGreaterThan(initialCoverage)
  await page.mouse.wheel(0, 120)
  await expect.poll(difference).toBeLessThan(0.5)

  await page.getByLabel('Show map', { exact: true }).click()
  await expect(canvas).toHaveCount(0)
  await expect(page.getByLabel('Zoom in')).toBeVisible()
  await page.getByLabel('Show 3D terrain').click()
  await expect(canvas).toBeVisible()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await input.fill('Mist Trail')
  await page.locator('.results button').first().click()
  await expect(page.locator('.critter')).toHaveAttribute('data-kind', 'trail')
  await expect(page.locator('h1')).toHaveText('Mist Trail')
})

test('currents and open water animate independently and respect reduced motion', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-06-21T17:00Z'))
  // Weather and satellite updates can repaint the canvas during a pixel comparison.
  await page.route(/^https:\/\//, (route) => route.abort())
  await page.goto('/')
  const canvas = page.locator('.diorama canvas')
  const changes = () =>
    canvas.evaluate(async (c: HTMLCanvasElement) => {
      const before = c.toDataURL()
      await new Promise((resolve) => setTimeout(resolve, 240))
      return before !== c.toDataURL()
    })
  // Congress has stream lines only. Torrey Pines has coastal water only.
  for (const trail of ['Congress Trail', 'Torrey Pines Beach Trail', 'Hidden Valley Nature Trail']) {
    await page.getByPlaceholder('Trails, species, cities or ZIPs').fill(trail)
    await page.locator('.results button').first().click()
    await expect(page.getByRole('heading', { name: trail }).first()).toBeVisible()
    await expect(page.locator('.legend')).toContainText('ft contours')
    await expect(page.locator('.critter')).toHaveCount(0)
    await expect(canvas).toHaveAttribute('title', /Sun bearing .*elevation/)
    expect(await changes()).toBe(trail !== 'Hidden Valley Nature Trail')
    if (trail === 'Congress Trail') {
      await page.getByText('Scene data', { exact: true }).click()
      const pause = page.getByRole('checkbox', { name: 'Pause terrain animation' })
      await pause.check()
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)))
      expect(await changes()).toBe(false)
      await pause.uncheck()
      await page.getByText('Scene data', { exact: true }).click()
    }
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    expect(await changes()).toBe(false)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
  }
  await page.clock.setFixedTime(new Date('2026-06-22T07:00Z'))
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(canvas).toHaveAttribute('title', 'Sun below the horizon')
  await expect(page.locator('.controls circle')).toHaveCount(0)
})

test('fresh wind animates dry-land vegetation, then calms when conditions refresh', async ({ page }) => {
  test.skip(!secondaryLayers, 'Live weather is a secondary layer, off in src/features.ts')
  let time = Date.parse('2026-06-21T17:00Z'),
    speed = 29
  await page.clock.setFixedTime(new Date(time))
  await page.route('https://api.open-meteo.com/**', (route) => {
    const hour = Math.floor(time / 3600000) * 3600
    return route.fulfill({
      json: {
        current: {
          time: time / 1000,
          temperature_2m: 22,
          cloud_cover: 0,
          precipitation: 0,
          wind_speed_10m: speed,
          wind_gusts_10m: speed * 1.5,
          wind_direction_10m: 270,
        },
        hourly: {
          time: Array.from({ length: 168 }, (_, i) => hour - i * 3600),
          precipitation: Array(168).fill(0),
        },
      },
    })
  })
  await page.goto('/')
  await page.getByPlaceholder('Trails, species, cities or ZIPs').fill('Hidden Valley Nature Trail')
  await page.locator('.results button').first().click()
  await expect(page.locator('.legend')).toContainText('contours')
  await expect(page.locator('.critter')).toHaveCount(0)
  await expect(page.getByText(/29 km\/h wind from W/)).toBeVisible()
  await page.locator('.diorama summary').click()
  await expect(page.locator('.diorama details')).toContainText('Gusts 44 km/h')
  const motion = () =>
    page.locator('.diorama canvas').evaluate(async (c: HTMLCanvasElement) => {
      const before = c.toDataURL()
      await new Promise((resolve) => setTimeout(resolve, 270))
      return before !== c.toDataURL()
    })
  await expect.poll(motion).toBe(true)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(motion).toBe(false)
  speed = 0
  time += 31 * 60000
  await page.clock.setFixedTime(new Date(time))
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(page.locator('.diorama details')).toContainText('Gusts 0 km/h')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect.poll(motion).toBe(false)
})

test('weather, greenness, snow and vegetation layers stay hidden by default', async ({ page }) => {
  test.skip(secondaryLayers, 'Secondary layers are switched on in src/features.ts')
  const requested: string[] = []
  page.on('request', (request) => {
    if (/open-meteo\.com|gibs\.earthdata\.nasa\.gov|\/vegetation\//.test(request.url())) requested.push(request.url())
  })
  await page.goto('/')
  await page.getByPlaceholder('Trails, species, cities or ZIPs').fill('Mist Trail')
  await page.locator('.results button').first().click()
  await expect(page.getByRole('heading', { name: 'Mist Trail', level: 1 })).toBeVisible()
  await expect(page.locator('.legend')).toContainText('ft contours')
  await expect(page.getByText(/Weather unavailable|Checking weather|Live weather turned off|km\/h wind/)).toHaveCount(0)
  await page.getByText('Scene data', { exact: true }).click()
  await expect(page.locator('.diorama details div')).toContainText('WorldCover 2021 · Seasonal colors')
  await expect(page.locator('.diorama details div')).not.toContainText(/greenness|snow index|Weather model|LANDFIRE/)
  await page.locator('.animal').first().click()
  await expect(page.getByRole('heading', { name: 'Seasonal records' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Weather · group rule' })).toHaveCount(0)
  expect(requested).toEqual([])
})

test('reduced motion, phone sheet, and a missing terrain pack', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/terrain/**', (r) => r.abort())
  await page.goto('/')
  await page.getByPlaceholder('Trails, species, cities or ZIPs').fill('Mist Trail')
  await expect(page.locator('.results button')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(page.locator('.critter')).toHaveCount(0)
  await expect(page.locator('.legend')).toHaveText('Elevation unavailable')
  await expect(page.locator('.diorama canvas')).toBeInViewport({ ratio: 0.95 })
  await expect(page.getByRole('heading', { name: 'Mist Trail' })).toBeInViewport()
  await expect(page.locator('.handle .active')).toHaveAttribute('aria-label', 'Half height')
})
