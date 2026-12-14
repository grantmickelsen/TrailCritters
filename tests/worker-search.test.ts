import { gzipSync } from 'node:zlib'
import { afterEach, expect, test, vi } from 'vitest'
import type { Box, Hit } from '../src/model'
import { searchBucket } from '../src/search-bucket'

afterEach(() => vi.unstubAllGlobals())

test('wide wildlife search skips posting downloads and close search checks trail geometry', async () => {
  vi.resetModules()
  const hits = [
    { id: '1', name: 'Aardvark Hawk', areas: [] },
    { id: '2', name: 'Alpine Hawk', areas: [[0, 0, 1, 1]] },
    { id: '3', name: 'Valley Hawk', areas: [[0, 0, 1, 1]] },
  ].map(hit => ({ ...hit, kind: 'species', terms: [hit.name.toLowerCase()] }))
  const root = '/data/search-test/'
  const base = 'https://trailcritters.test' + root
  const lookup = '/search-v1/search-test'
  const diagonal = { id: 'diagonal', bounds: [0, 0, 0.9, 0.9], lines: [[[0, 0], [0.9, 0.9]]] }
  const crossing = { id: 'crossing', bounds: [0.1, 0.75, 0.9, 0.75], lines: [[[0.1, 0.75], [0.9, 0.75]]] }
  const assets = new Map<string, unknown>([
    [lookup + '/' + searchBucket('hawk') + '.json', { hawk: ['search-0.json'] }],
    [base + 'search-0.json', hits],
    [root + 'index.json', { postings: {
      '2': [{ path: 'diagonal.json', bounds: diagonal.bounds }],
      '3': [{ path: 'crossing.json', bounds: crossing.bounds }],
    } }],
    [base + 'diagonal.json', [diagonal]],
    [base + 'crossing.json', { '3': [crossing] }],
  ])
  const fetchAsset = vi.fn(async (url: string) => url === '/place-trails-v1/places.bin'
    ? new Response(new Uint8Array(gzipSync('[]')))
    : assets.has(url) ? Response.json(assets.get(url)) : new Response(null, { status: 404 }))
  const worker = {
    location: { origin: new URL(base).origin },
    onmessage: async (_event: MessageEvent) => {},
    postMessage: vi.fn<(message: { result: { hits: Hit[] } }) => void>(),
  }
  vi.stubGlobal('fetch', fetchAsset)
  vi.stubGlobal('self', worker)
  await import('../src/worker')

  async function search(token: number, view: Box) {
    await worker.onmessage(new MessageEvent('message', { data: {
      token, view, query: 'Hawk', meta: { release: 'search-test', manifest: 'index.json', searchLookup: lookup },
    } }))
    return worker.postMessage.mock.lastCall?.[0].result.hits.map(hit => hit.name)
  }

  expect(await search(1, [-1, -1, 1, 1])).toEqual(['Alpine Hawk', 'Valley Hawk', 'Aardvark Hawk'])
  expect(fetchAsset.mock.calls.map(([url]) => url).filter(url => new URL(url, base).pathname.startsWith(root)))
    .toEqual([base + 'search-0.json'])
  const close = await search(2, [0.3, 0.7, 0.4, 0.8])
  expect(fetchAsset.mock.calls.map(([url]) => url)).toContain(base + 'diagonal.json')
  expect(fetchAsset.mock.calls.map(([url]) => url)).toContain(base + 'crossing.json')
  expect(close).toEqual(['Valley Hawk', 'Aardvark Hawk', 'Alpine Hawk'])
})
