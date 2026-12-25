import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import type { Point, Trail } from '../src/model'
import { hikePath, makeRoute, meters, metersPerDegree, pointAt } from '../src/on-trail/route'

// A simulated walk: the page gets a stand-in for the phone's GPS and a clock
// the test moves, so ten minutes on the trail take a few seconds.

const release = JSON.parse(readFileSync('public/data/current.json', 'utf8')).release
const trails: Record<string, Trail> = JSON.parse(readFileSync(`public/data/${release}/trail-0.json`, 'utf8'))
const trail = Object.values(trails).find((item) => item.name === 'Golden Canyon Trail')!
const route = makeRoute(hikePath(trail.lines)!, 'out-back', false)
const morning = new Date('2026-12-20T17:00:00Z')

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\//, (request) => request.abort())
  await page.clock.install({ time: morning })
  await page.addInitScript(() => {
    const watchers = new Map<number, PositionCallback>()
    let id = 0
    Object.defineProperty(navigator, 'geolocation', { value: {
      watchPosition: (found: PositionCallback) => (watchers.set(++id, found), id),
      clearWatch: (watch: number) => watchers.delete(watch),
    } })
    Object.assign(window, {
      watching: () => watchers.size,
      moveTo: ([longitude, latitude]: [number, number], accuracy = 6) => watchers.forEach((found) =>
        found({ coords: { longitude, latitude, accuracy, altitude: null }, timestamp: Date.now() } as GeolocationPosition)),
    })
  })
})

const moveTo = (page: Page, point: Point, accuracy = 6) =>
  page.evaluate(([to, within]) => (window as unknown as { moveTo: (point: Point, accuracy: number) => void }).moveTo(to, within),
    [point, accuracy] as const)
/** Walks between two distances along the route, in 14 m steps ten seconds apart. */
async function walk(page: Page, from: number, to: number) {
  for (let s = from; s <= to; s += 14) {
    await page.clock.fastForward(10_000)
    await moveTo(page, pointAt(route, s))
  }
}
const stat = (page: Page, name: string) =>
  page.locator('.hike-stats div', { has: page.getByText(name, { exact: true }) }).locator('dd')
const number = async (page: Page, name: string) => parseFloat(await stat(page, name).innerText())
// The field guide stays behind the dialog, inert but still in the page.
const dialog = (page: Page) => page.getByRole('dialog', { name: 'On trail' })
const banner = (page: Page) => page.locator('.banner')

async function openPlan(page: Page) {
  await page.goto('/trail/' + trail.id)
  await page.getByRole('button', { name: 'Start hike' }).click()
  await expect(dialog(page)).toBeVisible()
}
async function startHike(page: Page) {
  await openPlan(page)
  await moveTo(page, pointAt(route, 0))
  await dialog(page).getByRole('button', { name: 'Start hike' }).click()
  await expect(page.getByText('Recording', { exact: true })).toBeVisible()
}

test('a hike starts from the position the plan already has', async ({ page }) => {
  await startHike(page)
  await expect(banner(page)).not.toContainText('Looking for GPS')
})

test('a rough location is shown as an area, not a place', async ({ page }) => {
  await openPlan(page)
  const [lng, lat] = pointAt(route, route.length / 2), [mx] = metersPerDegree(lat)
  // A mile and a half away, and good to two: the hiker could be at either end or on the trail.
  await moveTo(page, [lng + 2400 / mx, lat], 3200)
  await expect(dialog(page).getByText('Your device gave only a rough location, good to about 2.0 mi.')).toBeVisible()
  await expect(dialog(page).getByRole('img', { name: 'You are somewhere in this circle' })).toBeAttached()
  await expect(dialog(page).getByRole('img', { name: 'You are here' })).toHaveCount(0)
  await expect(dialog(page).getByText(/from this trail/)).toHaveCount(0)
  await expect(dialog(page).getByRole('button', { name: 'Save parking spot' })).toHaveCount(0)
  await page.clock.fastForward(11_000)
  await expect(dialog(page).getByText(/Precise Location|Use precise location|on your phone/)).toBeVisible()
  // Far enough away that even a rough position settles it.
  await moveTo(page, [lng + 16_000 / mx, lat], 3200)
  await expect(dialog(page).getByText(/You’re about \d+\.\d mi from this trail/)).toBeVisible()

  await moveTo(page, pointAt(route, 0))
  await expect(dialog(page).getByText(/rough location/)).toHaveCount(0)
  const dot = dialog(page).getByRole('img', { name: 'You are here' })
  await expect(dot).toBeAttached()
  await expect(dialog(page).getByRole('button', { name: 'Save parking spot' })).toBeVisible()
})

test('only a good position chooses which end the walk begins at', async ({ page }) => {
  await openPlan(page)
  await page.getByRole('button', { name: 'One way' }).click()
  // One way, the climb tells the two directions apart.
  const climb = stat(page, 'Climb')
  await expect(climb).toHaveText(/\d/)
  const planned = await climb.innerText(), ends = [pointAt(route, 0), pointAt(route, route.length / 2)]
  for (const end of ends) {
    await moveTo(page, end, 1600)
    await expect(dialog(page).getByText(/rough location/)).toBeVisible()
    await expect(climb).toHaveText(planned)
  }
  const chosen = new Set<string>()
  for (const end of ends) {
    await moveTo(page, end)
    await expect(dialog(page).getByText(/rough location/)).toHaveCount(0)
    chosen.add(await climb.innerText())
  }
  expect(chosen.size).toBe(2)
})

test('a hike is planned, recorded, paused, finished and kept', async ({ page }) => {
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(error.message))
  await openPlan(page)
  await expect(dialog(page).getByRole('heading', { level: 1 })).toBeFocused()
  const outAndBack = await number(page, 'Distance')
  expect(outAndBack).toBeCloseTo(route.length / 1609.344, 1)
  await page.getByRole('button', { name: 'One way' }).click()
  expect(await number(page, 'Distance')).toBeCloseTo(outAndBack / 2, 1)
  await page.getByRole('button', { name: 'Out and back' }).click()
  await expect(page.getByRole('img', { name: /elevation/i })).toBeVisible()

  await moveTo(page, pointAt(route, 0))
  await dialog(page).getByRole('button', { name: 'Start hike' }).click()
  await walk(page, 0, 420)
  expect(await number(page, 'Distance')).toBeCloseTo(420 / 1609.344, 1)
  expect(await number(page, 'Left')).toBeCloseTo((route.length - 420) / 1609.344, 1)
  expect(await number(page, 'Climbed')).toBeGreaterThan(10)
  await expect(stat(page, 'Moving time')).toHaveText(/^0:0[45]:\d\d$/)
  await expect(page.getByText(/turn around by \d+:\d\d/)).toBeVisible()

  await dialog(page).getByRole('button', { name: 'Mark', exact: true }).click()
  await expect(page.getByText('Spot marked.')).toBeVisible()
  await page.locator('input[capture]').setInputFiles({
    name: 'view.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
  })
  await expect(page.getByText('Photo added.')).toBeVisible()

  await dialog(page).getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(page.getByText('Paused', { exact: true })).toBeVisible()
  const paused = await number(page, 'Distance')
  await walk(page, 434, 520)
  expect(await number(page, 'Distance')).toBe(paused)
  await dialog(page).getByRole('button', { name: 'Resume', exact: true }).click()
  await walk(page, 534, 700)
  expect(await number(page, 'Distance')).toBeCloseTo((420 + 166) / 1609.344, 1)

  await dialog(page).getByRole('button', { name: 'Finish', exact: true }).click()
  await page.getByRole('button', { name: 'Finish and save' }).click()
  await expect(page.getByText('Hike saved on this device.')).toBeVisible()
  await expect(page.getByAltText('From this hike')).toBeVisible()
  await page.getByLabel('Name').fill('Morning in the canyon')
  await page.getByLabel('Notes').fill('Warm rock')
  await page.getByLabel('Notes').blur()
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible()
  const file = page.waitForEvent('download')
  await page.getByRole('button', { name: 'GPX' }).click()
  const gpx = readFileSync(await (await file).path(), 'utf8')
  expect(gpx).toContain('Morning in the canyon')
  expect(gpx.match(/<trkseg>/g)).toHaveLength(2)

  await page.getByRole('button', { name: 'Done' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await page.goto('/hikes')
  await page.getByRole('button', { name: /Morning in the canyon/ }).click()
  await expect(page.getByLabel('Notes')).toHaveValue('Warm rock')
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('button', { name: 'Delete for good' }).click()
  await expect(page.getByText(/record your first one/)).toBeVisible()
  expect(problems).toEqual([])
})

test('leaving the trail warns, can be muted, and arms again on the way back', async ({ page }) => {
  await startHike(page)
  await walk(page, 0, 280)
  const [lng, lat] = pointAt(route, 280), [mx] = metersPerDegree(lat)
  // Step away in whichever direction leaves every part of the trail.
  const away = (distance: number): Point => {
    const sides: Point[] = [[lng + distance / mx, lat], [lng - distance / mx, lat]]
    const clear = (point: Point) => Math.min(...trail.lines.flat().map((other) => meters(point, other)))
    return clear(sides[0]) > clear(sides[1]) ? sides[0] : sides[1]
  }
  const stray = async () => {
    for (const distance of [40, 80, 120, 120, 120]) {
      await page.clock.fastForward(20_000)
      await moveTo(page, away(distance))
    }
  }
  await stray()
  await expect(page.getByRole('alert')).toContainText('You’re off the trail')
  await expect(banner(page)).toContainText(/ft (N|NE|E|SE|S|SW|W|NW)/)
  await dialog(page).getByRole('button', { name: 'Mute', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(banner(page)).toContainText('You’re off the trail')
  await walk(page, 280, 322)
  await expect(banner(page)).not.toContainText('off the trail')
  await stray()
  await expect(page.getByRole('alert')).toContainText('You’re off the trail')
})

test('recording goes on behind the field guide and survives a reload', async ({ page }) => {
  await startHike(page)
  await walk(page, 0, 140)
  await page.goBack()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Return to hike' })).toHaveCount(2)
  await walk(page, 154, 280)
  await expect(page.locator('.dock')).toContainText('0.17 mi')
  await page.locator('.dock').click()
  expect(await number(page, 'Distance')).toBeCloseTo(280 / 1609.344, 1)

  // Long enough for the ten-second save.
  await page.clock.fastForward(11_000)
  await moveTo(page, pointAt(route, 294))
  await page.reload()
  const unfinished = page.getByRole('region', { name: 'Unfinished hike' })
  await expect(unfinished).toContainText('Golden Canyon Trail')
  await unfinished.getByRole('button', { name: 'Resume' }).click()
  await expect(page.getByText('Recording', { exact: true })).toBeVisible()
  await walk(page, 308, 420)
  expect(await number(page, 'Distance')).toBeCloseTo(420 / 1609.344, 1)

  await page.reload()
  await unfinished.getByRole('button', { name: 'Finish' }).click()
  await expect(unfinished).toHaveCount(0)
  await page.goto('/hikes')
  await expect(page.getByText(/1 hike ·/)).toBeVisible()
})

test('pocket mode ignores taps until it is held', async ({ page }) => {
  await startHike(page)
  await dialog(page).getByRole('button', { name: 'Pocket', exact: true }).click()
  const unlock = page.getByRole('button', { name: 'Hold to unlock' })
  await unlock.click()
  await page.keyboard.press('Escape')
  await expect(unlock).toBeVisible()
  const box = (await unlock.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.clock.runFor(1000)
  await page.mouse.up()
  await expect(unlock).toHaveCount(0)
})

test('a sighting made on the trail joins the life list and the hike', async ({ page }) => {
  // This trail has reports of its own to suggest.
  const lively = Object.values(trails).find((item) => item.rows.length > 5)!
  await page.goto('/trail/' + lively.id)
  await page.getByRole('button', { name: 'Start hike' }).click()
  await moveTo(page, lively.lines[0][0])
  await dialog(page).getByRole('button', { name: 'Start hike' }).click()
  await expect(page.getByText('Recording', { exact: true })).toBeVisible()
  await moveTo(page, lively.lines[0][0])
  // Wide screens show the details without a tap.
  const more = dialog(page).getByRole('button', { name: 'More', exact: true })
  if (await more.isVisible()) await more.click()
  await expect(page.getByRole('heading', { name: 'Likely here now' })).toBeVisible()
  await expect(page.getByText(/From past reports, not live sightings/)).toBeVisible()
  await page.getByRole('button', { name: 'Spotted it' }).first().click()
  await expect(page.getByText(/added to your life list/)).toBeVisible()
  await page.getByRole('button', { name: /Back to the field guide/ }).click()
  await page.goto('/life')
  await expect(page.getByText('1 species · 1 sighting')).toBeVisible()
})

test('a drive is planned, picked up on arrival, and leads back to the car', async ({ page, context }) => {
  await page.goto('/trail/' + trail.id)
  await page.getByRole('button', { name: 'Drive there' }).click()
  const panel = page.getByRole('region', { name: 'Drive there' })
  await expect(panel).toContainText(/Saved for offline/, { timeout: 30_000 })
  const link = panel.getByRole('link', { name: 'Google Maps' })
  const to = new URL((await link.getAttribute('href'))!).searchParams.get('destination')!.split(',').map(Number)
  const start: Point = [to[1], to[0]]
  expect(Math.min(...trail.lines.flat().map((point) => meters(point, start)))).toBeLessThan(800)
  // Stay on the page instead of opening the maps app.
  await link.evaluate((anchor) => anchor.addEventListener('click', (event) => event.preventDefault()))
  await link.click()
  const bar = page.getByRole('region', { name: 'Next hike' })
  await expect(bar).toContainText('Ready to start')

  // Back at the trailhead with no signal, after the phone dropped the page.
  await page.evaluate(() => navigator.serviceWorker.ready)
  await context.setOffline(true)
  await page.goto('/')
  await expect(bar).toContainText(trail.name)
  await bar.getByRole('button', { name: 'Start hike' }).click()
  await expect(dialog(page)).toBeVisible()
  await moveTo(page, [route.points[0][0] + 0.5, route.points[0][1]])
  await expect(dialog(page).getByText(/You’re \d+\.\d mi from this trail/)).toBeVisible()
  await expect(dialog(page).getByRole('link', { name: 'Directions' })).toBeVisible()
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(dialog(page)).toHaveCount(0)
  // Location is allowed now, so the bar keeps its own watch.
  await expect.poll(() => page.evaluate(() => (window as unknown as { watching: () => number }).watching())).toBe(1)
  await moveTo(page, [route.points[0][0] + 0.02, route.points[0][1]])
  await expect(bar).toContainText('mi away')
  await expect(bar.getByRole('link', { name: 'Directions' })).toBeVisible()
  await moveTo(page, pointAt(route, 0))
  await expect(bar).toContainText('You’re here')
  await bar.getByRole('button', { name: 'Start hike' }).click()
  await expect(dialog(page)).toBeVisible()

  await moveTo(page, pointAt(route, 0))
  await dialog(page).getByRole('button', { name: 'Save parking spot' }).click()
  await expect(dialog(page).getByText(/Parking spot saved at/)).toBeVisible()
  await dialog(page).getByRole('button', { name: 'Start hike' }).click()
  await expect(page.getByText('Recording', { exact: true })).toBeVisible()
  await walk(page, 0, 420)
  const more = dialog(page).getByRole('button', { name: 'More', exact: true })
  if (await more.isVisible()) await more.click()
  await expect(dialog(page).getByText(/Your car is .+ (N|NE|E|SE|S|SW|W|NW)$/)).toBeVisible()
  await dialog(page).getByRole('button', { name: 'Finish', exact: true }).click()
  await page.getByRole('button', { name: 'Finish and save' }).click()
  await expect(page.getByRole('link', { name: 'Walk there' })).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(bar).toHaveCount(0)
})

test('a planned drive can be dropped', async ({ page }) => {
  await page.goto('/trail/' + trail.id)
  await page.getByRole('button', { name: 'Drive there' }).click()
  const link = page.getByRole('region', { name: 'Drive there' }).getByRole('link', { name: 'Google Maps' })
  await link.evaluate((anchor) => anchor.addEventListener('click', (event) => event.preventDefault()))
  await link.click()
  const bar = page.getByRole('region', { name: 'Next hike' })
  await bar.getByRole('button', { name: /^Remove/ }).click()
  await expect(bar).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Drive there' })).toBeVisible()
  await expect(bar).toHaveCount(0)
})

test('a saved trail opens and records with no connection', async ({ page, context }) => {
  await openPlan(page)
  await page.getByRole('button', { name: 'Save for offline' }).click()
  // Chrome blocks the map host here and saves without the map; WebKit's service worker still reaches it.
  await expect(page.getByText(/Saved for offline(?:, without the map)? ·/)).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await page.evaluate(() => navigator.serviceWorker.ready)
  await context.setOffline(true)
  await page.goto('/')
  await page.getByRole('button', { name: /Golden Canyon Trail/ }).first().click()
  await page.getByRole('button', { name: 'Start hike' }).click()
  await moveTo(page, pointAt(route, 0))
  await dialog(page).getByRole('button', { name: 'Start hike' }).click()
  await walk(page, 0, 140)
  expect(await number(page, 'Distance')).toBeCloseTo(140 / 1609.344, 1)
})
