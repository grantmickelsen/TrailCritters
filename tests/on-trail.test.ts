import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { describe, expect, test } from 'vitest'
import type { Guide, Hike as RouteHike, Point, Trail } from '../src/model'
import type { Grid } from '../src/terrain-data'
import { findForks, makeCues, passes, type Network } from '../src/on-trail/cues'
import { arrival, carFor, destination, directionsUrl, makeDrive, mapsApps } from '../src/on-trail/drive'
import { clockLabel, durationLabel, nearLabel, paceLabel } from '../src/on-trail/format'
import { toGpx } from '../src/on-trail/gpx'
import { allHikes, deleteHike, hikePhotos, saveHike, savePhoto, unfinishedHike } from '../src/on-trail/hike-store'
import { trailTiles } from '../src/on-trail/offline-map'
import { makePlan, startsAtFarEnd } from '../src/on-trail/plan'
import {
  bearing, contours, gridElevation, hikePath, makeProfile, makeRoute, matchRoute, meters, metersPerDegree, pathLength,
  pointAt, rotateLoop, secondsAt, walkSeconds,
} from '../src/on-trail/route'
import {
  addFix, elapsedMs, finish, freshLive, movingMs, pause, remaining, resume, turnaroundBy, type Fix, type Hike,
} from '../src/on-trail/tracker'

const release = 'sample-2026-12-18059777d8d0'
const trails: Record<string, Trail> = JSON.parse(readFileSync(`public/data/${release}/trail-0.json`, 'utf8'))
const grids: Record<string, Grid> = JSON.parse(gunzipSync(readFileSync(`public/terrain/${release}/0.bin`)).toString())
const trail = (name: string) => Object.values(trails).find((t) => t.name === name)!

const origin: Point = [-120, 38]
const [mx, my] = metersPerDegree(38)
/** Meters east and north of a fixed point. */
const at = (x: number, y: number): Point => [origin[0] + x / mx, origin[1] + y / my]
const straight = Array.from({ length: 21 }, (_, i) => at(0, i * 100))
const start = Date.UTC(2026, 11, 20, 18)

function hikeOn(points: Point[], trip: 'one-way' | 'out-back' = 'one-way', lines = [points]) {
  const path = hikePath(lines)!
  const hike: Hike = {
    id: 'h', trailId: 't', trailName: 'Test', area: '', release: '', path, lines, terrainId: 't', trip, reverse: false,
    status: 'recording', startedAt: start, pausedMs: 0, autoPause: true, track: [], distance: 0, movingMs: 0,
    expectedSeconds: 0, climb: { gain: 0, loss: 0 }, filled: 0, joined: false, waypoints: [], name: 'Test', notes: '',
  }
  const route = makeRoute(path, trip, false), live = freshLive()
  let time = start
  const go = (point: Point, seconds: number, extra: Partial<Fix> = {}) => {
    time += seconds * 1000
    return addFix(hike, live, route, undefined, { point, accuracy: 8, time, ...extra })
  }
  return { hike, live, route, go, now: () => time }
}

describe('the walk along a trail', () => {
  test('every sample trail gives a continuous path no longer than its mapped lines allow', () => {
    for (const { name, lines, length_m } of Object.values(trails)) {
      const path = hikePath(lines)!
      const gaps = path.points.slice(1).map((point, i) => meters(path.points[i], point))
      const longest = Math.max(...lines.flatMap((line) => line.slice(1).map((point, i) => meters(line[i], point))))
      expect(Math.max(...gaps), name).toBeLessThanOrEqual(Math.max(longest, 15) + 1)
      expect(pathLength(path.points), name).toBeGreaterThan(length_m * 0.5)
      expect(pathLength(path.points), name).toBeLessThan(length_m * 1.2)
    }
  })
  test('a loop beside a stray scrap of trail is the walk', () => {
    const ring = [at(0, 0), at(300, 0), at(300, 300), at(0, 300), at(0, 0)]
    const path = hikePath([[at(-60, 0), at(-59, 0)], ring])!
    expect(path).toMatchObject({ kind: 'loop', whole: false })
    expect(path.points).toEqual(ring)
    expect(hikePath([[at(0, 0), at(5, 0)], [at(900, 0), at(904, 0)]])?.points).toHaveLength(2)
  })
  test('a branching trail follows its longest way through', () => {
    const spur = [at(0, 1000), at(300, 1000)]
    const path = hikePath([straight, spur])!
    expect(path.whole).toBe(false)
    expect(pathLength(path.points)).toBeCloseTo(2000, -1)
  })
  test('a stem to a loop walks out, around and back', () => {
    const loop = [at(0, 500), at(200, 600), at(0, 800), at(-200, 600), at(0, 500)]
    const path = hikePath([[at(0, 0), at(0, 500)], loop])!
    expect(path.kind).toBe('lollipop')
    expect(pathLength(path.points)).toBeCloseTo(1000 + pathLength(loop), -1)
    // Already a round trip, so out-and-back does not double it.
    expect(makeRoute(path, 'out-back', false).length).toBeCloseTo(pathLength(path.points), 3)
  })
  test('a loop starts at the trailhead the hiker uses', () => {
    const loop = [at(0, 0), at(400, 0), at(400, 400), at(0, 400), at(0, 0)]
    const path = hikePath([loop])!
    expect(path.kind).toBe('loop')
    const turned = rotateLoop(path.points, at(390, 410))
    expect(turned[0]).toEqual(at(400, 400))
    expect(turned.at(-1)).toEqual(turned[0])
    expect(pathLength(turned)).toBeCloseTo(1600, 0)
  })
  test('out and back tells the way out from the way home', () => {
    const route = makeRoute(hikePath([straight])!, 'out-back', false)
    expect(route.length).toBeCloseTo(4000, -1)
    expect(matchRoute(route, at(5, 1500), 1480, 0).s).toBeCloseTo(1500, -1)
    expect(matchRoute(route, at(5, 1500), 2480, 180).s).toBeCloseTo(2500, -1)
    // Turning around early at 1,500 m leaves 1,400 m to walk, not 2,600.
    expect(matchRoute(route, at(5, 1400), 1500, 180).s).toBeCloseTo(2600, -1)
  })
})

describe('recording', () => {
  test('distance, moving time and what is left', () => {
    const { hike, route, go } = hikeOn(straight)
    for (let y = 0; y <= 1000; y += 10) go(at(3, y), 8)
    expect(hike.distance).toBeCloseTo(1000, -1)
    expect(movingMs(hike, start + 9e9)).toBeCloseTo(800_000, -4)
    expect(remaining(hike, route, makeProfile(route, undefined)).meters).toBeCloseTo(1000, -1)
  })
  test('standing still with a jittery GPS adds no distance or moving time', () => {
    const { hike, go } = hikeOn(straight)
    for (let i = 0; i < 300; i++) go(at((i % 3) * 2, 100 + (i % 2) * 2), 2)
    expect(hike.distance).toBe(0)
    expect(hike.movingMs).toBe(0)
  })
  test('a rest is left out of moving time unless auto-pause is off', () => {
    const { hike, go, now } = hikeOn(straight)
    for (let y = 0; y <= 100; y += 10) go(at(0, y), 8)
    for (let i = 0; i < 60; i++) go(at(0, 100), 10)
    for (let y = 110; y <= 200; y += 10) go(at(0, y), 8)
    expect(hike.filled).toBe(0)
    expect(movingMs(hike, now())).toBeLessThan(180_000)
    hike.autoPause = false
    expect(movingMs(hike, now())).toBe(elapsedMs(hike, now()))
  })
  test('a poor or impossible fix is ignored', () => {
    const { hike, go } = hikeOn(straight)
    go(at(0, 0), 1)
    go(at(0, 400), 5, { accuracy: 300 })
    go(at(5000, 0), 5)
    go(at(0, 10), 5)
    expect(hike.distance).toBeCloseTo(10, 0)
  })
  test('ground covered while paused is not counted', () => {
    const { hike, go, now } = hikeOn(straight)
    for (let y = 0; y <= 100; y += 10) go(at(0, y), 8)
    pause(hike, now())
    for (let y = 110; y <= 500; y += 10) go(at(0, y), 8)
    resume(hike, now())
    for (let y = 510; y <= 600; y += 10) go(at(0, y), 8)
    expect(hike.distance).toBeCloseTo(190, -1)
    expect(hike.track).toHaveLength(2)
    expect(hike.pausedMs).toBe(320_000)
    finish(hike, now())
    expect(elapsedMs(hike, now() + 1e6)).toBeLessThan(180_000)
  })
  test('a locked-phone gap follows the trail and is reported as filled in', () => {
    // A U-shaped trail: straight across is 200 m, along the trail is 2,200 m.
    const { hike, go } = hikeOn([at(0, 0), at(0, 500), at(0, 1000), at(200, 1000), at(200, 500), at(200, 0)])
    go(at(0, 0), 1)
    go(at(0, 10), 8)
    go(at(200, 10), 2400)
    expect(hike.distance).toBeCloseTo(2190, -2)
    expect(hike.filled).toBeCloseTo(2180, -2)
    expect(hike.track[0].length).toBeGreaterThan(5)
  })
})

describe('the off-trail warning', () => {
  test('waits for a real detour, stays quiet when muted, and re-arms on the trail', () => {
    const { live, go } = hikeOn(straight)
    // Walking in from the parking lot is not a wrong turn.
    for (let x = 400; x > 0; x -= 20) go(at(x, 0), 15)
    expect(live.offRoute).toBe(false)
    go(at(0, 0), 10)
    go(at(80, 0), 60)
    expect(live.offRoute).toBe(false)
    go(at(90, 0), 12)
    expect(live.offRoute).toBe(true)
    live.muted = true
    go(at(100, 0), 10)
    expect(live.muted).toBe(true)
    go(at(5, 0), 60)
    expect(live).toMatchObject({ offRoute: false, muted: false })
  })
  test('a smaller drift counts after a minute', () => {
    const { live, go } = hikeOn(straight)
    go(at(0, 0), 1)
    go(at(42, 0), 10)
    go(at(42, 20), 40)
    expect(live.offRoute).toBe(false)
    go(at(42, 40), 25)
    expect(live.offRoute).toBe(true)
  })
  test('a spur of the same trail is still the trail', () => {
    const { live, go } = hikeOn(straight, 'one-way', [straight, [at(0, 1000), at(300, 1000)]])
    go(at(0, 1000), 1)
    for (let x = 20; x <= 300; x += 20) go(at(x, 1000), 15)
    expect(live.offRoute).toBe(false)
  })
})

describe('climb and time', () => {
  test('climb along the terrain agrees with the catalog', () => {
    for (const name of ['Lassen Peak Trail', 'Golden Canyon Trail', 'Rubicon Trail at Emerald Bay']) {
      const item = trail(name)
      const route = makeRoute(hikePath(item.lines)!, 'one-way', false)
      const forward = makeProfile(route, grids[item.id]).gain!
      const back = makeProfile(makeRoute(hikePath(item.lines)!, 'one-way', true), grids[item.id]).gain!
      const nearest = Math.min(Math.abs(forward - item.gain_m!), Math.abs(back - item.gain_m!))
      expect(nearest, `${name} ${forward} ${back} ${item.gain_m}`).toBeLessThan(item.gain_m! * 0.25)
    }
  })
  test('walking time follows Tobler and slows for hills', () => {
    expect(walkSeconds(1000, 0) / 60).toBeCloseTo(11.9, 0)
    expect(walkSeconds(1000, 200)).toBeGreaterThan(walkSeconds(1000, -100))
  })
  test('the turnaround time leaves daylight for the way back', () => {
    const { hike, route, go, now } = hikeOn(straight, 'out-back')
    for (let y = 0; y <= 1000; y += 10) go(at(0, y), 8)
    const profile = makeProfile(route, undefined), sunset = now() + 3 * 3600_000
    const turn = turnaroundBy(hike, route, profile, now(), sunset)!
    const back = (secondsAt(profile, route.length) - secondsAt(profile, route.length - hike.s!)) * 1000
    expect(turn).toBeGreaterThan(now())
    expect(turn + (turn - now()) + back).toBeLessThan(sunset - 25 * 60_000)
  })
  test('contours sit at their own height', () => {
    const grid = grids[trail('Lassen Peak Trail').id]
    const sets = contours(grid, 200)
    expect(sets.length).toBeGreaterThan(3)
    for (const { feet, lines } of sets)
      expect(gridElevation(grid, lines[0][0])! / 0.3048).toBeCloseTo(feet, -1)
  })
})

describe('directions', () => {
  const crossing: Network = {
    ways: [
      { line: straight, kind: 'path', bridge: false },
      { line: [at(-300, 505), at(0, 505), at(300, 505)], kind: 'path', bridge: false },
      { line: [at(0, 1200), at(150, 1500)], kind: 'path', bridge: false },
      { line: [at(-300, 800), at(300, 800)], kind: 'secondary', bridge: true },
    ],
    names: [{ line: [at(0, 1200), at(150, 1500)], name: 'Wrong Way Trail' }],
  }
  const cuesOn = (points: Point[], network: Network, trip: 'one-way' | 'out-back' = 'one-way', reverse = false) => {
    const forks = findForks(points, network, 'Test')!
    return makeCues(makeRoute(hikePath([points])!, trip, reverse), forks, [])
  }
  test('straight past a crossing, and which side to keep at a split', () => {
    expect(cuesOn(straight, crossing).map(({ kind, text }) => [kind, text])).toEqual([
      ['straight', 'Continue straight past the unnamed path'],
      ['left', 'Keep left at Wrong Way Trail'],
      ['end', 'End of the trail'],
    ])
  })
  test('turns flip on the way back', () => {
    const corner = [at(0, 0), at(0, 300), at(0, 600), at(300, 600), at(600, 600)]
    const network: Network = { names: [], ways: [{ line: corner, kind: 'path', bridge: false },
      { line: [at(0, 600), at(0, 900)], kind: 'track', bridge: false }] }
    expect(cuesOn(corner, network, 'out-back').map((cue) => cue.text)).toEqual([
      'Turn right at the dirt road', 'Turn around at the end of the trail',
      'Turn left at the dirt road', 'Back at the start',
    ])
  })
  test('no directions where the basemap and the trail disagree', () => {
    const shifted = straight.map(([x, y]): Point => [x + 40 / mx, y])
    expect(findForks(straight, { ways: [{ line: shifted, kind: 'path', bridge: false }], names: [] }, 'Test')).toBeUndefined()
  })
  test('a point on an out-and-back is passed twice', () => {
    const route = makeRoute(hikePath([straight])!, 'out-back', false)
    expect(passes(route, at(10, 500), 15).map(({ s }) => Math.round(s / 10) * 10)).toEqual([500, 3500])
  })
})

test('the saved map covers the trail and stays bounded on very long ones', () => {
  const short = trailTiles(trail('Mist Trail').lines)
  expect(short.zoom).toBe(14)
  expect(short.tiles.length).toBeLessThan(40)
  const long = trailTiles([[[-120, 35], [-120, 41]]])
  expect(long.zoom).toBeLessThan(14)
  expect(long.tiles.length).toBeLessThanOrEqual(400)
})

test('GPX holds every segment and escapes names', () => {
  const { hike, go, now } = hikeOn(straight)
  for (let y = 0; y <= 50; y += 10) go(at(0, y), 8)
  pause(hike, now())
  resume(hike, now())
  go(at(0, 100), 30)
  hike.name = 'Ridge <& "Fire" Road>'
  hike.waypoints = [{ id: 'w', kind: 'mark', label: 'Water & shade', point: at(0, 20), time: start }]
  const gpx = toGpx(hike)
  expect(gpx.match(/<trkseg>/g)).toHaveLength(2)
  expect(gpx.match(/<trkpt /g)).toHaveLength(7)
  expect(gpx).toContain('Ridge &#60;&#38; &#34;Fire&#34; Road&#62;')
  expect(gpx).toContain('Water &#38; shade')
})

test('an unfinished hike can be found again, and deleting one removes its photos', async () => {
  const { hike } = hikeOn(straight)
  await saveHike(hike)
  await savePhoto({ id: 'p', hikeId: hike.id, type: 'image/png', image: new ArrayBuffer(1) })
  expect((await unfinishedHike())?.id).toBe('h')
  finish(hike, start + 1000)
  await saveHike(hike)
  expect(await unfinishedHike()).toBeUndefined()
  expect(await hikePhotos('h')).toHaveLength(1)
  await deleteHike('h')
  expect(await allHikes()).toHaveLength(0)
  expect(await hikePhotos('h')).toHaveLength(0)
})

test('labels read the way hikers say them', () => {
  expect([nearLabel(12), nearLabel(100), nearLabel(1609.344)]).toEqual(['40 ft', '350 ft', '1.0 mi'])
  expect([clockLabel(2527), durationLabel(7500), durationLabel(5)]).toEqual(['0:42:07', '2 h 5 min', '1 min'])
  expect([paceLabel(1609.344, 1234), paceLabel(5, 100)]).toEqual(['20:34', '–'])
  expect(Math.round(bearing(at(0, 0), at(100, 100)))).toBe(45)
  expect(pointAt(makeRoute(hikePath([straight])!, 'one-way', false), 250)[1]).toBeCloseTo(at(0, 250)[1], 6)
})

describe('the drive to a trail', () => {
  const line = { points: [at(0, 0), at(0, 1000), at(0, 2000)], kind: 'line' as const, whole: true }
  const lot = (x: number, y: number) => ({ k: 'parking' as const, c: at(x, y) })
  test('goes to the lot nearest the start of the walk', () => {
    const to = destination({ path: line, lines: [line.points] }, [lot(300, 0), lot(-90, 0), lot(500, 2000)])
    expect(to).toMatchObject({ point: at(-90, 0), reaches: 'start' })
    expect(to.walk).toBeCloseTo(90, 0)
  })
  test('uses a lot partway along when neither end has one, and the start when nothing is mapped', () => {
    const far = { ...line, points: [at(0, 0), at(0, 5000), at(0, 9000)] }
    expect(destination({ path: far, lines: [far.points] }, [lot(100, 4500)])).toMatchObject({ point: at(100, 4500), reaches: 'trail' })
    expect(destination({ path: line, lines: [line.points] }, [lot(9000, 0)])).toEqual({ point: at(0, 0), walk: 0, reaches: 'start' })
  })
  test('joins a loop wherever its lot is', () => {
    const ring = { points: [at(0, 0), at(3000, 0), at(3000, 3000), at(0, 3000), at(0, 0)], kind: 'loop' as const, whole: true }
    expect(destination({ path: ring, lines: [ring.points] }, [lot(3050, 1500)])).toMatchObject({ point: at(3050, 1500), reaches: 'start' })
  })
  test('arrives at any part of the walk, but not on a rough position', () => {
    const plan = { guide: { trail: { id: 't' } }, name: 'T', path: line, lines: [line.points] } as never
    const trip = makeDrive(plan, at(-90, 0), 'google')
    const fix = (x: number, y: number, accuracy = 10) => ({ point: at(x, y), accuracy, time: 0 })
    expect(arrival(trip, fix(-100, 0)).here).toBe(true)
    expect(arrival(trip, fix(200, 1900)).here).toBe(true)
    expect(arrival(trip, fix(-100, 0, 2000)).here).toBe(false)
    expect(arrival(trip, fix(9000, 0))).toMatchObject({ here: false })
    expect(arrival(trip, fix(9000, 0)).away).toBeCloseTo(9090, -1)
  })
  test('offers Apple Maps only on Apple devices, and writes latitude first', () => {
    expect(mapsApps('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0)')).toEqual(['apple', 'google'])
    expect(mapsApps('Mozilla/5.0 (Linux; Android 16)')).toEqual(['google'])
    expect(directionsUrl('google', [-119.5, 37.7])).toContain('destination=37.700000,-119.500000&travelmode=driving')
    expect(directionsUrl('apple', [-119.5, 37.7], 'foot')).toContain('daddr=37.700000,-119.500000&dirflg=w')
  })
  test('a car from another trail or another day is not this one', () => {
    const now = 1e12, saved = { point: at(50, 0), time: now - 3_600_000 }
    expect(carFor(saved, [line.points], now, 12)).toBe(saved)
    expect(carFor({ ...saved, time: now - 13 * 3_600_000 }, [line.points], now, 12)).toBeUndefined()
    expect(carFor({ ...saved, point: at(20_000, 0) }, [line.points], now, 12)).toBeUndefined()
  })
})

describe('the plan from a trail page', () => {
  const segments = {
    shared: { line: [at(0, 0), at(0, 500)] },
    west: { line: [at(0, 500), at(-300, 800), at(0, 1100)] },
    east: { line: [at(0, 500), at(300, 800), at(0, 1100)] },
  }
  const guide = {
    trail: { id: 't', name: 'Test', lines: [segments.shared.line], hike: { id: 'h', title: 'Falls', segments } as unknown as RouteHike },
  } as unknown as Guide
  const option = (steps: string[]) => ({ id: 'o', title: 'Loop', steps }) as unknown as RouteHike['options'][number]

  test('a route option is walked in its own order and direction', () => {
    const plan = makePlan(guide, option(['shared', 'west', '-east', '-shared']))!
    expect(plan.path.kind).toBe('lollipop')
    expect(plan.path.points[0]).toEqual(at(0, 0))
    expect(plan.path.points.at(-1)).toEqual(at(0, 0))
    expect(pathLength(plan.path.points)).toBeCloseTo(1000 + 4 * Math.hypot(300, 300), 0)
    expect(plan.lines).toHaveLength(3)
    expect(plan.terrainId).toBe('h')
    expect(plan.terrainIds).toEqual(['t', 'h'])
    expect(makePlan(guide, option(['west', '-east']))!.path.kind).toBe('loop')
  })
  test('it begins at the hiker’s end, or else at the parking', () => {
    const path = hikePath([straight])!, parking = [{ k: 'parking' as const, c: at(50, 1990) }]
    expect(startsAtFarEnd(path)).toBe(false)
    expect(startsAtFarEnd(path, parking)).toBe(true)
    expect(startsAtFarEnd(path, [{ k: 'toilet', c: at(0, 0) }, { k: 'toilet', c: at(0, 1900) }, { k: 'water', c: at(0, 1950) }])).toBe(true)
    expect(startsAtFarEnd(path, parking, at(20, 10))).toBe(false)
    expect(startsAtFarEnd(path, parking, at(90_000, 0))).toBe(true)
  })
  test('without an option it is the named trail', () => {
    const plan = makePlan(guide)!
    expect(plan.path.points).toEqual(segments.shared.line)
    expect(plan.terrainId).toBe('t')
  })
})
