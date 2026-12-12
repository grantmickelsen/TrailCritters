import { afterEach, expect, test, vi } from 'vitest'
import { forecast } from '../src/weather'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('one forecast per rounded grid cell and Retry-After applies beyond five minutes', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('navigator', { onLine: true })
  const request = vi
    .fn()
    .mockImplementation(
      async () => new Response(null, { status: 429, headers: { 'Retry-After': '600' } }),
    )
  vi.stubGlobal('fetch', request)
  await Promise.all([forecast([-119.55, 38.04]), forecast([-119.55, 38.043])])
  expect(request).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(301000)
  await forecast([-119.55, 38.04])
  expect(request).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(300000)
  await forecast([-119.55, 38.04])
  expect(request).toHaveBeenCalledTimes(2)
})

test('allows slow background conditions, aborts a stuck request and suppresses immediate retries', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('navigator', { onLine: true })
  const request = vi
    .fn()
    .mockImplementation(
      (_, options) =>
        new Promise((_, reject) =>
          options.signal.addEventListener('abort', () => reject(new Error('timeout'))),
        ),
    )
  vi.stubGlobal('fetch', request)
  const pending = forecast([-122, 38])
  await vi.advanceTimersByTimeAsync(20000)
  expect(await pending).toBeUndefined()
  await forecast([-122, 38])
  expect(request).toHaveBeenCalledTimes(1)
})
