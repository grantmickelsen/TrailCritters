import { writable } from 'svelte/store'
import type { Facility } from '../context'
import type { Point } from '../model'
import { startsAtFarEnd, type Plan } from './plan'
import { makeRoute, meters, nearestOnLines, pointAt } from './route'
import { isRough, type Fix } from './tracker'

// The time between choosing a trail and walking it: where to drive, the hike
// waiting when the hiker comes back from their maps app, and where they parked.

export type MapsApp = 'apple' | 'google'
export const mapsNames: Record<MapsApp, string> = { apple: 'Apple Maps', google: 'Google Maps' }
/** Apple's own app is worth offering only where it is installed. Google's link opens anywhere. */
export const mapsApps = (agent = navigator.userAgent): MapsApp[] =>
  /iPhone|iPad|Macintosh/.test(agent) ? ['apple', 'google'] : ['google']
export function directionsUrl(app: MapsApp, [lng, lat]: Point, on: 'wheels' | 'foot' = 'wheels') {
  const to = `${lat.toFixed(6)},${lng.toFixed(6)}`
  return app === 'apple' ? `https://maps.apple.com/?daddr=${to}&dirflg=${on === 'foot' ? 'w' : 'd'}`
    : `https://www.google.com/maps/dir/?api=1&destination=${to}&travelmode=${on === 'foot' ? 'walking' : 'driving'}`
}

export type Destination = {
  point: Point
  lot?: Facility
  /** Meters from the lot to the walk's start, or to the trail when the start has no lot. */
  walk: number
  /** What the walk from the lot leads to. */
  reaches: 'start' | 'trail'
}
const longestWalk = 800
/** Where to drive: the lot nearest the start, else one near any of the trail, else the start itself. */
export function destination({ path, lines }: Pick<Plan, 'path' | 'lines'>, facilities: Facility[] = []): Destination {
  const { kind, points } = path
  const start = startsAtFarEnd(path, facilities) ? points[points.length - 1] : points[0]
  const lots = facilities.filter(({ k }) => k === 'parking')
  const closest = (away: (point: Point) => number) => {
    let best: { lot: Facility; walk: number } | undefined
    for (const lot of lots) {
      const walk = away(lot.c)
      if (walk <= longestWalk && (!best || walk < best.walk)) best = { lot, walk }
    }
    return best
  }
  // A loop can be joined anywhere, so its start is wherever the lot is.
  const atStart = closest((point) => kind === 'loop' ? nearestOnLines(point, [points])?.offset ?? Infinity : meters(point, start))
  const found = atStart ?? closest((point) => nearestOnLines(point, lines)?.offset ?? Infinity)
  return found ? { point: found.lot.c, ...found, reaches: atStart ? 'start' : 'trail' } : { point: start, walk: 0, reaches: 'start' }
}

/** A trail the hiker has asked directions to and not started yet. */
export type Drive = {
  trailId: string
  optionId?: string
  name: string
  app: MapsApp
  to: Point
  /** Points along the walk, so arriving at any part of it counts. */
  spots: Point[]
  plannedAt: number
  /** What is on the device: everything, all but the map, or nothing because the hiker said no. */
  saved?: 'all' | 'guide' | 'declined'
}
const round = ([x, y]: Point): Point => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]
export function makeDrive({ guide, name, path }: Plan, to: Point, app: MapsApp, optionId?: string): Drive {
  const route = makeRoute(path, 'one-way', false), step = Math.max(250, route.length / 200)
  const spots: Point[] = []
  for (let s = 0; s < route.length; s += step) spots.push(round(pointAt(route, s)))
  spots.push(round(pointAt(route, route.length)))
  return { trailId: guide.trail.id, optionId, name, app, to, spots, plannedAt: Date.now() }
}

const arrivedWithin = 500
/** How far the hiker is from the trailhead, and whether they have reached it or any of the trail. */
export function arrival({ to, spots }: Pick<Drive, 'to' | 'spots'>, { point, accuracy }: Fix) {
  const away = meters(point, to)
  // A rough position, good only to a cell tower, can't show that someone has arrived.
  const here = accuracy <= arrivedWithin && Math.min(away, ...spots.map((spot) => meters(point, spot))) <= arrivedWithin + accuracy
  return { away, here, rough: isRough({ accuracy }) }
}

export type Car = { point: Point; time: number }
/** The saved car, if it is for this walk: near the trail, and saved lately enough. */
export const carFor = (car: Car | undefined, lines: Point[][], now: number, hours: number) =>
  car && now - car.time < hours * 3_600_000 && (nearestOnLines(car.point, lines)?.offset ?? Infinity) < 5000 ? car : undefined

/** A store kept on this device, forgotten after some days. */
function kept<T>(key: string, days: number, savedAt: (value: T) => number) {
  let first: T | undefined
  try {
    const value: T | null = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (value && Date.now() - savedAt(value) < days * 86_400_000) first = value
  } catch {
    // Unreadable or blocked storage only means there is nothing to pick up.
  }
  const store = writable<T | undefined>(first)
  store.subscribe((value) => {
    try {
      if (value) localStorage.setItem(key, JSON.stringify(value))
      else localStorage.removeItem(key)
    } catch {
      // It still works until this page closes.
    }
  })
  return store
}
export const drive = kept<Drive>('trailcritters-drive', 3, ({ plannedAt }) => plannedAt)
export const car = kept<Car>('trailcritters-car', 14, ({ time }) => time)
/** The hiker cancelled or deleted this trail's download, so don't fetch it again behind their back. */
export const declineSaving = (trailId: string) =>
  drive.update((current) => current?.trailId === trailId ? { ...current, saved: 'declined' } : current)
