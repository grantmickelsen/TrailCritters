import { bundledFacilities, json } from './data'
import type { Meta, Point } from './model'

// Overture Maps context for a trail: the protected area it lies in and the
// trailhead facilities mapped near it. Built by tools/overture/context.py.
export type AreaContext = { name: string; class: string; aka?: string[]; link?: string }
export type Facility = {
  k: 'parking' | 'toilet' | 'water' | 'kiosk'
  c: Point
  /** Within 400 m of a trail end. */
  a?: 1
  name?: string
  /** Footprint outline, longitude and latitude. */
  g?: Point[]
  s?: 'paved' | 'gravel' | 'dirt'
  /** Spaces, low and high. Equal when the lot is tagged with a capacity. */
  n?: [number, number]
  t?: 'outhouse' | 'restroom' | 'portable'
}
/** Area index into areas.json, or -1, and the trailhead flags. Trails with neither are left out. */
export type ContextBucket = Record<string, [area: number, flags: string]>
export const contextBuckets = 256

/** The same string hash as search buckets, spread over more, smaller files. */
export function contextBucket(id: string) {
  let hash = 0
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0
  return hash & (contextBuckets - 1)
}
export type TrailContext = { area?: AreaContext; flags: string }

const order = ['parking', 'toilet', 'water'] as const
const letter = { parking: 'p', toilet: 't', water: 'w' } as const

/** One letter for each kind of facility mapped at a trail end: p, t and w. */
export function contextFlags(facilities: Facility[]) {
  return order
    .filter((kind) => facilities.some((f) => f.k === kind && f.a))
    .map((kind) => letter[kind])
    .join('')
}

export function spacesLabel([low, high]: [number, number]) {
  if (low === high) return low === 1 ? '1 space' : low + ' spaces'
  // Footprints only support a rough range, so round it outward.
  const round = (n: number, up: boolean) => {
    const step = n < 20 ? 5 : n < 100 ? 10 : 50
    return Math.max(step, (up ? Math.ceil(n / step) : Math.floor(n / step)) * step)
  }
  const a = round(low, false),
    b = round(high, true)
  return a >= b ? 'about ' + a + ' spaces' : 'about ' + a + '–' + b + ' spaces'
}

export function facilityLabel(f: Facility) {
  if (f.k === 'parking') {
    return ['Parking', f.n && spacesLabel(f.n), f.s].filter(Boolean).join(' · ')
  }
  if (f.k === 'toilet') {
    return f.t === 'restroom' ? 'Restroom' : f.t === 'portable' ? 'Portable toilet' : 'Outhouse'
  }
  if (f.k === 'water') return 'Drinking water'
  return f.name ? f.name + ' · Information board' : 'Information board'
}

export const flagLabels = {
  p: 'Parking mapped at the trailhead',
  t: 'Toilet mapped at the trailhead',
  w: 'Drinking water mapped at the trailhead',
} as const

export async function trailContext(m: Pick<Meta, 'trailContext'>, id: string): Promise<TrailContext | undefined> {
  if (!m.trailContext) return undefined
  const [areas, bucket] = await Promise.all([
    json<AreaContext[]>(m.trailContext + '/areas.json'),
    json<ContextBucket>(m.trailContext + '/' + contextBucket(id) + '.json'),
  ])
  const [area, flags] = bucket[id] ?? [-1, '']
  return { area: areas[area], flags }
}

export async function trailFacilities(
  m: Pick<Meta, 'trailContext' | 'trailGuides' | 'release'>,
  id: string,
): Promise<Facility[]> {
  if (!m.trailContext) return []
  const bundled = await bundledFacilities(m, id).catch(() => undefined)
  if (bundled) return bundled
  const detail = await json<Record<string, Facility[]>>(m.trailContext + '/detail-' + contextBucket(id) + '.json')
  return detail[id] ?? []
}
