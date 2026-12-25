import type { Grid } from '../terrain-data'
import type { Point } from '../model'
import {
  bearing, climb, climbStep, gridElevation, matchRoute, meters, nearestOnLines, secondsAt, stretch, walkSeconds,
  type Climb, type HikePath, type Match, type Profile, type Route, type Trip,
} from './route'

// Turns GPS fixes into a recorded hike. No browser APIs, so every rule here
// runs in unit tests.

export type Fix = {
  point: Point
  /** Radius in meters the position is good to. */
  accuracy: number
  /** Meters above sea level, when the device reports it. */
  altitude?: number
  /** Milliseconds since 1970. */
  time: number
}
/** Longitude, latitude, time in milliseconds, and elevation in meters. */
export type TrackPoint = [number, number, number, number | null]
export type Waypoint = {
  id: string
  point: Point
  time: number
  kind: 'mark' | 'photo' | 'sighting'
  label: string
}
export type Hike = {
  id: string
  trailId: string
  trailName: string
  area: string
  release: string
  path: Pick<HikePath, 'points' | 'kind' | 'whole'>
  /** Every line of the trail, so a spur is not "off the trail". */
  lines: Point[][]
  /** The terrain grid that covers it. */
  terrainId: string
  trip: Trip
  reverse: boolean
  status: 'recording' | 'paused' | 'done'
  startedAt: number
  endedAt?: number
  pausedAt?: number
  /** Time spent in manual pauses. */
  pausedMs: number
  /** Leave stops out of moving time. */
  autoPause: boolean
  /** One entry per unbroken stretch of recording. */
  track: TrackPoint[][]
  distance: number
  movingMs: number
  /** What the walking model predicts for the ground covered, to learn this hiker's speed. */
  expectedSeconds: number
  climb: Climb
  /** Elevation comes from one source for a whole hike: mixing them invents climbing. */
  elevationSource?: 'terrain' | 'gps'
  /** Meters added along the trail while the phone was locked and sent no positions. */
  filled: number
  /** Meters along the route. */
  s?: number
  /** The hiker has reached the trail at least once. */
  joined: boolean
  waypoints: Waypoint[]
  name: string
  notes: string
}
/** What only matters while the hike is on screen. */
export type Live = {
  fix?: Fix
  match?: Match
  /** Direction of travel, from movement. */
  heading?: number
  headingFrom?: Point
  /** The nearest point of the trail, and how far it is. */
  nearest?: { offset: number; point: Point }
  offSince?: number
  farSince?: number
  offRoute: boolean
  muted: boolean
  /** Fixes in a row too far away to have walked. */
  jumps: number
}
export const freshLive = (): Live => ({ offRoute: false, muted: false, jumps: 0 })

export const usableAccuracy = 50
/**
 * Past this, a position is an area and not a place. Phones report it when precise location is off
 * or GPS hasn't started, and computers when they guess from Wi-Fi or the internet connection.
 */
export const roughAccuracy = 200
export const isRough = (fix: Pick<Fix, 'accuracy'> | undefined) => !!fix && fix.accuracy > roughAccuracy
const nearTrail = 30
const farFromTrail = 50
const maxSpeed = 12
const slowest = 0.25
/** Phones stop sending positions while locked; a silence this long is a gap, not a rest. */
const gapMs = 60_000

/** Updates the off-route state. AllTrails warns past 50 m; a small, lasting drift counts too. */
export function checkRoute(live: Live, fix: Fix, joined: boolean) {
  const offset = live.nearest?.offset
  if (offset === undefined || !joined) return
  if (offset <= Math.max(nearTrail, fix.accuracy)) {
    live.offSince = live.farSince = undefined
    live.offRoute = live.muted = false
    return
  }
  live.offSince ??= fix.time
  if (offset > farFromTrail + fix.accuracy) live.farSince ??= fix.time
  else live.farSince = undefined
  live.offRoute ||= fix.time - live.offSince >= 60_000 ||
    (live.farSince !== undefined && fix.time - live.farSince >= 10_000)
}

function elevation(hike: Hike, grid: Grid | undefined, fix: Fix) {
  hike.elevationSource ??= gridElevation(grid, fix.point) !== undefined ? 'terrain'
    : fix.altitude !== undefined ? 'gps' : undefined
  return hike.elevationSource === 'terrain' ? gridElevation(grid, fix.point)
    : hike.elevationSource === 'gps' ? fix.altitude : undefined
}

/** Adds one fix to the hike. Returns true when the recorded track changed. */
export function addFix(hike: Hike, live: Live, route: Route, grid: Grid | undefined, fix: Fix): boolean {
  if (live.fix && fix.time <= live.fix.time) return false
  const heardAt = live.fix?.time
  live.fix = fix
  if (fix.accuracy > usableAccuracy) return false

  if (!live.headingFrom) live.headingFrom = fix.point
  else if (meters(live.headingFrom, fix.point) > Math.max(15, fix.accuracy)) {
    live.heading = bearing(live.headingFrom, fix.point)
    live.headingFrom = fix.point
  }
  const previous = hike.s
  live.match = matchRoute(route, fix.point, previous, live.heading)
  live.nearest = nearestOnLines(fix.point, hike.lines)
  const near = Math.max(nearTrail, fix.accuracy)
  const wasOn = hike.joined && previous !== undefined
  if (live.match.offset <= near) {
    hike.joined = true
    hike.s = live.match.s
  }
  checkRoute(live, fix, hike.joined)
  if (hike.status !== 'recording') return false

  const z = elevation(hike, grid, fix)
  const point: TrackPoint = [...fix.point, fix.time, z === undefined ? null : Math.round(z * 10) / 10]
  const segment = hike.track[hike.track.length - 1]
  const last = segment?.[segment.length - 1]
  if (!last) {
    if (segment) segment.push(point)
    else hike.track.push([point])
    if (z !== undefined) climb(hike.climb, z, climbStep[hike.elevationSource!])
    return true
  }
  const from: Point = [last[0], last[1]], ms = fix.time - last[2]
  const straight = meters(from, fix.point)
  if (straight < Math.max(5, fix.accuracy * 0.6)) return false
  if (straight / (ms / 1000) > maxSpeed) {
    // One wild fix is noise. Several that agree mean the hiker really is there, as after a drive.
    if (++live.jumps < 3) return false
    live.jumps = 0
    hike.track.push([point])
    return true
  }
  live.jumps = 0

  let walked = straight
  const along = wasOn && live.match.offset <= near ? Math.abs(live.match.s - previous!) : 0
  const silent = fix.time - (heardAt ?? last[2]) > gapMs && straight > 50
  if (silent && along > straight && along / (ms / 1000) < 3) {
    // Fill a locked-phone gap with the trail between, rather than a straight line across it.
    const inner = stretch(route, previous!, live.match.s).slice(1, -1)
    let done = 0, at = from
    for (const step of inner) {
      done += meters(at, step)
      at = step
      const height = hike.elevationSource === 'terrain' ? gridElevation(grid, step) : undefined
      if (height !== undefined) climb(hike.climb, height)
      segment.push([step[0], step[1], Math.round(last[2] + ms * Math.min(1, done / along)),
        height === undefined ? null : Math.round(height * 10) / 10])
    }
    walked = along
    hike.filled += along
  }
  segment.push(point)
  hike.distance += walked
  const expected = walkSeconds(walked, z !== undefined && last[3] !== null ? z - last[3] : 0)
  hike.expectedSeconds += expected
  // After a rest, count only the walking since: the stop itself isn't moving time.
  hike.movingMs += walked / (ms / 1000) >= slowest ? ms : Math.min(ms, expected * 1000)
  if (z !== undefined) climb(hike.climb, z, climbStep[hike.elevationSource!])
  return true
}

export function pause(hike: Hike, now: number) {
  if (hike.status !== 'recording') return
  hike.status = 'paused'
  hike.pausedAt = now
}
export function resume(hike: Hike, now: number) {
  if (hike.status !== 'paused') return
  hike.status = 'recording'
  hike.pausedMs += now - (hike.pausedAt ?? now)
  hike.pausedAt = undefined
  // Ground covered while paused is not part of the hike.
  if (hike.track[hike.track.length - 1]?.length) hike.track.push([])
}
export function finish(hike: Hike, now: number) {
  if (hike.status === 'paused') hike.pausedMs += now - (hike.pausedAt ?? now)
  hike.pausedAt = undefined
  hike.status = 'done'
  hike.endedAt = now
  hike.track = hike.track.filter((segment) => segment.length)
}

/** Time since the start without manual pauses. */
export const elapsedMs = (hike: Hike, now: number) =>
  (hike.endedAt ?? hike.pausedAt ?? now) - hike.startedAt - hike.pausedMs
export const movingMs = (hike: Hike, now: number) =>
  hike.autoPause ? Math.min(hike.movingMs, elapsedMs(hike, now)) : elapsedMs(hike, now)

/**
 * How this hiker's pace compares with the walking model. Ten minutes of the
 * model's pace are mixed in, so the first few steps don't swing the estimate.
 */
export function paceFactor(hike: Hike) {
  return Math.max(0.5, Math.min(3, (hike.movingMs / 1000 + 600) / (hike.expectedSeconds + 600)))
}
export function remaining(hike: Hike, route: Route, profile: Profile) {
  const s = hike.s ?? 0
  return { meters: route.length - s, seconds: (secondsAt(profile, route.length) - secondsAt(profile, s)) * paceFactor(hike) }
}

/** Aim to finish this long before sunset. */
const daylightMargin = 30 * 60_000
/**
 * On the way out of an out-and-back: the latest time to turn around and still
 * be back before sunset, assuming the walk so far takes as long in reverse.
 */
export function turnaroundBy(hike: Hike, route: Route, profile: Profile, now: number, sunset: number) {
  if (!route.outBack || hike.s === undefined || hike.s >= route.length / 2) return undefined
  const back = (secondsAt(profile, route.length) - secondsAt(profile, route.length - hike.s)) * paceFactor(hike) * 1000
  return now + (sunset - daylightMargin - now - back) / 2
}
