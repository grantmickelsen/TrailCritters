import { test, expect } from '@playwright/test'
import { secondaryLayers } from '../src/features'

for (const unavailable of [false, true]) {
  test('cold trail guide ' + (unavailable ? 'recovers from a missing bundle' : 'uses its compact bundle'), async ({ page }) => {
    const shards: string[] = []
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname
      if (/\/data\/[^/]+\/(?:trail|species)-\d+\.json$/.test(path)) shards.push(path)
    })
    await page.route(/^https:\/\//, (route) => route.abort())
    await page.route('**/trail-guides-v2/**/guides-*.bin', route =>
      unavailable ? route.fulfill({ status: 404 }) : route.continue())
    await page.goto('/')
    await page.getByPlaceholder('Trails, species, cities or ZIPs').fill('Golden Canyon')
    const bundle = page.waitForResponse(response => response.url().includes('/trail-guides-v2/')
      && response.url().endsWith('.bin'))
    await page.locator('.results button').first().click()
    expect((await bundle).status()).toBe(unavailable ? 404 : 200)
    await expect(page.getByRole('heading', { name: 'Golden Canyon Trail', level: 1 })).toBeVisible()
    await expect(page.getByText('No eligible wildlife records yet.')).toBeVisible()
    const nearby = page.getByRole('region', { name: 'Reported nearby' })
    await nearby.getByRole('button', { name: /Bobcat/ }).click()
    await expect(page.getByText('Reported near Golden Canyon Trail')).toBeVisible()
    await expect(page.locator('.bars div')).toHaveCount(12)
    if (unavailable) expect(shards.length).toBeGreaterThan(0)
    else expect(shards).toEqual([])
  })
}

for (const width of [1280, 390])
  test('field guide and sightings at ' + width, async ({ page, context }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 800 })
    const problems: string[] = []
    page.on('pageerror', (e) => problems.push(e.message))
    let calls = 0
    await page.route('https://api.open-meteo.com/**', (r) => {
      calls++
      return r.fulfill({ status: 429 })
    })
    await page.goto('/')
    const search = page.getByPlaceholder('Trails, species, cities or ZIPs')
    await search.fill('   ríDGE ')
    await expect(page.locator('.results button')).toHaveCount(2)
    await search.fill('Callipepla')
    await page.locator('.results button').first().click()
    await expect(page.locator('h1')).toHaveText('California Quail')
    await expect(page.locator('.profile .art svg')).toBeVisible()
    await expect(page.locator('.ranked').first()).toBeVisible()
    expect(calls).toBe(0)
    await page.locator('.ranked').first().click()
    await expect(page.getByRole('heading', { name: 'Field guide' })).toBeVisible()
    if (secondaryLayers) await expect(page.getByText('Weather unavailable')).toBeVisible()
    else {
      await expect(page.getByText(/Weather unavailable|Checking weather/)).toHaveCount(0)
      expect(calls).toBe(0)
    }
    await page.getByText('Spotted it!').click()
    await expect(page.getByText('Sighting saved.')).toBeVisible()
    await page.getByRole('button', { name: 'Birds', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Reported on this trail' })
      .getByRole('button', { name: /California Quail/ }).locator('.report-count')).toHaveText('30 reports')
    await page.locator('.animal').filter({ hasText: 'California Quail' }).click()
    await expect(page.locator('.bars div')).toHaveCount(12)
    await page.getByText('Spotted it!').click()
    await page.getByText('Spotted it!').click()
    await expect(page.locator('.stamped')).toBeVisible()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(page.locator('.tabs .active')).toHaveText('Birds')
    await expect(page.locator('.animal').filter({ hasText: 'California Quail' })).toBeFocused()
    await page.getByRole('button', { name: /Life list/ }).click()
    await expect(page.getByText('Remove', { exact: true })).toHaveCount(1)
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByText('Export').click()])
    await page.getByText('Remove', { exact: true }).click()
    await page.getByText('Undo', { exact: true }).click()
    await page.locator('input[type=file]').setInputFiles(await file.path())
    await expect(page.getByText('0 added · 1 duplicate', { exact: true })).toBeVisible()
    await search.fill('golden canyon')
    await page.locator('.results button').first().click()
    await expect(page.getByText('No eligible wildlife records yet.')).toBeVisible()
    const nearby = page.getByRole('region', { name: 'Reported nearby' })
    await expect(nearby.locator('.report-count')).toHaveText(['26 reports', '1 report'])
    const nearbyBobcat = nearby.getByRole('button', { name: /Bobcat/ })
    await expect(nearbyBobcat).toBeVisible()
    await nearbyBobcat.click()
    await expect(page.getByText('Reported near Golden Canyon Trail')).toBeVisible()
    await expect(page.locator('.profile .art svg')).toBeVisible()
    await page.getByText('Spotted it!').click()
    await expect(page.getByText('Sighting saved.')).toBeVisible()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Reported on this trail' })
      .getByRole('button', { name: /Bobcat.*You spotted this/ })).toBeVisible()
    await search.fill('mist trail')
    await page.locator('.results button').first().click()
    await expect(page.locator('h1')).toHaveText('Mist Trail')
    const trailBobcat = page.getByRole('region', { name: 'Reported on this trail' }).getByRole('button', { name: /Bobcat/ })
    await expect(trailBobcat).toBeVisible()
    await expect(page.locator('.animal').first()).toBeVisible()
    await expect(page.locator('.legend')).toContainText('ft contours')
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
    await context.setOffline(true)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('heading', { name: 'Mist Trail', level: 1 })).toBeVisible()
    await page.goto('/')
    await page.locator('.trail-row').filter({ hasText: 'Mist Trail' }).click({ timeout: 7500 })
    await expect(page.locator('h1')).toHaveText('Mist Trail')
    await expect(page.locator('.outline')).toBeVisible()
    await expect(page.locator('.legend')).toContainText('ft contours')
    await expect(page.locator('.animal').first()).toBeVisible()
    expect(problems).toEqual([])
  })

test('the trail species list ranks animals by reports and keeps other life behind a filter', async ({ page }) => {
  await page.route(/^https:\/\//, (route) => route.abort())
  await page.goto('/')
  await page.getByPlaceholder('Trails, species, cities or ZIPs').fill('Mist Trail')
  await page.locator('.results button').first().click()
  await expect(page.getByRole('heading', { name: 'Mist Trail', level: 1 })).toBeVisible()
  const list = page.getByRole('region', { name: 'Reported on this trail' })
  await expect(page.locator('.tabs .active')).toHaveText('Animals')
  await expect(list.locator('.rank-head')).toHaveText(/Species\s*Reports/)
  await expect(list.locator('.animal strong')).toHaveText([
    'California Quail', 'Mule Deer', 'Western Fence Lizard', 'Steller’s Jay', 'Gray Fox',
    'Pacific Tree Frog', 'Acorn Woodpecker', 'Great Horned Owl', 'Bobcat',
  ])
  const counts = (await list.locator('.report-count').allTextContents()).map((text) => parseInt(text))
  expect(counts).toEqual([...counts].sort((a, b) => b - a))
  await expect(list.locator('.report-star, .badge')).toHaveCount(0)
  await expect(list.getByText('California Poppy')).toHaveCount(0)
  await list.getByRole('button', { name: 'Show 3 more: bugs, mushrooms, plants & lichens' }).click()
  await expect(page.locator('.tabs .active')).toHaveText('All')
  await expect(list.locator('.animal strong').nth(2)).toHaveText('California Poppy')
  await expect(list.locator('.animal')).toHaveCount(12)
  await page.getByRole('button', { name: 'Mushrooms', exact: true }).click()
  await expect(list.locator('.animal strong')).toHaveText(['Fly Agaric'])
  await list.locator('.animal').first().click()
  await expect(page.getByRole('heading', { name: 'Fly Agaric', level: 1 })).toBeVisible()
  await expect(page.getByText('Don’t eat a wild mushroom based on this app.')).toBeVisible()
  await page.goBack()
  await page.getByRole('button', { name: 'Plants & Lichens', exact: true }).click()
  await expect(list.locator('.animal strong')).toHaveText(['California Poppy'])
  await list.locator('.animal').first().click()
  await expect(page.getByRole('heading', { name: 'California Poppy', level: 1 })).toBeVisible()
  await expect(page.getByText('Don’t eat a wild mushroom')).toHaveCount(0)
  await expect(page.locator('.profile .scientific')).toHaveText('Eschscholzia californica')
})

test('a saved trail opens offline even when the cached catalog pointer is missing', async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route(/^https:\/\//, (route) => route.abort())
  await page.goto('/')
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller)
      await new Promise<void>((resolve) => navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }))
  })
  const search = page.getByRole('textbox', { name: 'Search trails, species, cities or ZIPs' })
  await search.fill('Mist Trail')
  await page.locator('.results button').first().click()
  await expect(page.locator('.legend')).toContainText('ft contours')
  await expect.poll(() => page.evaluate(async () => {
    const cache = await caches.open('trailcritters-metadata')
    return !!(await cache.match('/data/current.json'))
  })).toBe(true)
  await page.evaluate(async () => {
    const cache = await caches.open('trailcritters-metadata')
    await cache.delete('/data/current.json')
  })

  await context.setOffline(true)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: 'Saved trails' })).toBeVisible()
  await expect(page.locator('.trail-row').filter({ hasText: 'Mist Trail' })).toBeVisible()
  await search.fill('míST')
  await page.getByRole('button', { name: 'Mist Trail', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Mist Trail', level: 1 })).toBeVisible()
  await expect(page.locator('.legend')).toContainText('ft contours')
  await expect(page.getByRole('region', { name: 'Reported on this trail' })).toBeVisible()
})

test('out-of-view recovery with no forecast calls', async ({ page }) => {
  let requests = 0
  page.on('request', (req) => {
    if (req.url().includes('open-meteo')) requests++
  })
  await page.goto('/')
  await page.getByPlaceholder('Trails, species, cities or ZIPs').fill('bobcat')
  await page.locator('.results button').first().click()
  await expect(page.locator('.ranked')).toHaveCount(1)
  await page.mouse.move(760, 400)
  await page.mouse.down()
  await page.mouse.move(1120, 400, { steps: 10 })
  await page.mouse.up()
  await page.getByLabel('Zoom in').click()
  await expect(page.getByText('No trails with records here')).toBeVisible({ timeout: 9000 })
  await page.getByText('Show nearest trails').click()
  await expect(page.locator('.ranked')).toHaveCount(1)
  expect(requests).toBe(0)
})

test('cards remain usable with images, basemap, and device storage blocked', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', {
      get() {
        throw new DOMException('denied', 'SecurityError')
      },
    })
  })
  await page.route('**/*', (route) => {
    const request = route.request()
    return request.resourceType() === 'image' ||
      request.url().includes('openfreemap.org') ||
      request.url().includes('open-meteo.com')
      ? route.abort()
      : route.continue()
  })
  await page.goto('/')
  await page.getByPlaceholder('Trails, species, cities or ZIPs').fill('Mist Trail')
  await page.keyboard.press('ArrowDown')
  await page.locator('.results button').first().click()
  await page.locator('.animal').first().click()
  await page.getByText('Spotted it!').click()
  await expect(page.getByText(/Could not save/)).toBeVisible()
  await expect(page.locator('.stamped')).toHaveCount(0)
  await page.getByRole('button', { name: 'Life list' }).click()
  await expect(page.getByText(/save your first sighting/)).toBeVisible()
  await page.getByRole('button', { name: 'About the data' }).click()
  await expect(page.getByRole('heading', { name: 'About the data' })).toBeVisible()
})

test('a malformed import preserves previous entries and renders names as text', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Life list' }).click()
  const row = {
    speciesName: '<b>Deer</b>',
    trailName: 'Ridge Trail',
    localDate: '2024-02-29',
    speciesId: 'unknown',
    trailId: 'old',
  }
  const upload = (entries: (typeof row)[]) =>
    page.locator('input[type=file]').setInputFiles({
      name: 'sightings.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          format: 'trailcritters-life-list',
          version: 1,
          exportedAt: new Date().toISOString(),
          entries,
        }),
      ),
    })
  await upload([row])
  await expect(page.getByText('1 added · 0 duplicates')).toBeVisible()
  await upload([row])
  await expect(page.getByText('0 added · 1 duplicate', { exact: true })).toBeVisible()
  await upload([
    { ...row, speciesId: 'second' },
    { ...row, localDate: '2025-02-29' },
  ])
  await expect(page.getByText(/Invalid row indices 1/)).toBeVisible()
  await expect(page.getByText('<b>Deer</b>')).toHaveCount(1)
  await expect(page.getByText('Remove', { exact: true })).toHaveCount(1)
})

test('moving the map offers a search of the area, and Back returns to its list', async ({ page }) => {
  await page.route(/^https:\/\//, (route) => route.abort())
  await page.goto('/')
  const search = page.getByRole('button', { name: 'Search this area' })
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeEnabled()
  await expect(search).toHaveCount(0)
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await search.click()
  await expect(page.getByRole('heading', { name: 'Trails in this area', level: 1 })).toBeVisible()
  await expect(page).toHaveURL(/\/trails\/area\/-?\d+\.\d{4},/)
  await expect(search).toHaveCount(0)
  const first = page.locator('.explore .trail-row').first()
  await expect(first).toBeVisible()
  const name = (await first.locator('strong').textContent())!
  await first.click()
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('heading', { name: 'Trails in this area', level: 1 })).toBeVisible()
  await expect(page.locator('.explore .trail-row').first()).toContainText(name)
})
