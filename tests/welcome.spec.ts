import { expect, test } from '@playwright/test'

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' })

test('the welcome guide validates a ZIP and restores the nearby map on reload', async ({ page }) => {
  await page.route(/^https:\/\//, route => route.abort())
  await page.goto('/')
  const welcome = page.getByRole('dialog')
  const title = welcome.getByRole('heading', { name: 'Welcome to Trailcritters' })
  await expect(title).toBeFocused()
  const life = page.locator('button.life:visible, button.mobile-life:visible')
  const backgroundFocused = await life.evaluate((button: HTMLButtonElement) => {
    button.focus()
    return document.activeElement === button
  })
  expect(backgroundFocused).toBe(false)
  await welcome.getByRole('button', { name: 'Continue' }).click()
  await expect(welcome.getByRole('heading', { name: 'Where are we hiking?' })).toBeFocused()

  const zip = welcome.getByRole('textbox', { name: 'California ZIP code' })
  await zip.fill('961')
  await zip.press('Enter')
  await expect(welcome.getByText('Enter a five-digit ZIP code.')).toBeVisible()
  await expect(zip).toBeFocused()
  await zip.fill('00000')
  await zip.press('Enter')
  await expect(welcome.getByText('That ZIP code isn’t in our California map.')).toBeVisible()

  await page.route('**/zip-centers.bin', route => route.abort(), { times: 1 })
  await zip.fill('96150-1234')
  await zip.press('Enter')
  await expect(welcome.getByText('ZIP lookup is unavailable.')).toBeVisible()
  await zip.press('Enter')
  await expect(welcome).toHaveCount(0)
  const map = page.getByRole('region', { name: 'Trail map', exact: true })
  await expect(map.getByRole('button', { name: /Rubicon Trail at Emerald Bay/ })).toBeVisible()
  await expect(map.getByRole('button', { name: /Fern Canyon Trail/ })).toHaveCount(0)
  await page.reload()
  await expect(welcome).toHaveCount(0)
  await expect(map.getByRole('button', { name: /Rubicon Trail at Emerald Bay/ })).toBeVisible()
  // A returning phone visitor lands at half height, with featured trails beside the nearby map.
  if ((page.viewportSize()?.width ?? 1280) < 768) {
    await expect(page.getByRole('button', { name: 'Half height' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('heading', { name: 'Featured trails' })).toBeVisible()
  }
  await expect(map.getByRole('button', { name: /Fern Canyon Trail/ })).toHaveCount(0)
})

test('the guide can be skipped and reopened', async ({ page }) => {
  await page.route(/^https:\/\//, route => route.abort())
  await page.goto('/')
  const welcome = page.getByRole('dialog')
  await welcome.getByRole('button', { name: 'Skip' }).click()
  await expect(page.getByRole('button', { name: 'Trailcritters', exact: true })).toBeFocused()
  await page.reload()
  await expect(welcome).toHaveCount(0)
  const reopen = page.getByRole('button', { name: 'Welcome guide' })
  const half = page.getByRole('button', { name: 'Half height' })
  if (await half.isVisible()) await half.click()
  await reopen.click()
  await welcome.getByRole('button', { name: 'Continue' }).click()
  await welcome.getByRole('button', { name: 'Back' }).click()
  await expect(welcome.getByRole('heading', { name: 'Welcome to Trailcritters' })).toBeFocused()
  await welcome.getByRole('heading').press('Escape')
  await expect(welcome).toHaveCount(0)
  await expect(reopen).toBeFocused()
})
