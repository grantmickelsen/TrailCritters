import { expect, test, type Locator, type Page } from '@playwright/test'

// Key product paths on the real statewide release, ca-2026-12-19e5eea98fe4.
// Runs only in the live-data project, which needs TRAILCRITTERS_LIVE_E2E=1 and
// a build of the real data. See DEVELOPMENT.md.

test.use({ serviceWorkers: 'block' })

test.beforeEach(async ({ page, baseURL }) => {
  // Keep basemap, weather and imagery requests out of the checks.
  await page.route(/^https:\/\//, (route) =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort())
  await page.goto('/')
})

/** Report counts by species ID, in list order. */
function counts(list: Locator) {
  return list.locator('.animal').evaluateAll((rows) => rows.map((row) => [
    row.getAttribute('data-key')!,
    Number(row.querySelector('.report-count')!.textContent!.replace(/\D/g, '')),
  ] as [string, number]))
}

async function openTrail(page: Page, name: string) {
  // Edgewood Trail opens from the featured list, Mist Trail from search.
  const featured = page.locator('.explore:not(.discover-list) .trail-row').filter({ has: page.locator('strong', { hasText: new RegExp('^' + name + '$') }) })
  if (await featured.count()) await featured.click()
  else {
    await page.getByRole('textbox', { name: 'Search trails, species, cities or ZIPs' }).fill(name)
    await page.getByRole('group', { name: 'Trails', exact: true }).getByRole('button')
      .filter({ has: page.locator('strong', { hasText: new RegExp('^' + name + '$') }) }).click()
  }
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
}

test('home features well-equipped day hikes led by Edgewood Trail', async ({ page }) => {
  await expect(page.getByRole('heading', { name: 'Day hikes across California', level: 1 })).toBeVisible()
  await expect(page.locator('.hike-badge').nth(5)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Featured trails', level: 2 })).toBeVisible()
  const featured = page.locator('.explore:not(.discover-list) .trail-row')
  await expect(featured).toHaveCount(3)
  await expect(featured.first().locator('strong')).toHaveText('Edgewood Trail')
  await expect(featured.first()).toContainText('Edgewood Park and Nature Preserve')
  // Without a ZIP, the featured sighting card rotates daily through the build's pool.
  const card = page.locator('.sighting-card')
  await expect(card).toBeVisible()
  await expect(card.getByRole('img', { name: /stretches where .+ was reported/ })).toBeVisible()
  await expect(card.getByRole('list', { name: 'Reports by trail section' }).getByRole('listitem')).not.toHaveCount(0)
  await expect(card.getByRole('button', { name: /^See where: .+ on .+$/ })).toBeVisible()
})

test('a ZIP near Yosemite features California Ground Squirrel on Mist Trail, with the trail page\'s section counts', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('trailcritters-welcome', JSON.stringify([-119.65, 37.75])))
  await page.reload()
  const card = page.locator('.sighting-card')
  await expect(card).toContainText(/Closest to you · \d+ mi/)
  await expect(card.locator('#sighting-title')).toHaveText("California Ground Squirrel on Mist Trail")
  const stretches = (await card.getByRole('listitem').allTextContents()).map((text) => text.replace(/\s+/g, ' ').trim())
  await card.getByRole('button', { name: "See where: California Ground Squirrel on Mist Trail" }).click()
  await expect(page.getByRole('heading', { name: /^California Ground Squirrel$/, level: 1 })).toBeVisible()
  const sections = page.getByRole('list', { name: 'Trail sections' }).getByRole('listitem')
  await expect(sections).toHaveCount(stretches.length)
  expect((await sections.allTextContents()).map((text) => text.replace(/\s+/g, ' ').replace(/ reporting visits?$/, '').trim()))
    .toEqual(stretches)
})

test('searching Mist Trail gives one Yosemite result', async ({ page }) => {
  await page.getByRole('textbox', { name: 'Search trails, species, cities or ZIPs' }).fill('Mist Trail')
  await expect(page.locator('search [role=status]')).toHaveText(/\d+ search results\./)
  const trails = page.getByRole('group', { name: 'Trails', exact: true }).getByRole('button')
  const mist = trails.filter({ has: page.locator('strong', { hasText: /^Mist Trail$/ }) })
  await expect(mist).toHaveCount(1)
  await expect(mist).toContainText('Yosemite National Park')
  await expect(page.locator('.results button').filter({ hasText: 'Yosemite' })).toHaveCount(1)
  await mist.click()
  await expect(page.getByRole('heading', { name: 'Mist Trail', level: 1 })).toBeVisible()
  await expect(page.locator('.area')).toHaveText('Yosemite National Park')
})

test('searching Tuolumne Meadows shows gateway trails without loading the statewide text index', async ({ page }) => {
  const searchAssets: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/search-v3/')) searchAssets.push(path)
  })
  await page.getByRole('textbox', { name: 'Search trails, species, cities or ZIPs' }).fill('Tuolumne Meadows')
  const nearby = page.getByRole('group', { name: 'Trails near Tuolumne Meadows' })
  await expect(nearby.getByRole('button', { name: /Elizabeth Lake Trail/ })).toBeVisible()
  expect(searchAssets.some(path => path.includes('/lookup-'))).toBe(true)
  expect(searchAssets.some(path => path.endsWith('/index.json'))).toBe(false)
})

test('tule elk are named Elk, and the old GBIF name still finds them', async ({ page }) => {
  const search = page.getByRole('textbox', { name: 'Search trails, species, cities or ZIPs' })
  const species = page.getByRole('group', { name: 'Species', exact: true }).getByRole('button')
  for (const query of ['tule elk', 'red deer']) {
    await search.fill(query)
    await expect(species.filter({ has: page.locator('strong', { hasText: /^Elk$/ }) })).toHaveCount(1)
  }
  await species.filter({ has: page.locator('strong', { hasText: /^Elk$/ }) }).click()
  await expect(page.getByRole('heading', { name: 'Elk', level: 1 })).toBeVisible()
  await expect(page.locator('.scientific')).toHaveText('Cervus canadensis')
})

test('mushrooms have a home filter, English names, a photo and a warning', async ({ page }) => {
  await page.getByRole('group', { name: 'Wildlife', exact: true }).getByRole('button', { name: 'Mushrooms', exact: true }).click()
  await expect(page.locator('.discover-list')).toContainText('Led by a mushroom')
  await page.getByRole('textbox', { name: 'Search trails, species, cities or ZIPs' }).fill('turkey tail')
  await page.getByRole('group', { name: 'Species', exact: true }).getByRole('button')
    .filter({ has: page.locator('strong', { hasText: /^Turkey Tail$/ }) }).click()
  await expect(page.locator('.scientific')).toHaveText('Trametes versicolor')
  await expect(page.locator('img[src*="photo-2548311"]').first()).toBeVisible()
  await expect(page.getByText('Don’t eat a wild mushroom based on this app.')).toBeVisible()
})

test('Edgewood Trail names its preserve and the facilities at its trailhead', async ({ page }) => {
  const guideDownload = page.waitForResponse(response => /\/trail-guides-v2\/.*\/guides-\d+\.bin$/.test(response.url()))
  await page.locator('.trail-row').filter({ hasText: 'Edgewood Trail' }).click()
  await expect(page.getByRole('heading', { name: 'Edgewood Trail', level: 1 })).toBeVisible()
  expect((await (await guideDownload).body()).byteLength).toBeLessThan(384 * 1024)
  await expect(page.locator('.area')).toHaveText('Edgewood Park and Nature Preserve')
  await expect(page.getByRole('list', { name: 'Mapped near the east end' }).getByRole('listitem'))
    .toHaveText(['Parking', 'Toilet', 'Water'])
  await expect(page.getByText('West end', { exact: true })).toBeVisible()
  await expect(page.getByText('No amenities mapped here', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Before you go' }))
    .toHaveAttribute('href', 'https://www.smcgov.org/parks/edgewood-park-natural-preserve')
  const nearbyDownload = page.waitForResponse(response => /\/trail-guides-v2\/.*\/nearby-[-\d,]+\.bin$/.test(response.url()))
  await page.getByRole('button', { name: 'Show nearby reports' }).click()
  expect((await nearbyDownload).status()).toBe(200)
  await expect(page.getByRole('region', { name: 'Reported nearby' }).locator('.animal').first()).toBeVisible()
})

for (const name of ['Edgewood Trail', 'Mist Trail'])
  test(`${name} lists animals first, most reported first`, async ({ page }) => {
    await expect(page.getByRole('heading', { name: 'Featured trails', level: 2 })).toBeVisible()
    await openTrail(page, name)
    await expect(page.locator('.tabs .active')).toHaveText('Animals')
    const list = page.getByRole('region', { name: 'Reported on this trail' })
    await expect(list.locator('.animal').first()).toBeVisible()
    const animals = (await counts(list)).map(([, count]) => count)
    expect(animals.length).toBeGreaterThan(5)
    expect(animals).toEqual([...animals].sort((a, b) => b - a))
    const more = list.getByRole('button', { name: /^Show \d+ more: bugs, mushrooms, plants & lichens/ })
    const quiet = Number((await more.textContent())!.match(/\d+/)![0])
    await more.click()
    await expect(page.locator('.tabs .active')).toHaveText('All')
    await expect(list.locator('.animal')).toHaveCount(animals.length + quiet)
    const all = (await counts(list)).map(([, count]) => count)
    expect(all).toEqual([...all].sort((a, b) => b - a))
  })

test('Mist Trail sections sit under a whole-trail row, and routes never exceed the whole trail', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('trailcritters-welcome', JSON.stringify([-119.65, 37.75])))
  await page.reload()
  await page.getByRole('button', { name: "See where: California Ground Squirrel on Mist Trail" }).click()
  await expect(page.getByRole('heading', { name: /^California Ground Squirrel$/, level: 1 })).toBeVisible()
  const key = page.locator('.section-reports')
  const whole = key.locator('.section-total')
  await expect(whole).toHaveText(/^Whole trail · Mist Trail\s*[\d,]+ reporting visits?$/)
  await expect(key.getByRole('list', { name: 'Trail sections' }).getByRole('listitem')).not.toHaveCount(0)
  const squirrelVisits = Number((await whole.locator('strong').textContent())!.replace(/\D/g, ''))

  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Mist Trail', level: 1 })).toBeVisible()
  await page.getByRole('button', { name: 'All', exact: true }).click()
  const named = new Map(await counts(page.getByRole('region', { name: 'Reported on this trail' })))
  // The whole-trail row quotes the species list's own number.
  const squirrel = page.getByRole('region', { name: 'Reported on this trail' }).getByRole('button', { name: /California Ground Squirrel/ })
  expect(named.get((await squirrel.getAttribute('data-key'))!)).toBe(squirrelVisits)

  const routes = page.getByRole('region', { name: 'Nevada Fall from Happy Isles' }).getByRole('combobox')
  const options = (await routes.locator('option').evaluateAll((all) => all.map((o) => (o as HTMLOptionElement).value)))
    .filter(Boolean)
  expect(options.length).toBeGreaterThanOrEqual(3)
  let squirrelRoutes = 0
  for (const option of options) {
    await routes.selectOption(option)
    const along = page.getByRole('region', { name: 'Reported along this route' })
    await expect(along).toBeVisible()
    const rest = page.getByRole('region', { name: 'Also reported on the full named trail' })
    const route = [...await counts(along), ...(await rest.count() ? await counts(rest) : [])]
    expect(route.length, option).toBeGreaterThan(0)
    for (const [species, count] of route) {
      expect(named.has(species), `${option}: ${species} is on the full named trail`).toBe(true)
      expect(count, `${option}: ${species}`).toBeLessThanOrEqual(named.get(species)!)
    }
    // A route's species page keeps the whole-trail figure beside its sections.
    const routeSquirrel = along.getByRole('button', { name: /California Ground Squirrel/ })
    if (await routeSquirrel.count()) {
      squirrelRoutes++
      await routeSquirrel.click()
      await expect(page.locator('.section-total')).toHaveText(new RegExp(`Whole trail · Mist Trail\\s*${squirrelVisits.toLocaleString()} reporting visit`))
      for (const section of await page.getByRole('list', { name: 'Trail sections' }).getByRole('listitem').all())
        await expect(section).toHaveText(/[\d,]+ reporting visits?$/)
      await page.getByRole('button', { name: 'Back', exact: true }).click()
      await expect(page.getByRole('heading', { name: 'Mist Trail', level: 1 })).toBeVisible()
    }
  }
  // California Ground Squirrel reports on two stretches, so at least one route lists it.
  expect(squirrelRoutes).toBeGreaterThan(0)
})
