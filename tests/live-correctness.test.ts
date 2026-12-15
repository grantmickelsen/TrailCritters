import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, expect, test, vi } from 'vitest'
import type { Box, Hit, Point, ReportArea } from '../src/model'
import { searchBucket } from '../src/search-bucket'
import { reportedOnStretches, sectionCountNote, sectionTotals, visitLabel } from '../src/report-sections'
import { trailFragments, writeTrailFragments, type FragmentCandidate } from '../tools/trail-fragments'
import { featuredSighting, featuredTrail } from '../tools/trail-guides'

afterEach(() => vi.unstubAllGlobals())

// About 1 m in degrees of latitude near Yosemite.
const meter = 1 / 110540
const line = (offset: number, from = 0, to = 1000): Point[] =>
  Array.from({ length: 11 }, (_, i) => [-119.55 + (from + (to - from) * i / 10) * meter * 1.27, 37.72 + offset * meter])
const bounds = (lines: Point[][]): Box => {
  const xs = lines.flat().map(([x]) => x), ys = lines.flat().map(([, y]) => y)
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

test('USGS pieces drawn a few meters off a same-named trail fold into it', () => {
  const geometry: Record<string, Point[][]> = {
    'osm-r-1': [line(0)],
    // Mist Trail's USGS pieces sit 10 to 20 m from the OpenStreetMap route.
    'usgs-{near}': [line(18, 100, 450)],
    'usgs-{tail}': [line(12, 600, 950)],
    // Too far off to be the same path.
    'usgs-{parallel}': [line(60, 100, 450)],
    // Same place, different trail.
    'usgs-{other}': [line(5, 100, 450)],
    // OpenStreetMap entries stay as the release built them.
    'osm-w-2': [line(5, 100, 450)],
  }
  const names: Record<string, string> = { 'usgs-{other}': 'John Muir Trail' }
  const candidates: FragmentCandidate[] = Object.entries(geometry).map(([id, lines]) => ({
    id, name: names[id] ?? 'Mist  Trail', bounds: bounds(lines),
    length_m: id === 'osm-r-1' ? 1000 : 350,
  }))
  expect(trailFragments(candidates, (id) => geometry[id])).toEqual({
    'usgs-{near}': 'osm-r-1',
    'usgs-{tail}': 'osm-r-1',
  })
})

test('fragment buckets use the search bucket of each piece', () => {
  const output = mkdtempSync(join(tmpdir(), 'fragments-'))
  try {
    expect(writeTrailFragments('r', {}, output)).toBeUndefined()
    const dir = writeTrailFragments('r', { 'usgs-{a}': 'osm-r-1' }, output)
    expect(dir).toBe('/trail-fragments-v1/r')
    const bucket = JSON.parse(readFileSync(join(output, 'trail-fragments-v1', 'r', searchBucket('usgs-{a}') + '.json'), 'utf8'))
    expect(bucket).toEqual({ 'usgs-{a}': 'osm-r-1' })
  } finally {
    rmSync(output, { recursive: true, force: true })
  }
})

test('the featured section link names an animal reported on two Mist Trail stretches', () => {
  const taxa = {
    '8080937': { name: 'California Ground Squirrel', group: 'Mammals' },
    '2482598': { name: "Steller's Jay", group: 'Birds' },
    '2879984': { name: 'Quercus chrysolepis', group: 'Plants' },
  }
  const record = JSON.stringify({ id: featuredTrail, name: 'Mist Trail' })
  const area = (reports: ReportArea['reports']): ReportArea => ({ label: '', lines: [], reports })
  // The December release: the squirrel reports only on the shared approach.
  const december = [
    area({ '8080937': [59, 68], '2482598': [45, 60], '2879984': [21, 92] }),
    area({ '2482598': [27, 31], '2879984': [13, 78] }),
  ]
  expect(featuredSighting(december, record, taxa, true)).toEqual({
    trailId: featuredTrail, trailName: 'Mist Trail', speciesId: '2482598', speciesName: "Steller's Jay",
  })
  // The squirrel stays the pick while it reports on both stretches.
  const both = [area({ '8080937': [5, 9], '2482598': [45, 60] }), area({ '8080937': [5, 9], '2482598': [27, 31] })]
  expect(featuredSighting(both, record, taxa, true)?.speciesId).toBe('8080937')
  // Releases without sections, like the sample, have no link and no error.
  expect(featuredSighting(undefined, undefined, taxa, false)).toBeUndefined()
  // A release with Mist Trail sections must not lose the link silently.
  expect(() => featuredSighting([area({ '2879984': [21, 92] }), area({ '2879984': [13, 78] })], record, taxa, true))
    .toThrow(/featured report link/)
})

test('section counts sit beside the whole-trail count with the same unit', () => {
  const trail = { rows: [{ species_id: '8080937', k: 26 }] } as never
  const shared = sectionTotals(trail, { id: '8080937' }, [{ visits: 59 }])
  expect(shared).toEqual({ visits: 26, sections: 1, exceeded: true })
  expect(sectionCountNote(shared)).toMatch(/whole-trail count includes iNaturalist and eBird.*within 100 m.*can exceed the whole trail/)
  const split = sectionTotals(trail, { id: '8080937' }, [{ visits: 20 }, { visits: 15 }])
  expect(sectionCountNote(split)).toMatch(/need not add up/)
  expect(sectionCountNote(split)).not.toMatch(/exceed/)
  expect(sectionTotals(trail, { id: 'absent' }, [{ visits: 10 }]).visits).toBe(0)
  // "Via Mist Trail" on the December release: 45 + 27 section visits would claim
  // 72 reports against 30 on the whole trail, so routes mark presence instead.
  const route = [{ reports: { '2482598': [45, 60] as [number, number] } }, { reports: { '2482598': [27, 31] as [number, number] } }]
  expect([...reportedOnStretches(route)]).toEqual(['2482598'])
  expect([visitLabel(1), visitLabel(1234)]).toEqual(['1 reporting visit', `${(1234).toLocaleString()} reporting visits`])
})

test('search lists a trail once when its USGS pieces match too', async () => {
  vi.resetModules()
  const anchor = (x: number): Point => [x, 0]
  const hits = [
    { id: 'osm-r-1', anchor: anchor(0.02) },
    { id: 'usgs-{a}', anchor: anchor(0) },
    { id: 'usgs-{b}', anchor: anchor(0.01) },
  ].map((hit) => ({ ...hit, kind: 'trail', name: 'Mist Trail', area: 'Yosemite National Park', group: '', areas: [],
    terms: ['mist trail'] }))
  const root = '/data/fragment-test/'
  const base = 'https://trailcritters.test' + root
  const lookup = '/search-v1/fragment-test'
  const fragments = '/trail-fragments-v1/fragment-test'
  const assets = new Map<string, unknown>([
    [lookup + '/' + searchBucket('mist') + '.json', { mist: ['search-0.json'] }],
    [lookup + '/' + searchBucket('rail') + '.json', { rail: ['search-0.json'] }],
    [base + 'search-0.json', hits],
  ])
  for (const id of ['osm-r-1', 'usgs-{a}', 'usgs-{b}']) {
    const path = fragments + '/' + searchBucket(id) + '.json'
    const bucket = (assets.get(path) ?? {}) as Record<string, string>
    if (id.startsWith('usgs-')) bucket[id] = 'osm-r-1'
    assets.set(path, bucket)
  }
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
  async function search(trailFragments?: string) {
    await worker.onmessage(new MessageEvent('message', { data: {
      token: 1, view: [-1, -1, 1, 1], query: 'Mist Trail',
      meta: { release: 'fragment-test', manifest: 'index.json', searchLookup: lookup, trailFragments },
    } }))
    return worker.postMessage.mock.lastCall?.[0].result.hits.map((hit) => hit.id)
  }
  // Without the fragment index each piece is its own result, as on the live site.
  expect(await search()).toEqual(['usgs-{a}', 'usgs-{b}', 'osm-r-1'])
  expect(await search(fragments)).toEqual(['osm-r-1'])
})
