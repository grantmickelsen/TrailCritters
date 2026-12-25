import { expect, test, type Page } from '@playwright/test'
import type { DiscoverIndex, HikeRow } from '../src/discover'

test.use({ serviceWorkers: 'block' })

// The sample release records every animal equally everywhere, so no hike stands
// out and the build writes no discovery map. This one leads its real trails.
const all = { '*': 'z'.repeat(12) }
const hike = (id: string, name: string, area: string, lon: number, lat: number, meters: number, animals: number[]): HikeRow =>
  [id, name, area, lon, lat, meters, 120, 11, 'Coast', animals]
const top = [
  hike('t-0', 'Mist Trail', 'Yosemite National Park', -119.5498, 37.726, 4318, [0, 60, 12, 1, 30, 4, 3, 25, 9]),
  hike('t-10', 'Rubicon Trail at Emerald Bay', 'Emerald Bay State Park', -120.1064, 38.9511, 5435, [1, 50, 9]),
  hike('t-13', 'Lost Coast Trail at Punta Gorda', 'Humboldt County', -124.3421, 40.2441, 5562, [0, 40, 20]),
  hike('t-14', 'Bumpass Hell Trail', 'Lassen Volcanic National Park', -121.4943, 40.4533, 5441, [2, 20, 9]),
  hike('t-3', 'Bear Valley Trail', 'Point Reyes National Seashore', -122.8013, 38.0132, 6545, [1, 80, 14, 0, 12, 3]),
  hike('t-7', 'Congress Trail', 'Sequoia National Park', -118.7504, 36.5734, 2989, [2, 33, 5]),
  hike('t-9', 'Eaton Canyon Trail', 'Los Angeles County', -118.099, 34.185, 3292, [1, 44, 6]),
]
const index: DiscoverIndex = {
  species: [['s-1', 'Mule Deer', 'Mammals', 'deer', '', all], ['s-2', "Steller's Jay", 'Birds', 'jay', '', all],
    ['s-3', 'Western Fence Lizard', 'Reptiles', 'lizard', '', all],
    ['s-5', 'Fly Agaric', 'Mushrooms', 'fungus', '', all]],
  cells: [...new Set(top.map((row) => Math.floor(row[3]) + '_' + Math.floor(row[4])))],
  top,
}
const phone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768
const badges = (page: Page) => page.locator('.hike-badge')

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\//, (route) => route.abort())
  await page.route('**/data/current.json', async (route) => {
    const pointer = await (await route.fetch()).json()
    await route.fulfill({ json: { ...pointer, discover: `/discover-v1/${pointer.release}/0123456789ab` } })
  })
  await page.route('**/discover-v1/**', (route) => {
    const cell = /cell-(.+)\.json$/.exec(route.request().url())?.[1]
    return route.fulfill({ json: cell ? top.filter((row) => Math.floor(row[3]) + '_' + Math.floor(row[4]) === cell) : index })
  })
  await page.goto('/')
  await expect(badges(page).first()).toBeVisible()
})

test('the home page lists the hikes on the map with their animals, and a row opens its trail', async ({ page }) => {
  await expect(page.getByRole('heading', { name: 'Day hikes across California', level: 1 })).toBeVisible()
  const row = page.locator('.discover-list .trail-row').first()
  await expect(row).toContainText(/reporting visits/)
  await expect(row).toContainText(/\d mi/)
  const name = (await row.locator('strong').textContent())!
  await row.click()
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
  await expect(badges(page)).toHaveCount(0)
})

test('animal filters change the list and the map together', async ({ page }) => {
  const group = page.getByRole('group', { name: 'Wildlife', exact: true })
  await group.getByRole('button', { name: 'Mammals' }).click()
  await expect(group.getByRole('button', { name: 'Mammals' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.discover-list .critter-disc.tone-birds')).toHaveCount(0)
  await expect(page.locator('.discover-list .critter-disc.tone-mammals').first()).toBeVisible()
  await expect(page.locator('.hike-badge.tone-birds')).toHaveCount(0)
})

test('mushrooms have a filter of their own and never lead among the animals', async ({ page }) => {
  await expect(page.locator('.discover-list .critter-disc.tone-mushrooms')).toHaveCount(0)
  await page.getByRole('group', { name: 'Wildlife', exact: true }).getByRole('button', { name: 'Mushrooms' }).click()
  await expect(page.locator('.discover-list .trail-row')).toHaveCount(1)
  await expect(page.locator('.discover-list .trail-row')).toContainText('Fly Agaric')
  await expect(page.locator('.discover-note')).toContainText('Led by a mushroom')
  await expect(badges(page)).toHaveCount(1)
})

test('the month can be changed', async ({ page }) => {
  if (phone(page)) await page.getByRole('combobox', { name: 'Month' }).selectOption({ label: 'May' })
  else await page.getByRole('group', { name: 'Month' }).getByRole('button', { name: 'May' }).click()
  await expect(page.locator('.discover-note')).toContainText('for May')
})

test('a badge previews its hike: on hover with a mouse, in the sheet on a phone', async ({ page }) => {
  const badge = badges(page).first()
  const name = (await badge.getAttribute('aria-label'))!.split(' · ')[0]
  const preview = page.getByRole('region', { name: 'Preview of ' + name })
  if (phone(page)) {
    await page.getByRole('button', { name: 'Collapse sheet' }).click()
    await badge.click()
    await expect(preview).toBeVisible()
    await expect(page.getByRole('button', { name: 'Half height' })).toHaveAttribute('aria-pressed', 'true')
    await expect(preview.getByRole('button', { name: 'Open trail guide' })).toBeInViewport()
    await preview.getByRole('button', { name: 'Close preview' }).click()
    await expect(preview).toHaveCount(0)
    await badge.click()
    await preview.getByRole('button', { name: 'Open trail guide' }).click()
  } else {
    await badge.hover()
    await expect(preview).toBeVisible()
    await expect(page.locator('.discover-list .trail-row.on')).toContainText(name)
    await badge.click()
  }
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
})

test('animals can be hidden from the map, and the choice is kept', async ({ page }) => {
  await page.getByRole('button', { name: 'Map layers' }).click()
  await page.getByRole('checkbox', { name: 'Animals' }).uncheck()
  await expect(badges(page)).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.discover-list .trail-row').first()).toBeVisible()
  await expect(badges(page)).toHaveCount(0)
})

test('phone controls are big enough to tap, stay on screen and never cover each other', async ({ page }) => {
  test.skip(!phone(page), 'Phone layout')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const tools = (await page.locator('.map-tools').boundingBox())!
  const filters = (await page.locator('.discover-filters').boundingBox())!
  expect(tools.y).toBeGreaterThanOrEqual(filters.y + filters.height)
  for (const badge of await badges(page).all()) {
    const box = (await badge.boundingBox())!
    expect(box.width).toBeGreaterThanOrEqual(36)
    expect(box.height).toBeGreaterThanOrEqual(36)
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width <= tools.x || box.y >= tools.y + tools.height || box.y + box.height <= tools.y).toBe(true)
  }
})

test('on a phone, a badge beside another list opens its trail', async ({ page }) => {
  test.skip(!phone(page), 'Phone layout')
  await page.goto('/trails')
  const badge = badges(page).first()
  await expect(badge).toBeVisible()
  const name = (await badge.getAttribute('aria-label'))!.split(' · ')[0]
  await badge.click()
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
})
