import { afterEach, expect, test, vi } from 'vitest'
import { postingBytes } from '../src/posting-bytes'

afterEach(() => vi.unstubAllGlobals())

test('concurrent ranges share one download when the host returns the whole archive', async () => {
  const archive = new Uint8Array([1, 2, 3, 4, 5, 6])
  const fetch = vi.fn(async () => new Response(archive))
  vi.stubGlobal('fetch', fetch)

  const results = await Promise.all([postingBytes('/whole.bin', 0, 2), postingBytes('/whole.bin', 2, 3)])

  expect(results.map((bytes) => [...new Uint8Array(bytes)])).toEqual([[1, 2], [3, 4, 5]])
  expect([...new Uint8Array(await postingBytes('/whole.bin', 4, 2))]).toEqual([5, 6])
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('a range-capable host still serves the requested portions', async () => {
  const fetch = vi.fn(async (_url: string, options: RequestInit) => {
    const range = new Headers(options.headers).get('Range')
    return new Response(new Uint8Array(range === 'bytes=2-3' ? [3, 4] : [1, 2]), { status: 206 })
  })
  vi.stubGlobal('fetch', fetch)

  const results = await Promise.all([postingBytes('/partial.bin', 0, 2), postingBytes('/partial.bin', 2, 2)])

  expect(results.map((bytes) => [...new Uint8Array(bytes)])).toEqual([[1, 2], [3, 4]])
  expect(fetch).toHaveBeenCalledTimes(2)
})

test('a failed initial download does not poison the pack for later requests', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response('', { status: 503 }))
    .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3])))
  vi.stubGlobal('fetch', fetch)

  await expect(postingBytes('/retry.bin', 0, 2)).rejects.toThrow('Posting download failed')
  expect([...new Uint8Array(await postingBytes('/retry.bin', 1, 2))]).toEqual([2, 3])
  expect(fetch).toHaveBeenCalledTimes(2)
})
