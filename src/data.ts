import type { Aliases, Box, Credit, Guide, Meta, Point, Report, ReportArea, ReportSection, Species, Trail } from './model'
import { searchBucket } from './search-bucket'
import type { Facility } from './context'
import { speciesNamesPath, withName, type NameFix } from './species-names'
export type Manifest = {
  trail: Record<string, string>
  species: Record<string, string>
  credits: Record<string, string>
  sections?: Record<string, string>
  nearby?: Record<string, string>
  postings: Record<string, { path: string; bounds: Box; range?: [number, number] }[]>
  search: { path: string; grams: string[] }[]
}
const memo = new Map<string, Promise<any>>()
export async function json<T>(url: string): Promise<T> {
  if (!memo.has(url)) {
    const task = fetch(url)
      .then((r) => {
        if (!r.ok) throw Error('Download failed')
        return r.json()
      })
      .catch((err) => {
        memo.delete(url)
        throw err
      })
    memo.set(url, task)
    if (memo.size > 180) memo.delete(memo.keys().next().value!)
  }
  return memo.get(url)!
}
export const root = (m: Pick<Meta, 'release'>) => '/data/' + m.release + '/'
export const manifest = (m: Pick<Meta, 'release' | 'manifest'>) => json<Manifest>(root(m) + m.manifest)
export function catalogUrl() {
  const catalog = new URLSearchParams(location.search).get('catalog')
  return catalog === 'california' ? '/data/baseline.json'
    : catalog === 'overture' ? '/data/overture.json' : '/data/current.json'
}
export async function bootstrap() {
  const url = catalogUrl()
  memo.delete(url)
  const { release, searchLookup, speciesNames, trailGuides, trailContext, featuredSightings, featured, trailFragments } = await json<
    Pick<Meta, 'release' | 'searchLookup' | 'speciesNames' | 'trailGuides' | 'trailContext' | 'featuredSightings' | 'featured' | 'trailFragments'>
  >(url)
  const meta = await json<Meta>('/data/' + release + '/meta.json')
  if (meta.schema !== 1 || meta.release !== release) throw Error('Unsupported release')
  const overview = featured && featured.length >= 3 ? featured : meta.overview
  return {
    meta: { ...meta, overview, searchLookup, speciesNames, trailGuides, trailContext, featuredSightings, trailFragments },
    aliases: await json<Aliases>(root(meta) + meta.aliases),
  }
}
/**
 * The trail a duplicate USGS piece belongs to, such as the Mist Trail route for
 * a USGS segment of it, or the id itself. Lookup failures keep the original id.
 */
export async function parentTrail(m: Pick<Meta, 'release' | 'trailFragments'>, id: string) {
  if (m.trailFragments !== '/trail-fragments-v1/' + m.release) return id
  try {
    const parents = await json<Record<string, string>>(m.trailFragments + '/' + searchBucket(id) + '.json')
    return Object.hasOwn(parents, id) ? parents[id] : id
  } catch {
    return id
  }
}
async function lookup<T>(meta: Meta, kind: 'species' | 'trail' | 'credits', id: string) {
  const path = (await manifest(meta))[kind][id]
  if (!path) throw Error('Missing record')
  return (await json<Record<string, T>>(root(meta) + path))[id]
}
export async function taxon(m: Meta, id: string) {
  const [species, fixes] = await Promise.all([lookup<Species>(m, 'species', id), nameFixes(m, id)])
  return species && withName(species, fixes[id])
}
/** Corrected names for the species in id's bucket; a failed download keeps the release names. */
async function nameFixes(m: Pick<Meta, 'release' | 'speciesNames'>, id: string): Promise<Record<string, NameFix>> {
  if (m.speciesNames !== speciesNamesPath(m.release)) return {}
  try {
    return await json<Record<string, NameFix>>(m.speciesNames + '/' + searchBucket(id) + '.json')
  } catch {
    return {}
  }
}
export async function sectionReports(m: Meta, guide: Guide, species: string): Promise<ReportSection[]> {
  const path = guide.sectionPath
  if (!path || !/^sections-\d+\.json$/.test(path)) return []
  const areas = (await json<Record<string, ReportArea[]>>(root(m) + path))[guide.trail.id] ?? []
  return reportsForSpecies(areas, species)
}
export function reportsForSpecies(areas: ReportArea[], species: string): ReportSection[] {
  return areas.flatMap(({ label, lines, reports }) => {
    const counts = reports[species]
    return counts ? [{ label, lines, visits: counts[0], groupVisits: counts[1] }] : []
  })
}
export function nearbyArea(anchor: Point) {
  // The wildlife build centers each 0.1° area on the 0.05° grid.
  return anchor.map((coordinate) => Math.floor(coordinate * 20 + 0.5)).join(',')
}

export type TrailGuideBundle = {
  /** Overture trailhead facilities ride along, so opening a trail costs no extra request. */
  trails: Record<string, Pick<Guide, 'trail' | 'sectionPath'> & { credits?: Credit[]; facilities?: Facility[] }>
  taxa: Record<string, Species>
  nearby?: Record<string, Report[]>
}

// These are standalone gzip files so initial transfer size is bounded even on
// hosts that do not compress JSON or honor byte-range requests.
const bundleCache = new Map<string, Promise<TrailGuideBundle>>()
function trailBundle(url: string) {
  let task = bundleCache.get(url)
  if (!task) {
    task = fetch(url).then((response) => {
      if (!response.ok || !response.body) throw Error('Guide download failed')
      const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
      return new Response(stream).json() as Promise<TrailGuideBundle>
    })
    bundleCache.set(url, task)
    if (bundleCache.size > 8) bundleCache.delete(bundleCache.keys().next().value!)
    void task.catch(() => {
      if (bundleCache.get(url) === task) bundleCache.delete(url)
    })
  }
  return task
}

async function guideBundle(id: string, base: string) {
  const locations = await json<Record<string, number>>(base + '/index-' + searchBucket(id) + '.json')
  const location = locations[id]
  if (!Number.isSafeInteger(location) || location < 0) throw Error('Missing guide')
  const bundle = await trailBundle(base + '/guides-' + location + '.bin')
  if (!bundle.trails[id]) throw Error('Missing guide')
  return bundle
}

/** Facilities packed with a trail's guide, or undefined when this build has no guide bundles. */
export async function bundledFacilities(m: Pick<Meta, 'release' | 'trailGuides'>, id: string) {
  if (m.trailGuides !== '/trail-guides-v1/' + m.release) return undefined
  return (await guideBundle(id, m.trailGuides)).trails[id].facilities ?? []
}

async function bundledGuide(m: Meta, id: string, base: string): Promise<Guide> {
  const bundle = await guideBundle(id, base)
  const { trail, credits = [], sectionPath } = bundle.trails[id]
  if (trail.id !== id || trail.version !== m.release) throw Error('Invalid guide')
  const nearby = bundle.nearby && (bundle.nearby[nearbyArea(trail.anchor)] ?? [])
  const taxa: Guide['taxa'] = {}
  for (const { species_id } of [...trail.rows, ...(nearby ?? [])]) {
    const species = bundle.taxa[species_id]
    if (!species) throw Error('Missing guide species')
    taxa[species_id] = species
  }
  return { trail, taxa, credits, sectionPath, nearby, cutoff: m.cutoff }
}

export async function guide(m: Meta, id: string): Promise<Guide> {
  if (m.trailGuides === '/trail-guides-v1/' + m.release) {
    try {
      return await bundledGuide(m, id, m.trailGuides)
    } catch {
      // Keep the original shards readable if a cached build's bundles are missing.
    }
  }
  const index = await manifest(m)
  const trail = await lookup<Trail>(m, 'trail', id)
  const area = nearbyArea(trail.anchor)
  const nearbyPath = index.nearby?.[area]
  const local = new Set(trail.rows.map((row) => row.species_id))
  const [items, credits, nearbyData] = await Promise.all([
    Promise.all([...local].map((sid) => taxon(m, sid))),
    index.credits[id] ? lookup<Credit[]>(m, 'credits', id) : [],
    nearbyPath ? json<Record<string, Report[]>>(root(m) + nearbyPath).then(async (shard) => {
      const rows = shard[area]
      const taxa = await Promise.all(rows.filter((row) => !local.has(row.species_id))
        .map((row) => taxon(m, row.species_id)))
      if (taxa.some((item) => !item)) throw Error('Missing nearby species')
      return { rows, taxa }
    }).catch(() => undefined) : { rows: index.nearby ? [] : undefined, taxa: [] },
  ])
  return { trail, taxa: Object.fromEntries([...items, ...(nearbyData?.taxa ?? [])].map((s) => [s.id, s])),
    credits, cutoff: m.cutoff, sectionPath: index.sections?.[id],
    nearby: nearbyData?.rows, nearbyFailed: !nearbyData }
}
