import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { expect, test } from '@playwright/test'

const oldCache = 'tc-0000000000000001'
const newCache = 'tc-0000000000000002'
const oldWorker = `
self.addEventListener('install', event => event.waitUntil(caches.open('${oldCache}')
  .then(cache => cache.addAll(['/', '/assets/old.js']))))
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', event => {
  if (event.request.mode === 'navigate') event.respondWith(caches.match('/'))
})`

test('an online reload updates the app with an older tab open and preserves offline access', async ({ page, context }) => {
  const worker = readFileSync(new URL('../src/sw.js', import.meta.url), 'utf8')
    .replace('/*SHELL*/[]', JSON.stringify(['/', '/assets/new.js']))
    .replace('/*VERSION*/""', JSON.stringify(newCache))
  let deployed = false
  let title = 'New report view'
  const server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-cache')
    switch (request.url) {
      case '/':
        response.setHeader('Content-Type', 'text/html')
        response.end(`<h1>${deployed ? title : 'Old report view'}</h1>
          <script>navigator.serviceWorker.register('/sw.js')</script>`)
        return
      case '/sw.js':
        response.setHeader('Content-Type', 'text/javascript')
        response.end(deployed ? worker : oldWorker)
        return
      case deployed ? '/assets/new.js' : '/assets/old.js':
        response.setHeader('Content-Type', 'text/javascript')
        response.end(deployed ? '/* new */' : '/* old */')
        return
      default:
        response.writeHead(404).end()
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('Test server did not start')
    const url = `http://127.0.0.1:${address.port}/`
    await page.goto(url)
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    const olderTab = await context.newPage()
    await olderTab.goto(url)
    await expect(olderTab.getByRole('heading')).toHaveText('Old report view')

    deployed = true
    await page.evaluate(async () => (await navigator.serviceWorker.ready).update().then(() => undefined))
    await expect.poll(() => page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready
      return (await caches.has('tc-0000000000000002')) &&
        navigator.serviceWorker.controller === registration.active && !registration.installing && !registration.waiting
    })).toBe(true)
    await page.reload()
    await expect(page.getByRole('heading')).toHaveText('New report view')
    await expect(olderTab.getByRole('heading')).toHaveText('Old report view')
    expect(await olderTab.evaluate(() => fetch('/assets/old.js').then(r => r.text()))).toBe('/* old */')

    title = 'Current online report view'
    await page.reload()
    await expect(page.getByRole('heading')).toHaveText(title)
    await context.setOffline(true)
    await page.reload()
    await expect(page.getByRole('heading')).toHaveText('New report view')
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
