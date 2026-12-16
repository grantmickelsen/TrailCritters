import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { expect, test } from 'vitest'
import { chipDetail, contextBucket, contextFlags, facilityLabel, spacesLabel, trailEnds, trailheads, type Facility } from '../src/context'
import {
  badged, blocked, clip, glyphFor, groupBadges, layoutBadges, modelHeight, modelReach, parkedCars, placeModel, propScale, rimPoint,
  spotAt, standing, trailhead, type Badge,
} from '../src/props'
import {
  contextFacilities, featuredTrails, readContext, writeTrailContext, type FeaturedCandidate, type TrailContextSource,
} from '../tools/trail-context'
import type { Point } from '../src/model'

test('spaces read as a rounded range unless the lot is tagged with a capacity', () => {
  expect(spacesLabel([24, 24])).toBe('24 spaces')
  expect(spacesLabel([1, 1])).toBe('1 space')
  expect(spacesLabel([14, 29])).toBe('about 10–30 spaces')
  expect(spacesLabel([3, 4])).toBe('about 5 spaces')
  expect(spacesLabel([120, 245])).toBe('about 100–250 spaces')
})

test('labels and icons describe only what is mapped at a trail end', () => {
  const lot: Facility = { k: 'parking', c: [0, 0], a: 1, n: [14, 29], s: 'dirt' }
  const toilet: Facility = { k: 'toilet', c: [0, 0], t: 'outhouse' }
  const water: Facility = { k: 'water', c: [0, 0], a: 1 }
  expect(facilityLabel(lot)).toBe('Parking · about 10–30 spaces · dirt')
  expect(facilityLabel({ k: 'parking', c: [0, 0] })).toBe('Parking')
  expect(facilityLabel(toilet)).toBe('Outhouse')
  expect(facilityLabel({ ...toilet, t: 'restroom' })).toBe('Restroom')
  // The toilet is beside the trail but not at either end.
  expect(contextFlags([water, toilet, lot])).toBe('pw')
  expect(contextFlags([])).toBe('')
})

test('props are never smaller than life and match the tree scale on wide cutouts', () => {
  // A 3 m prop on a 60 m cutout is drawn at true size.
  expect(propScale(60)).toBeCloseTo(3 / 60)
  // On the median 588 m cutout it stands as tall as a 19 m tree.
  expect(propScale(588)).toBeCloseTo(0.03415)
  expect(standing({ k: 'toilet', c: [0, 0] })).toBe('outhouse')
  expect(standing({ k: 'toilet', c: [0, 0], t: 'portable' })).toBe('portable')
  expect(standing({ k: 'water', c: [0, 0] })).toBe('spigot')
  expect(standing({ k: 'parking', c: [0, 0] })).toBeUndefined()
})

test('facilities past the rim become one signpost per kind at the edge', () => {
  const [u, v] = rimPoint([2, 0.5])
  expect(u).toBeCloseTo(0.97)
  expect(v).toBeCloseTo(0.5)
  // Place longitude and latitude directly on the unit cutout.
  const model = { place: ([x, y]: Point) => [x, y, 0] as [number, number, number] }
  const site = trailhead(
    [
      { k: 'parking', c: [0.4, 0.5], a: 1, n: [20, 40], s: 'paved' },
      { k: 'toilet', c: [0.45, 0.42], t: 'outhouse' },
      { k: 'toilet', c: [1.4, 0.5] },
      { k: 'toilet', c: [1.6, 0.5] },
      { k: 'kiosk', c: [-1, 0.5] },
    ],
    model,
    588,
  )
  expect(site.lots).toHaveLength(1)
  expect(site.lots[0].label).toBe('Parking · about 20–40 spaces · paved')
  expect(site.props.map((p) => p.kind)).toEqual(['outhouse', 'sign'])
  expect(site.props[1].glyph).toBe('WC')
  // A square of 30 spaces at 32 square meters each, about 31 m across.
  const ring = site.lots[0].ring
  expect((ring[1][0] - ring[0][0]) * 588).toBeCloseTo(Math.sqrt(30 * 32), 1)
  expect(blocked(site, 0.4, 0.5)).toBe(true)
  expect(blocked(site, 0.45, 0.43)).toBe(true)
  expect(blocked(site, 0.8, 0.8)).toBe(false)
})

test('trailhead models are life-size buildings that turn with the terrain', () => {
  // A restroom is a building a few metres across, taller than an outhouse, and a fountain is waist high.
  expect(modelHeight('restroom')).toBeCloseTo(3.7)
  expect(modelHeight('outhouse')).toBeGreaterThan(2.5)
  expect(modelHeight('spigot')).toBeLessThan(1.1)
  expect(modelReach('restroom')).toBeGreaterThan(3)
  expect(modelHeight('sign')).toBe(0)
  const model = { height: () => 0, dark: false, sun: { east: 0.5, south: 0.5, up: 0.7, direct: 1, daylight: 1 } }
  // A plain orthographic view: x across, y down the screen with depth and height.
  const view = (azimuth: number) => {
    const sin = Math.sin(azimuth), cos = Math.cos(azimuth)
    const depth = (u: number, v: number) => (u - 0.5) * sin + (v - 0.5) * cos
    return {
      depth,
      project: (u: number, v: number, h: number) => ({ x: 1000 * ((u - 0.5) * cos - (v - 0.5) * sin), y: 1000 * (depth(u, v) * 0.6 - h) }),
    }
  }
  const prop = { kind: 'restroom' as const, u: 0.5, v: 0.5, label: 'Restroom' }
  const widths = [0, Math.PI / 2].map((azimuth) => {
    const { project, depth } = view(azimuth)
    const placed = placeModel(prop, 0.03, model as never, project, depth, 1)!
    const calls: number[] = []
    placed.draw({
      save() {}, restore() {}, beginPath() {}, closePath() {}, fill() {}, stroke() {},
      lineTo: (x: number) => calls.push(x),
    } as unknown as CanvasRenderingContext2D)
    expect(placed.top.y).toBeLessThan(project(0.5, 0.5, 0).y)
    return Math.max(...calls) - Math.min(...calls)
  })
  // Seen side-on, then end-on after a quarter turn, the building's width on screen changes.
  expect(widths[0]).toBeGreaterThan(widths[1] * 1.2)
  expect(placeModel({ ...prop, kind: 'sign' }, 0.03, model as never, view(0).project, view(0).depth, 1)).toBeUndefined()
})

test('badges use the trail page pictograms, merge crowded neighbours and never overlap', () => {
  expect(glyphFor({ kind: 'restroom' })).toBe('toilet')
  expect(glyphFor({ kind: 'spigot' })).toBe('water')
  expect(glyphFor({ kind: 'kiosk' })).toBe('info')
  expect(glyphFor({ kind: 'sign', glyph: 'P' })).toBe('parking')
  // Only parking and toilets are badged, to keep the scene uncluttered.
  expect(['parking', 'toilet', 'water', 'info'].filter((glyph) => badged(glyph as Badge['glyph']))).toEqual(['parking', 'toilet'])
  const at = (x: number, y: number) => ({ x, y })
  const badge = (glyph: Badge['glyph'], x: number, label: string): Badge => ({ ground: at(x, 100), top: at(x, 90), glyph, label })
  const groups = groupBadges([badge('parking', 0, 'Lot A'), badge('parking', 20, 'Lot B'), badge('parking', 300, 'Lot C'),
    badge('toilet', 10, 'Outhouse')], 40)
  expect(groups.map((g) => g.label)).toEqual(['Lot A; Lot B', 'Lot C', 'Outhouse'])
  expect(groups[0].members).toHaveLength(2)
  const laid = layoutBadges(groups, 10, 6)
  for (const [i, a] of laid.entries()) {
    for (const b of laid.slice(i + 1)) expect(Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y)).toBeGreaterThanOrEqual(23)
    // Badges float above what they mark.
    expect(a.at.y).toBeLessThan(a.top.y)
  }
  // A badge slides off a building rather than hide it.
  const building = { x: 0, y: 74, r: 12 }
  const [moved] = layoutBadges(groupBadges([badge('toilet', 0, 'Outhouse')], 40), 10, 6, [building])
  expect(Math.hypot(moved.at.x - building.x, moved.at.y - building.y)).toBeGreaterThanOrEqual(22)
})

test('parked cars are life size and never fill a lot', () => {
  const meters = 500
  const side = 60 / meters
  const ring: [number, number][] = [[0.5, 0.5], [0.5 + side, 0.5], [0.5 + side, 0.5 + side / 2], [0.5, 0.5 + side / 2]]
  const cars = parkedCars(ring, meters)
  expect(cars.length).toBeGreaterThan(0)
  expect(cars.length).toBeLessThanOrEqual(3)
  const [a, b, c] = cars[0]
  expect(Math.hypot(b[0] - a[0], b[1] - a[1]) * meters).toBeCloseTo(1.9)
  expect(Math.hypot(c[0] - b[0], c[1] - b[1]) * meters).toBeCloseTo(4.6)
})

test('the build writes one area table, small list buckets and optional facility detail', () => {
  const folder = mkdtempSync(join(tmpdir(), 'trail-context-'))
  try {
    const release = 'sample-test'
    const source = {
      format: 'trailcritters-trail-context-v1',
      release,
      areas: [{ name: 'John Wayne National Forest', class: 'forest', aka: ['San Bernardino National Forest'] }],
      trails: {
        'osm-w-1': { a: 0, x: [{ k: 'parking', c: [-117, 34], a: 1 }, { k: 'toilet', c: [-117, 34] }] },
        'osm-w-2': { x: [{ k: 'water', c: [-117, 34], a: 1 }] },
        'osm-w-3': { x: [{ k: 'kiosk', c: [-117, 34] }] },
      },
    } as TrailContextSource
    mkdirSync(join(folder, 'context'))
    writeFileSync(join(folder, 'context', release + '.json.gz'), gzipSync(JSON.stringify(source)))
    const data = readContext(release, join(folder, 'context'))
    expect(contextFacilities(data)['osm-w-1']).toHaveLength(2)
    const dir = writeTrailContext(data, join(folder, 'dist'))
    expect(dir).toBe('/trail-context-v2/' + release)
    const read = (name: string) => JSON.parse(readFileSync(join(folder, 'dist', dir!.slice(1), name), 'utf8'))
    expect(read('areas.json')[read(contextBucket('osm-w-1') + '.json')['osm-w-1'][0]].aka)
      .toEqual(['San Bernardino National Forest'])
    expect(read(contextBucket('osm-w-1') + '.json')['osm-w-1'][1]).toBe('p')
    expect(read(contextBucket('osm-w-2') + '.json')['osm-w-2']).toEqual([-1, 'w'])
    // A trail with neither an area nor a facility at its ends is left out.
    expect(read(contextBucket('osm-w-3') + '.json')['osm-w-3']).toBeUndefined()
    expect(() => read('detail-' + contextBucket('osm-w-1') + '.json')).toThrow()
    writeTrailContext(data, join(folder, 'dist'), true)
    expect(read('detail-' + contextBucket('osm-w-1') + '.json')['osm-w-1']).toHaveLength(2)
    expect(readContext('missing', join(folder, 'context'))).toBeUndefined()
    expect(writeTrailContext(undefined, join(folder, 'dist'))).toBeUndefined()
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test('lots stop at the rim of the cutout', () => {
  const ring: [number, number][] = [[0.9, 0.4], [1.2, 0.4], [1.2, 0.6], [0.9, 0.6]]
  const clipped = clip(ring)
  expect(Math.max(...clipped.map(([u]) => u))).toBeCloseTo(1)
  expect(clipped).toHaveLength(4)
  expect(clip([[1.1, 0.1], [1.3, 0.1], [1.3, 0.3]])).toHaveLength(0)
})

test('hover prefers a standing prop and hits a lot only inside its outline', () => {
  const lot = { x: 50, y: 50, r: 60, label: 'Lot', outline: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 20 }, { x: 0, y: 20 }] }
  const outhouse = { x: 10, y: 12, r: 6, label: 'Outhouse' }
  expect(spotAt([lot, outhouse], 11, 12)?.label).toBe('Outhouse')
  expect(spotAt([lot, outhouse], 60, 10)?.label).toBe('Lot')
  // Inside the old circle but outside the lot itself.
  expect(spotAt([lot, outhouse], 50, 60)).toBeUndefined()
})

test('featured trails are well-equipped day hikes with the most sightings, one per area', () => {
  const at = (k: Facility['k']): Facility => ({ k, c: [0, 0], a: 1 })
  const all = [at('parking'), at('toilet'), at('water')]
  const context: TrailContextSource = {
    format: 'trailcritters-trail-context-v1', release: 'r',
    areas: [
      { name: 'Pinnacles National Park', class: 'national_park' },
      { name: 'Edgewood Park', class: 'park' },
      { name: 'San Elijo Lagoon', class: 'nature_reserve' },
    ],
    trails: {
      busy: { a: 0, x: all }, sameArea: { a: 0, x: all }, edgewood: { a: 1, x: all }, lagoon: { a: 2, x: all },
      noWater: { a: 1, x: all.slice(0, 2) }, farFromCar: { a: 1, x: [{ ...at('parking'), a: undefined }, ...all.slice(1)] },
      throughHike: { a: 1, x: all }, county: { x: all }, thinGuide: { a: 1, x: all },
    },
  }
  const trail = (id: string, visits: number, miles = 3, rich = true): FeaturedCandidate =>
    ({ id, name: id, anchor: [0, 0], rich, equipped: !['noWater', 'farFromCar'].includes(id),
      length_m: miles * 1609.344, visits, species: Math.round(visits / 2) })
  const candidates = [
    trail('sameArea', 500), trail('lagoon', 300), trail('busy', 900), trail('edgewood', 800),
    // Each of these has more sightings but is not a well-equipped day hike in a named area.
    trail('noWater', 5000), trail('farFromCar', 5000), trail('throughHike', 5000, 40), trail('county', 5000),
    trail('thinGuide', 5000, 3, false),
  ]
  const featured = featuredTrails(candidates, context)
  expect(featured?.map((t) => [t.id, t.area, t.count])).toEqual([
    ['busy', 'Pinnacles National Park', 450], ['edgewood', 'Edgewood Park', 400], ['lagoon', 'San Elijo Lagoon', 150],
  ])
  // Fewer than three qualifying trails keep the release's own list.
  expect(featuredTrails(candidates.filter((t) => t.id !== 'lagoon'), context)).toBeUndefined()
  expect(featuredTrails(candidates, undefined)).toBeUndefined()
})

test('trailhead chips keep amenities at opposite ends separate and list junction amenities along the trail', () => {
  const west: Point = [-122.29, 37.47], junction: Point = [-122.285, 37.47], east: Point = [-122.28, 37.47]
  const parking: Facility = { k: 'parking', c: west, a: 1 }
  const toilet: Facility = { k: 'toilet', c: east, a: 1 }
  const water: Facility = { k: 'water', c: junction, a: 1 }
  expect(trailheads([[west, junction], [junction, east], [east, junction]], [parking, toilet, water])
    .map(({ name, flags }) => ({ name, flags })))
    .toEqual([{ name: 'West end', flags: 'p' }, { name: 'East end', flags: 't' }, { name: 'Along the trail', flags: 'w' }])
})

// About 88 m per 0.001 degree of longitude at 37.5 degrees north.
const at = (meters: number, north = 0): Point => [-122.3 + meters / 88_000, 37.5 + north / 111_000]

test('pieces that stop short of each other and short copies beside the trail are not trail ends', () => {
  // One 2 km trail stored as two lines with a 20 m gap, plus a 60 m copy 25 m to the side.
  const lines: Point[][] = [[at(0), at(1000)], [at(1020), at(2000)], [at(500, 25), at(560, 25)]]
  expect(trailEnds(lines)).toEqual([at(0), at(2000)])
  // A real branch keeps its own end.
  expect(trailEnds([...lines, [at(1000), at(1000, 800)]])).toHaveLength(3)
  // A loop has none.
  expect(trailEnds([[at(0), at(500), at(500, 500), at(0, 30)]])).toEqual([])
})

test('a branched trail lists only the ends with amenities, by compass direction', () => {
  const lines: Point[][] = [[at(0), at(2000)], [at(1000), at(1000, 2000)]]
  const parking: Facility = { k: 'parking', c: at(2000), a: 1 }
  const toilet: Facility = { k: 'toilet', c: at(1000, 2000), a: 1 }
  expect(trailheads(lines, [parking, toilet]).map(({ name, flags }) => ({ name, flags })))
    .toEqual([{ name: 'North end', flags: 't' }, { name: 'Southeast end', flags: 'p' }])
})

test('chip readouts count and describe the facilities they stand for', () => {
  const lots: Facility[] = [
    { k: 'parking', c: at(0), a: 1, n: [12, 12], s: 'paved' },
    { k: 'parking', c: at(10), a: 1 },
    { k: 'toilet', c: at(0), a: 1, t: 'restroom' },
  ]
  expect(chipDetail('p', lots)).toEqual(['2 parking lots', 'Parking · 12 spaces · paved', 'Parking'])
  expect(chipDetail('t', lots)).toEqual(['Restroom'])
  expect(chipDetail('w', lots)).toEqual([])
})
