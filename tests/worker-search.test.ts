import { gzipSync } from 'node:zlib'
import { afterEach, expect, test, vi } from 'vitest'
import type { Box, Hit } from '../src/model'
import type { CompactSearch } from '../src/release-index'

afterEach(() => vi.unstubAllGlobals())

test('search reads one compact index, ranks stubs last and species reported in view first', async () => {
  vi.resetModules()
  const index: CompactSearch = {
    areas: ['Lands End', 'Golden Gate National Recreation Area'],
    trails: [
      // A 0.2 mile spur with no records, nearest the map center.
      ['stub', 'Lands End Trail', 0, 0.01, 0.01, 280, 0, []],
      ['coast', 'Baker Beach to Lands End Trail', 1, 0.3, 0.3, 5400, 112, []],
      ['far', 'Lands End Overlook Trail', 1, 5, 5, 1200, 8, []],
    ],
    species: [
      ['1', 'Aardvark Hawk', 'Birds', '', [], []],
      ['2', 'Alpine Hawk', 'Birds', '', [[0, 0, 1, 1]], []],
      ['3', 'Valley Hawk', 'Birds', '', [[-3, -3, -2, -2]], []],
    ],
  }
  const searchIndex = '/search-v2/search-test/abc/index.json'
  const fetchAsset = vi.fn(async (url: string) => url === '/place-trails-v1/places.bin'
    ? new Response(new Uint8Array(gzipSync('[]')))
    : url === searchIndex ? Response.json(index) : new Response(null, { status: 404 }))
  const worker = {
    location: { origin: 'https://trailcritters.test' },
    onmessage: async (_event: MessageEvent) => {},
    postMessage: vi.fn<(message: { result: { hits: Hit[] } }) => void>(),
  }
  vi.stubGlobal('fetch', fetchAsset)
  vi.stubGlobal('self', worker)
  await import('../src/worker')

  async function search(token: number, query: string, view: Box) {
    await worker.onmessage(new MessageEvent('message', { data: {
      token, view, query, meta: { release: 'search-test', manifest: 'index.json', searchIndex },
    } }))
    return worker.postMessage.mock.lastCall?.[0].result.hits.map(hit => hit.name)
  }

  expect(await search(1, 'Lands End', [-1, -1, 1, 1]))
    .toEqual(['Baker Beach to Lands End Trail', 'Lands End Overlook Trail', 'Lands End Trail'])
  expect(await search(2, 'Hawk', [-1, -1, 1, 1])).toEqual(['Alpine Hawk', 'Aardvark Hawk', 'Valley Hawk'])
  expect(await search(3, 'Hawk', [-2.5, -2.5, 0.5, 0.5])).toEqual(['Alpine Hawk', 'Valley Hawk', 'Aardvark Hawk'])
  // One download serves every keystroke; no manifest or posting packs.
  expect(fetchAsset.mock.calls.map(([url]) => url).filter((url) => url !== '/place-trails-v1/places.bin'))
    .toEqual([searchIndex])
})
