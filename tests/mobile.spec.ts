import { expect, test, type Locator } from '@playwright/test'

function terrainCoverage(canvas: Locator) {
  return canvas.evaluate((c: HTMLCanvasElement) => {
    const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    let opaque = 0
    for (let i = 3; i < data.length; i += 4) if (data[i] > 127) opaque++
    return opaque / (c.width * c.height)
  })
}

test('open a trail and recover a saved sighting on a touch screen', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route(/^https:\/\//, route => route.abort())
  await page.goto('/')
  const search = page.getByPlaceholder('Trails, species, cities or ZIPs')
  await search.fill('Mist Trail')
  await page.locator('.results button').first().tap()
  await expect(page.locator('h1')).toHaveText('Mist Trail')
  await expect(page.locator('.legend')).toContainText('ft contours')
  const canvas = page.locator('.diorama canvas')
  await expect(canvas).toBeInViewport()
  const coverage = () => terrainCoverage(canvas)
  await expect.poll(coverage).toBeGreaterThan(0.15)
  const initial = await coverage()
  await page.getByRole('button', { name: 'Zoom terrain in' }).tap()
  await expect.poll(coverage).toBeGreaterThan(initial + 0.1)
  await page.getByRole('button', { name: 'Zoom terrain out' }).tap()
  await expect.poll(coverage).toBeCloseTo(initial, 2)
  await page.getByRole('button', { name: 'Zoom terrain in' }).tap()
  await expect.poll(coverage).toBeGreaterThan(initial + 0.1)
  await page.getByRole('button', { name: 'Reset terrain view' }).tap()
  await expect.poll(coverage).toBeCloseTo(initial, 2)
  await page.locator('.animal').first().tap()
  await page.getByText('Spotted it!').tap()
  await expect(page.getByText('Sighting saved.')).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: /Life list/ }).tap()
  await expect(page.getByText('Mist Trail', { exact: false }).last()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Remove' })).toHaveCount(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('one finger orbits the terrain and two fingers pinch to zoom', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Multi-touch input uses the Chromium DevTools Protocol')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route(/^https:\/\//, route => route.abort())
  await page.goto('/')
  await page.getByPlaceholder('Trails, species, cities or ZIPs').fill('Mist Trail')
  await page.locator('.results button').first().tap()
  await expect(page.locator('.legend')).toContainText('ft contours')
  const canvas = page.locator('.diorama canvas')
  const coverage = () => terrainCoverage(canvas)
  await expect.poll(coverage).toBeGreaterThan(0.15)
  const original = await coverage()
  const box = (await canvas.boundingBox())!
  const x = box.x + box.width / 2, y = box.y + box.height / 2
  const session = await page.context().newCDPSession(page)
  const compass = page.getByRole('button', { name: 'Reset terrain view' })
  const rotation = () => compass.locator('svg').evaluate(el => {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(el).transform)
    return Math.atan2(matrix.b, matrix.a)
  })
  const initialRotation = await rotation()

  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + 40 }] })
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect.poll(async () => Math.abs((await coverage()) - original)).toBeGreaterThan(0.02)
  expect(await rotation()).toBe(initialRotation)

  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 40, y }] })
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect.poll(rotation).toBeLessThan(initialRotation)
  await compass.press('Enter')
  await expect.poll(coverage).toBeCloseTo(original, 2)

  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ id: 1, x: x - 45, y }, { id: 2, x: x + 45, y }],
  })
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ id: 1, x: x - 75, y }, { id: 2, x: x + 75, y }],
  })
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect.poll(coverage).toBeGreaterThan(original + 0.1)
  await compass.press('Enter')
  await expect.poll(coverage).toBeCloseTo(original, 2)
})
