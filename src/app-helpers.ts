// Pure helpers and shared types for the app shell and its pages.
import { months, score, solar, state } from './model'
import type { Box, Guide, Hike, Point, Posting, Reading, Report, ReportArea, Species } from './model'
import type { Filter } from './species-list'
import type { Entry } from './storage'
import type { pilotPhotos } from './wildlife-thumbnails'

export type Page = 'home' | 'browse' | 'trail' | 'species' | 'life' | 'about' | 'privacy'
export type ScoredReport = Report & { s: Species; value: number; recent?: string | null }
export type Rank = {
  rows: (Posting & { value: number })[]
  matching: string[]
  included: boolean
  occupied: boolean
}
/** One entry in the in-app history stack. */
export type Screen = {
  page: Page
  book?: Guide
  animal?: Species
  nearbyDetail: boolean
  tab: Filter
  scroll: number
  origin?: HTMLElement
  height: number
  view: Box
  query: string
  hikeOptionId: string
}
export type SamplePhotos = typeof pilotPhotos | undefined
export type Photo = NonNullable<Species['media']>

export const pageTitles: Record<Page, string> = {
  home: 'California field guide',
  browse: 'Explore trails',
  trail: 'Trail',
  species: 'Species',
  life: 'Life list',
  about: 'About the data',
  privacy: 'Privacy',
}

/** A species photo shipped with the release, not loaded from a third party. */
export function localMedia(species: Species) {
  return species.media?.url.startsWith('/data/') ? species.media : undefined
}

/** Scores each report for the trail's current season, solar time and weather. */
export function scoreReports(guide: Guide | undefined, rows: (Report & { recent?: string | null })[],
  time: number, weather?: Reading): ScoredReport[] {
  if (!guide) return []
  const clock = solar(time, guide.trail.anchor)
  return rows.map((row) => {
    const s = guide.taxa[row.species_id]
    return { ...row, s, value: score(row.base, s, guide.trail, time, weather, clock) }
  })
}

/** The report areas of a chosen hike route, in walking order. */
export function routeReports(hike: Hike | undefined, segmentKeys: string[]): ReportArea[] | undefined {
  if (!hike) return undefined
  return segmentKeys.flatMap((key) => hike.segments[key]?.report ? [hike.segments[key].report!] : [])
}

/** Life list sightings grouped by trail, trails in name order. */
export function groupEntries(items: Entry[]) {
  const groups = new Map<string, Entry[]>()
  for (const entry of items) {
    const group = groups.get(entry.trailId)
    if (group) group.push(entry)
    else groups.set(entry.trailId, [entry])
  }
  return [...groups.values()].sort((a, b) => a[0].trailName.localeCompare(b[0].trailName))
}

/** "Last reported Jun 2026" from a YYYY-MM month. */
export function lastReported(recent: string) {
  return 'Last reported ' + months[Number(recent.slice(5)) - 1].slice(0, 3) + ' ' + recent.slice(0, 4)
}

const compass = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
/** The trail page's live weather line. */
export function weatherLine(reading: Reading | undefined, waiting: boolean, externalContent: boolean) {
  return reading
    ? Math.round(reading.T) + ' °C · ' + Math.round(reading.W) + ' km/h wind' +
      (reading.direction == null || !reading.W ? '' : ' from ' + compass[Math.round(reading.direction / 45) % 8])
    : waiting
      ? 'Checking weather…'
      : externalContent ? 'Weather unavailable' : 'Live weather turned off'
}

/** The screen reader status for the search results. */
export function searchStatus(s: {
  suggesting: boolean
  offline: boolean
  saved: number
  failed: boolean
  loading: boolean
  count: number
  placesFailed: boolean
  places: number
}) {
  return !s.suggesting ? ''
    : s.offline ? (s.saved ? `${s.saved} saved trails found.` : 'No matching saved trails.')
    : s.failed ? 'Couldn’t load search.'
    : s.loading ? 'Loading search…'
    : s.count ? `${s.count} search results.`
    : s.placesFailed ? 'Couldn’t load city and ZIP search.'
    : s.places ? 'No trails within 25 mi.' : 'No matches'
}

/**
 * The saved welcome choice: null when the guide was skipped, a point inside
 * California for a chosen starting area, or undefined to show the welcome.
 */
export function savedStart(preference: string | null): Point | null | undefined {
  if (preference === null) return undefined
  const point: unknown = JSON.parse(preference)
  if (point === null) return null
  if (Array.isArray(point) && point.length === 2 && point.every(Number.isFinite) &&
    point[0] >= state[0] && point[0] <= state[2] && point[1] >= state[1] && point[1] <= state[3])
    return [point[0], point[1]]
  return undefined
}

/** The smallest box around all of the given boxes. */
export function unionBounds(boxes: Box[]): Box {
  return [
    Math.min(...boxes.map((x) => x[0])),
    Math.min(...boxes.map((x) => x[1])),
    Math.max(...boxes.map((x) => x[2])),
    Math.max(...boxes.map((x) => x[3])),
  ]
}
