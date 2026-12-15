import { expect, test } from '@playwright/test'

test.use({ serviceWorkers: 'block' })

test('Overture gateway towns, area names and trailhead facilities reach the guide', async ({ page }) => {
  await page.route(/^https:\/\//, (route) => route.abort())
  await page.goto('/')
  const search = page.getByRole('textbox', { name: 'Search trails, species, cities or ZIPs' })
  // Tuolumne Meadows is an Overture locality the Census place list lacks.
  await search.fill('Tuolumne Meadows')
  const near = page.getByRole('group', { name: 'Trails near Tuolumne Meadows' })
  await expect(near.getByRole('button', { name: /Mist Trail.*~[\d.]+ mi · Yosemite National Park/ })).toBeVisible()
  await search.fill('')

  const row = page.locator('.trail-row').filter({ hasText: 'Hidden Valley Nature Trail' })
  await expect(row.locator('.facility-icons [title="Parking mapped at the trailhead"]')).toBeVisible()
  await row.click()
  await expect(page.getByRole('heading', { name: 'Hidden Valley Nature Trail', level: 1 })).toBeVisible()
  const trailhead = page.getByRole('list', { name: 'Mapped at the trailhead' })
  await expect(trailhead.getByRole('listitem')).toHaveText(['Parking', 'Toilet'])
  // Reviewed official links open outside the app.
  const before = page.getByRole('link', { name: 'Before you go' })
  await expect(before).toHaveAttribute('href', 'https://www.nps.gov/jotr/index.htm')
  await expect(before).toHaveAttribute('target', '_blank')
  const canvas = page.locator('.diorama canvas')
  await expect(page.locator('.legend')).toContainText('ft contours')
  await expect(canvas).toHaveAttribute('aria-label', /Mapped at the trailhead: Parking · 85 spaces · paved;.*Outhouse/)
  await expect(page.locator('.diorama small')).toContainText('Overture Maps')
})
