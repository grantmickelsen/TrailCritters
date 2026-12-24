import SunCalc from 'suncalc'
import config from '../scoring.json'
import type { Facility } from './context'

export type Point = [number, number]
export type Box = [number, number, number, number]
export type Basic = {
  id: string
  name: string
  area: string
  anchor: Point
  rich: boolean
  count: number
}
export type Line = Omit<Basic, 'count'> & { bounds: Box; region: string; lines: Point[][] }
export type Report = {
  species_id: string
  k: number
  n: number
  base: number
  few: boolean
}
export type Pair = Report & {
  recent: string | null
  reference: string | null
}
export type Trail = Line & {
  length_m: number
  gain_m: number | null
  difficulty: string | null
  habitats: string[]
  rows: Pair[]
  /** Independent observer visits along the trail. */
  visits?: number
  version: string
  hike?: Hike
  mapped_network?: boolean
}
export type Hike = {
  id: string
  title: string
  source: string
  bounds: Box
  segments: Record<string, { line: Point[]; feature: string; report?: ReportArea }>
  options: HikeOption[]
}
export type HikeOption = {
  id: string
  title: string
  steps: string[]
  length_m: number
  gain_m: number | null
  profile: number[]
}
export const sharedRouteColor = (dark: boolean) => dark ? '#8bd6d2' : '#236c72'
export type Profile = { factors: number[]; support: boolean[]; best: number }
export type Species = {
  id: string
  name: string
  scientific: string
  group: string
  order?: string | null
  description: string | null
  taxon: string | null
  habitats: Record<string, number>
  profiles: Record<string, { month: Profile | null; time: Profile | null }>
  media: null | {
    url: string
    creator: string
    license: string
    licenseUrl: string
    source: string
    modification: string
  }
}
export type Credit = { creator: string; url: string; license: string }
export type ReportSection = { label: string; lines: Point[][]; visits: number; groupVisits: number }
export type FeaturedSighting = {
  trailId: string
  trailName: string
  speciesId: string
  speciesName: string
  group: string
  photo?: string
  /** The cut-paper guide illustration, an index into /art/guide.webp, when the species has one. */
  art?: number
  anchor: Point
  /** Reporting visits on the whole trail, as in its species list. */
  wholeVisits: number
  /** Relative reporting by month, January first, from the species' seasonal profile. */
  months: number[]
  /** The stretches with reports of the species, in trail order, numbered as on the trail page. */
  sections: { label: string; visits: number }[]
  /** Pre-projected SVG paths: the whole trail, each stretch, and a number mark per stretch. */
  map: { width: number; height: number; trail: string; sections: string[]; marks: Point[] }
}
export type ReportArea = { label: string; lines: Point[][]; reports: Record<string, [number, number]> }
export type Guide = {
  facilities?: Facility[]
  trail: Trail
  taxa: Record<string, Species>
  credits: Credit[]
  cutoff: string
  sectionPath?: string
  nearby?: Report[]
  nearbyPath?: string
  nearbyFailed?: boolean
}
export type Posting = Line & Pair
export type Hit = Basic & {
  kind: 'species' | 'trail'
  terms: string[]
  group: string
  areas: Box[]
  thumbnail?: string
  /** Trail length and the number of species with records, from the compact search index. */
  length_m?: number
  records?: number
}
export type Aliases = {
  trail: Record<string, string>
  species: Record<string, string>
  retired: Record<string, string>
}
export type Meta = {
  release: string
  schema: number
  sample: boolean
  baseline?: boolean
  localReview?: boolean
  cutoff: string
  overview: Basic[]
  aliases: string
  tiles: { path: string; min: number; max: number; bounds: Box }[]
  manifest: string
  /** The manifest's lookups bucketed by id (src/release-index.ts), and which lookups it has. */
  manifestParts?: string
  manifestKinds?: string[]
  /** One compact index of trail and species names, searched in the browser. */
  searchIndex?: string
  /** meta.json without the publication file hashes. */
  clientMeta?: string
  /** Buckets of species names corrected after the release was built; see src/species-names.ts. */
  speciesNames?: string
  trailGuides?: string
  trailContext?: string
  /** Day hikes with an animal reported on two or more of their sections, for the home page card. */
  featuredSightings?: FeaturedSighting[]
  /** Buckets mapping duplicate USGS trail pieces to the same-named trail they follow. */
  trailFragments?: string
  /** Day hikes and the animals each is known for, for the home map; see src/discover.ts. */
  discover?: string
  /** Statewide elevation and contour tiles for the 2D map; see src/topo.ts. */
  topo?: string
  /** Trails to show off first, chosen at build time from Overture facilities and sightings. */
  featured?: Basic[]
  reliefBounds: Point[]
  database: string[]
  statewideRankings?: string
  sources: Record<string, string>
  ebird: string
  dois: string[]
  coverage: Record<string, number>
}
export type Reading = {
  observed?: number
  direction?: number
  gust?: number
  snowDepth?: number
  snowfall?: number
  soil?: number
  elevation?: number
  T: number
  W: number
  C: number
  rain: number
  hour: number
  r48: number
  r168: number
  at: number
}
export type Weather = Record<string, Reading>
export const state: Box = [-124.48, 32.51, -114.13, 42.01]
export const bands = ['Dawn', 'Day', 'Dusk', 'Night']
export const months = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]
const guideArt = new Map([
  ['Odocoileus hemionus', 0],
  ['Callipepla californica', 1],
  ['Sceloporus occidentalis', 2],
  ['Danaus plexippus', 3],
  ['Eschscholzia californica', 4],
  ['Amanita muscaria', 5],
  ['Pseudacris regilla', 6],
  ['Urocyon cinereoargenteus', 7],
])
export const art = (species: Species) => guideArt.get(species.scientific) ?? 8
export const california = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
})
export const localDate = (now: number) => california.format(now).slice(0, 10)
export const dateLabel = (iso: string) =>
  new Date(iso.slice(0, 10) + 'T12:00Z').toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  })
export function solar(now: number, [lng, lat]: Point) {
  const date = california.format(now)
  const { sunrise, sunset } = SunCalc.getTimes(new Date(date.slice(0, 10) + 'T20:00Z'), lat, lng)
  const rise = +sunrise,
    set = +sunset,
    half = 1800000
  const band =
    now < rise - half ? 3 : now < rise + half ? 0 : now < set - half ? 1 : now < set + half ? 2 : 3
  return {
    month: Number(date.slice(5, 7)) - 1,
    band,
    hour: Number(date.slice(11, 13)),
    dark: now < rise || now >= set,
  }
}
export const preferences: Record<string, string> = {
  Reptiles: 'Warm, clear skies and dry conditions.',
  Amphibians: 'Cool weather after recent rain.',
  Birds: 'Calm, clear mornings.',
  Mammals: 'Cool, cloudy dawns and dusks.',
  Insects: 'Warm weather with light winds.',
  Fungi: 'Rain in the past week.',
  Plants: 'No weather adjustment.',
}
export function weatherFactor(group: string, band: number, hour: number, w?: Reading) {
  if (!w) return 1
  const { T, W, C, rain, r48, r168 } = w
  const choose = (good: boolean, bad: boolean) => (bad ? config.reduced : good ? config.favored : 1)
  switch (group) {
    case 'Reptiles':
      return choose(T >= 20 && T <= 32 && C <= 40, T < 12 || rain > 0)
    case 'Amphibians':
      return choose(r48 >= 2 && T <= 22, T >= 28 && r48 < 1)
    case 'Birds':
      return choose(
        (band === 0 || (band === 1 && hour < 12)) && W < 15 && C <= 40,
        W >= 30 || w.hour >= 4,
      )
    case 'Mammals':
      return choose((band === 0 || band === 2) && T <= 20 && C >= 50, band === 1 && T >= 30)
    case 'Insects':
      return choose(T >= 18 && T <= 30 && W < 15, T < 12 || W >= 25 || rain > 0)
    case 'Fungi':
      return choose(r168 >= 5, r168 < 1)
    default:
      return 1
  }
}
// A tenth of a degree can put a mountain trail on the other side of a ridge.
export const grid = ([lng, lat]: Point) => [lat.toFixed(2), lng.toFixed(2)].join(',')
export const fresh = (weather: Weather, anchor: Point, now: number) => {
  const w = weather[grid(anchor)]
  return w && now - w.at < 1800000 ? w : undefined
}
export function patterns(s: Species, region = '*') {
  const local = s.profiles[region],
    all = s.profiles['*']
  return { month: local?.month ?? all?.month, time: local?.time ?? all?.time }
}
export function score(base: number, s: Species, t: Line, now: number, weather?: Reading,
  clock = solar(now, t.anchor)) {
  const { month, time } = patterns(s, t.region)
  return Math.min(
    1,
    Math.max(
      0,
      base *
        (month?.factors[clock.month] ?? 1) *
        (time?.factors[clock.band] ?? 1) *
        weatherFactor(s.group, clock.band, clock.hour, weather),
    ),
  )
}
export const minimum = config.thresholds[0]
export function badge(value: number) {
  const tier = config.thresholds.filter((v) => value >= v).length
  return {
    label: ['Rarely recorded', 'Lucky find', 'Look carefully', 'Often seen', 'Easy to spot'][tier],
    icons: [0, 0, 3, 2, 1][tier],
  }
}
export const fold = (s: string) =>
  s
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
export const overlaps = (a: Box, b: Box) => a[0] <= b[2] && a[1] <= b[3] && a[2] >= b[0] && a[3] >= b[1]
export const center = (b: Box): Point => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]
export function intersects(t: Line, b: Box) {
  if (!overlaps(t.bounds, b)) return false
  return t.lines.some((line) =>
    line.some(([x, y], i) => {
      if (x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]) return true
      if (!i) return false
      let low = 0,
        high = 1
      for (const d of [0, 1]) {
        const start = line[i - 1][d],
          delta = line[i][d] - start
        if (!delta) {
          if (start < b[d] || start > b[d + 2]) return false
          continue
        }
        const from = (b[d] - start) / delta,
          to = (b[d + 2] - start) / delta
        low = Math.max(low, Math.min(from, to))
        high = Math.min(high, Math.max(from, to))
      }
      return low <= high
    }),
  )
}
// NAD83 California Albers (EPSG:3310). Constant offsets cancel for distances.
const rad = Math.PI / 180
const e = Math.sqrt(2 / 298.257222101 - 1 / 298.257222101 ** 2)
const q = (s: number) =>
  (1 - e * e) * (s / (1 - e * e * s * s) - Math.log((1 - e * s) / (1 + e * s)) / (2 * e))
const m2 = (s: number) => (1 - s * s) / (1 - e * e * s * s)
const first = Math.sin(34 * rad),
  second = Math.sin((40 + 30 / 60) * rad)
const n = (m2(first) - m2(second)) / (q(second) - q(first))
const constant = m2(first) + n * q(first)
function albers([lng, lat]: Point): Point {
  const rho = (6378137 * Math.sqrt(constant - n * q(Math.sin(lat * rad)))) / n
  const theta = n * (lng + 120) * rad
  return [rho * Math.sin(theta), -rho * Math.cos(theta)]
}
export function distance(point: Point, lines: Point[][]) {
  const [px, py] = albers(point)
  let best = Infinity
  for (const path of lines) {
    const line = path.map(albers)
    line.forEach(([x, y], i) => {
      const [u, v] = line[i - 1] ?? [x, y]
      const a = x - px,
        b = y - py,
        dx = u - x,
        dy = v - y
      const fraction = Math.min(1, Math.max(0, -(a * dx + b * dy) / (dx * dx + dy * dy || 1)))
      best = Math.min(best, Math.hypot(a + fraction * dx, b + fraction * dy))
    })
  }
  return best
}
