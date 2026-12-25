import { json } from './data'
import type { Kind } from './critter'
import type { Meta, Box, Point } from './model'
import { leads } from './species-list'

// The home map's day hikes, each with the animals and mushrooms it is known for. Built by
// tools/discover.ts: one index with the species and the hikes that stand for
// the whole state, and the full list in 1° cells read as the map reaches them.

export const discoverPath = (release: string) => '/discover-v1/' + release + '/'

/** [id, name, group, silhouette, photo path or '', monthly pattern by region] */
export type SpeciesRow = [string, string, string, Kind, string, Record<string, string>]
/** [id, name, area, lon, lat, meters, climb in meters, species reported, region, then species index, visits and lift for each animal] */
export type HikeRow = [string, string, string, number, number, number, number | null, number, string, number[]]
export type DiscoverIndex = { species: SpeciesRow[]; cells: string[]; top: HikeRow[] }

export type Animal = {
  id: string
  name: string
  group: string
  kind: Kind
  photo: string
  /** Reporting visits on this hike that recorded the animal. */
  visits: number
  /** How many times more often this hike's visits record it than visits across all trails do. */
  lift: number
  /** The species' reporting pattern in this region, January first, 0 to 1. */
  months?: number[]
  /** The months it can speak for this hike; see seasonOf. */
  season?: number[]
}
export type Hike = {
  id: string
  name: string
  area: string
  anchor: Point
  meters: number
  gain: number | null
  species: number
  animals: Animal[]
}

export const animalGroups = [
  { id: 'all', label: 'All animals', short: 'All', match: leads },
  { id: 'mammals', label: 'Mammals', short: 'Mammals', match: (g: string) => g === 'Mammals' },
  { id: 'birds', label: 'Birds', short: 'Birds', match: (g: string) => g === 'Birds' },
  { id: 'herps', label: 'Reptiles & amphibians', short: 'Reptiles & amphibians', match: (g: string) => g === 'Reptiles' || g === 'Amphibians' },
  { id: 'mushrooms', label: 'Mushrooms', short: 'Mushrooms', match: (g: string) => g === 'Mushrooms' },
] as const
export type AnimalGroup = (typeof animalGroups)[number]['id']

/** Twelve monthly factors from 0 to 1 as twelve characters. */
export const packMonths = (factors: number[]) =>
  factors.map((f) => Math.round(Math.max(0, Math.min(1, f)) * 35).toString(36)).join('')
export const unpackMonths = (text: string) => [...text].map((c) => parseInt(c, 36) / 35)

/** The 1° cells a map box touches, named by their southwest corner. */
export function cellsIn([west, south, east, north]: Box) {
  const cells: string[] = []
  for (let x = Math.floor(west); x <= Math.floor(east); x++)
    for (let y = Math.floor(south); y <= Math.floor(north); y++) cells.push(x + '_' + y)
  return cells
}
export const cellOf = ([x, y]: Point) => Math.floor(x) + '_' + Math.floor(y)

/** Beyond this many cells the map shows only the hikes that stand for the state. */
export const maxCells = 9

/**
 * The months an animal can speak for a hike. A region's own pattern can rest on
 * few reports, such as a skink "peaking" in a mountain December, so a month
 * counts only as far as the region and the state both support it.
 */
export const seasonOf = (here: number[] | undefined | '', statewide: number[] | undefined | '') =>
  here && statewide ? here.map((level, i) => Math.min(level, statewide[i])) : here || statewide || undefined

export function readHike(row: HikeRow, species: SpeciesRow[]): Hike {
  const [id, name, area, lon, lat, meters, gain, count, region, flat] = row
  const animals: Animal[] = []
  for (let i = 0; i + 2 < flat.length; i += 3) {
    const [speciesId, speciesName, group, kind, photo, months] = species[flat[i]]
    const here = months[region] && unpackMonths(months[region])
    const statewide = months['*'] && unpackMonths(months['*'])
    animals.push({
      id: speciesId, name: speciesName, group, kind, photo, visits: flat[i + 1], lift: flat[i + 2],
      months: here || statewide || undefined, season: seasonOf(here, statewide),
    })
  }
  return { id, name, area, anchor: [lon, lat], meters, gain, species: count, animals }
}

/**
 * How strongly an animal speaks for a hike in a month: reported often, and
 * more often here than elsewhere. The cap keeps a few reports of something
 * very rare from outweighing an animal the hike is really known for.
 */
export const signature = (animal: Pick<Animal, 'visits' | 'lift' | 'season'>, month: number) =>
  Math.sqrt(animal.visits * Math.min(animal.lift, 150)) * (animal.season?.[month] ?? 0.6)

/** An animal leads a hike only in months with at least this share of its best month's reports. */
export const inSeason = 1 / 3

/** A hike with its animals in order for the month, led by the one to show. */
export type HikePick = { hike: Hike; lead: Animal; animals: Animal[] }

/**
 * Hikes starting in a map box, the most distinctive first. Each repeat of an
 * animal counts for less, so neighbouring hikes don't all lead with one.
 */
export function pickHikes(hikes: Hike[], [west, south, east, north]: Box, month: number, group: AnimalGroup): HikePick[] {
  const { match } = animalGroups.find((g) => g.id === group) ?? animalGroups[0]
  const found = hikes
    .filter(({ anchor: [x, y] }) => x >= west && x <= east && y >= south && y <= north)
    .flatMap((hike) => {
      const animals = hike.animals.filter((a) => match(a.group))
        .map((animal) => ({ animal, value: signature(animal, month) }))
        .sort((a, b) => b.value - a.value || a.animal.id.localeCompare(b.animal.id))
      // Without a monthly pattern the animal stays: nothing says it is away.
      return animals.some(({ animal }) => (animal.season?.[month] ?? 1) >= inSeason) ? [{ hike, animals }] : []
    })
    .sort((a, b) => b.animals[0].value - a.animals[0].value || a.hike.id.localeCompare(b.hike.id))
  const used = new Map<string, number>()
  return found.map(({ hike, animals }) => {
    const fresh = ({ animal, value }: (typeof animals)[number]) => value / (1 + 2 * (used.get(animal.id) ?? 0))
    const lead = animals.filter(({ animal }) => (animal.season?.[month] ?? 1) >= inSeason).reduce((best, a) => (fresh(a) > fresh(best) ? a : best)).animal
    used.set(lead.id, (used.get(lead.id) ?? 0) + 1)
    return { hike, lead, animals: [lead, ...animals.map((a) => a.animal).filter((a) => a !== lead)] }
  })
}

export type Badge = HikePick & { x: number; y: number }
/**
 * Which hikes get a badge: in order, each one that has room for its icon and
 * two-line label. `blocked` holds screen boxes that belong to map buttons.
 */
export function placeBadges(picks: HikePick[], project: (anchor: Point) => { x: number; y: number }, area: Box,
  limits: { count: number; dx: number; dy: number }, blocked: Box[] = [], keep?: string): Badge[] {
  const placed: Badge[] = []
  const [left, top, right, bottom] = area
  const order = keep ? [...picks.filter((p) => p.hike.id === keep), ...picks.filter((p) => p.hike.id !== keep)] : picks
  for (const pick of order) {
    if (placed.length >= limits.count) break
    const { x, y } = project(pick.hike.anchor)
    if (x < left || x > right || y < top || y > bottom) continue
    if (blocked.some(([a, b, c, d]) => x + limits.dx / 2 > a && x - limits.dx / 2 < c && y + limits.dy > b && y - 24 < d)) continue
    if (placed.some((q) => Math.abs(q.x - x) < limits.dx && Math.abs(q.y - y) < limits.dy)) continue
    placed.push({ ...pick, x, y })
  }
  return placed
}

export const miles = (meters: number) => (meters / 1609.344).toFixed(1) + ' mi'
export const climb = (gain: number | null) =>
  gain === null ? '' : (Math.round(gain / 0.3048 / 10) * 10).toLocaleString() + ' ft climb'

export type Discovery = { hikes: Hike[]; statewide: boolean }
/** Reads hikes for a view, keeping parsed cells for the visit. */
export function discoveryReader(meta: Pick<Meta, 'release' | 'discover'> & { discover: string }) {
  const parsed = new Map<string, Hike[]>()
  const index = () => json<DiscoverIndex>(meta.discover + '/index.json')
  return async (view: Box): Promise<Discovery> => {
    const { species, cells, top } = await index()
    const wanted = cellsIn(view)
    if (wanted.length > maxCells) {
      if (!parsed.has('top')) parsed.set('top', top.map((row) => readHike(row, species)))
      return { hikes: parsed.get('top')!, statewide: true }
    }
    const known = new Set(cells)
    const lists = await Promise.all(wanted.filter((cell) => known.has(cell)).map(async (cell) => {
      if (!parsed.has(cell)) {
        const rows = await json<HikeRow[]>(`${meta.discover}/cell-${cell}.json`)
        parsed.set(cell, rows.map((row) => readHike(row, species)))
      }
      return parsed.get(cell)!
    }))
    return { hikes: lists.flat(), statewide: false }
  }
}
