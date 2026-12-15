import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { secondaryLayers } from '../src/features'

test.use({ serviceWorkers: 'block' })

test('city and ZIP searches return nearby trails in distance order', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route(/^https:\/\//, (route) => route.abort())
  await page.goto('/')
  const search = page.getByRole('textbox', { name: 'Search trails, species, cities or ZIPs' })
  await search.fill('San José, CA')
  const city = page.getByRole('group', { name: 'Trails near San Jose' })
  await expect(city.getByRole('button')).toHaveText([/Ridge Trail.*~[\d.]+ mi/, /Valley Oak Trail.*~[\d.]+ mi/])

  await search.fill('00000')
  await expect(page.locator('.results')).toHaveText('No matches')
  await search.fill('96150-1234')
  const zip = page.getByRole('group', { name: 'Trails near ZIP 96150' })
  await expect(zip.getByRole('button', { name: /Rubicon Trail at Emerald Bay/ })).toBeVisible()
  await search.press('Enter')
  await expect(page.getByRole('heading', { name: 'Rubicon Trail at Emerald Bay', level: 1 })).toBeVisible()
})

test('keyboard users can open the mobile guide and use search without reaching covered map controls', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route(/^https:\/\//, (route) => route.abort())
  await page.goto('/')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Skip to field guide' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main')).toBeFocused()
  await expect(page.getByRole('button', { name: 'Half height' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('heading', { name: 'Featured trails' })).toBeVisible()

  const search = page.getByRole('textbox', { name: 'Search trails, species, cities or ZIPs' })
  const map = page.locator('.cartography')
  await search.fill('Mist Trail')
  const result = page.getByRole('group', { name: 'Trails' }).getByRole('button', { name: /Mist Trail/ })
  await expect(result).toBeVisible()
  await expect(map).toHaveJSProperty('inert', true)
  await map.getByRole('button', { name: /Day map|Campfire map/ }).evaluate((button: HTMLButtonElement) => button.focus())
  await expect(search).toBeFocused()
  await search.press('ArrowDown')
  await expect(result).toBeFocused()
  await result.press('Escape')
  await expect(search).toBeFocused()
  await expect(result).toHaveCount(0)
  await expect(search).toHaveValue('Mist Trail')

  await search.fill('mist')
  await expect(result).toBeVisible()
  await page.mouse.click(380, 280)
  await expect(result).toHaveCount(0)
  await expect(map).toHaveJSProperty('inert', false)
  await search.fill('Mist Trail')
  await expect(result).toBeVisible()
  await search.press('Enter')
  await expect(page.getByRole('heading', { name: 'Mist Trail', level: 1 })).toBeFocused()
  await page.getByRole('button', { name: 'Full height' }).click()
  await expect(map).toHaveJSProperty('inert', true)
})

test('third-party content preference survives reload and preserves the local guide', async ({ page }) => {
  const external: string[] = []
  await page.route(/^https:\/\//, (route) => {
    external.push(route.request().url())
    return route.abort()
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Privacy', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Load third-party content' }).uncheck()
  external.length = 0
  await page.reload()

  await page.getByRole('textbox', { name: 'Search trails, species, cities or ZIPs' }).fill('Mist Trail')
  await page.locator('.results button').first().click()
  await expect(page.getByRole('heading', { name: 'Mist Trail', level: 1 })).toBeVisible()
  if (secondaryLayers) await expect(page.getByText('Live weather turned off')).toBeVisible()
  await expect(page.locator('.legend')).toContainText('ft contours')
  await page.locator('.animal').first().click()
  await page.getByText('Spotted it!').click()
  await expect(page.getByText('Sighting saved.')).toBeVisible()
  await page.getByRole('button', { name: 'Privacy', exact: true }).click()
  await expect(page.getByRole('checkbox', { name: 'Load third-party content' })).not.toBeChecked()
  await page.getByRole('button', { name: 'Clear saved trail guides' }).click()
  await expect(page.getByText('Saved trail guides cleared.')).toBeVisible()
  expect(external).toEqual([])
  await page.getByRole('button', { name: /Life list/ }).click()
  await expect(page.getByRole('button', { name: /Remove .* sighting/ })).toHaveCount(1)
})

test('mobile search results fit above the on-screen keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route(/^https:\/\//, (route) => route.abort())
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Search trails, species, cities or ZIPs' }).fill('a')
  const results = page.locator('.results')
  await expect(results.getByRole('button')).toHaveCount(10)

  // Desktop automation does not open a native keyboard. Resize the visual viewport only.
  await page.evaluate(() => {
    const viewport = window.visualViewport!
    Object.defineProperty(viewport, 'height', { value: 390 })
    viewport.dispatchEvent(new Event('resize'))
  })
  const box = (await results.boundingBox())!
  expect(box.y + box.height).toBeLessThan(390)
  expect(await results.evaluate((element) => element.scrollHeight)).toBeGreaterThan(box.height)
  await results.getByRole('button').last().focus()
  const last = (await results.getByRole('button').last().boundingBox())!
  expect(last.y + last.height).toBeLessThan(390)
})

test('production content policy allows the app, search worker, and map', async ({ page }) => {
  const headers = readFileSync('dist/_headers', 'utf8')
  const policy = headers.match(/^\s*Content-Security-Policy: (.+)$/m)?.[1]
  expect(policy).toBeTruthy()
  const violations: string[] = []
  await page.exposeFunction('recordPolicyViolation', (detail: string) => violations.push(detail))
  await page.addInitScript(() => {
    window.addEventListener('securitypolicyviolation', (event) => {
      const notify = (window as unknown as { recordPolicyViolation: (detail: string) => void }).recordPolicyViolation
      notify(event.violatedDirective + ' ' + event.blockedURI)
    })
  })
  await page.route('**/', async (route) => {
    const shell = await route.fetch()
    await route.fulfill({ response: shell, headers: { ...shell.headers(), 'content-security-policy': policy! } })
  })
  await page.goto('/')
  await expect(page.getByRole('region', { name: 'Interactive California trail map' })).toBeVisible()
  await page.getByRole('textbox', { name: 'Search trails, species, cities or ZIPs' }).fill('Mist Trail')
  await page.locator('.results button').first().click()
  await expect(page.locator('.legend')).toContainText('ft contours')
  expect(violations).toEqual([])
})

test('the statewide overview defers high-resolution map art until zooming in', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date('2026-06-21T17:00Z'))
  await page.route(/^https:\/\//, (route) => route.abort())
  const art = new Set<string>()
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (/\/(day|night)(-overview)?\.webp$|\/relief\.webp$/.test(path)) art.add(path)
  })
  await page.goto('/')
  await expect(page.getByRole('region', { name: 'Interactive California trail map' })).toBeVisible()
  expect([...art]).toEqual(['/art/day-overview.webp'])
  const detail = page.waitForRequest(/\/relief\.webp$/)
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Zoom in' }).click()
  await detail
  await expect.poll(() => art.has('/art/day.webp')).toBe(true)
})
