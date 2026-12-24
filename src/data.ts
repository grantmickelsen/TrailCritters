import type { Aliases, Box, Credit, Guide, Meta, Point, Report, ReportArea, ReportSection, Species, Trail } from './model'
import { searchBucket } from './search-bucket'
import type { Facility } from './context'
import { speciesNamesPath, withName, type NameFix } from './species-names'
import { isPhotoPath, withPhoto, type SpeciesPhoto } from './species-photos'
import { manifestBucket } from './release-index'
import { stretchLabel } from './report-sections'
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
const downloadTimeout = 25_000
export async function json<T>(url: string): Promise<T> {
  if (!memo.has(url)) {
    const task = fetch(url, { signal: AbortSignal.timeout(downloadTimeout) })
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
type Keyed = Exclude<keyof Manifest, 'search'>
type ManifestSource = Pick<Meta, 'release' | 'manifest' | 'manifestParts' | 'manifestKinds'>
/** Whether the release has this kind of lookup at all, such as nearby reports. */
export async function hasManifestKind(m: ManifestSource, kind: Keyed) {
  return m.manifestParts ? !!m.manifestKinds?.includes(kind) : !!(await manifest(m))[kind]
}
/** One manifest entry, read from its small bucket when the build wrote them. */
export async function manifestEntry<K extends Keyed>(m: ManifestSource, kind: K, id: string)
  : Promise<NonNullable<Manifest[K]>[string] | undefined> {
  if (m.manifestParts) {
    if (!m.manifestKinds?.includes(kind)) return undefined
    const bucket = await json<Record<string, NonNullable<Manifest[K]>[string]>>(
      `${m.manifestParts}/${kind}-${manifestBucket(id)}.json`)
    return Object.hasOwn(bucket, id) ? bucket[id] : undefined
  }
  const lookup = (await manifest(m))[kind] as Record<string, NonNullable<Manifest[K]>[string]> | undefined
  return lookup && Object.hasOwn(lookup, id) ? lookup[id] : undefined
}
export function catalogUrl() {
  const catalog = new URLSearchParams(location.search).get('catalog')
  return catalog === 'california' ? '/data/baseline.json'
    : catalog === 'overture' ? '/data/overture.json' : '/data/current.json'
}
export async function bootstrap() {
  const url = catalogUrl()
  memo.delete(url)
  const pointer = await json<Pick<Meta, 'release' | 'speciesNames' | 'speciesPhotos' | 'trailGuides' | 'trailContext' | 'featuredSightings'
    | 'featured' | 'pinCritters' | 'discover' | 'topo' | 'trailFragments' | 'manifestParts' | 'manifestKinds' | 'searchIndex' | 'clientMeta'>>(url)
  const { release, featured, clientMeta, ...extras } = pointer
  // The client copy leaves out the publication file hashes, 98% of meta.json.
  const metaPath = clientMeta?.startsWith('/client-meta-v1/' + release + '/') ? clientMeta : root({ release }) + 'meta.json'
  const meta = await json<Meta>(metaPath)
  if (meta.schema !== 1 || meta.release !== release) throw Error('Unsupported release')
  const overview = featured && featured.length >= 3 ? featured : meta.overview
  return { meta: { ...meta, overview, ...extras } }
}
/**
 * Renamed and retired trail and species ids (4 MB). Only links and life lists
 * from older releases need them, so nothing waits on them at startup.
 */
export const loadAliases = (m: Pick<Meta, 'release' | 'aliases'>) => json<Aliases>(root(m) + m.aliases)
/** Runs open with the id, and again with its current id if it was renamed since an older release. */
export async function withAlias<T>(m: Pick<Meta, 'release' | 'aliases'>, kind: 'trail' | 'species', id: string,
  open: (id: string) => Promise<T>): Promise<T> {
  try {
    return await open(id)
  } catch (error) {
    if (!(error instanceof MissingRecord)) throw error
    const renamed = (await loadAliases(m).catch(() => undefined))?.[kind]
    if (!renamed || !Object.hasOwn(renamed, id) || renamed[id] === id) throw error
    return open(renamed[id])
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
/** An id the release doesn't have, such as a mistyped or very old shared link: retrying won't help. */
export class MissingRecord extends Error {}
async function lookup<T>(meta: Meta, kind: 'species' | 'trail' | 'credits', id: string) {
  const path = await manifestEntry(meta, kind, id)
  if (!path) throw new MissingRecord(kind + ' ' + id)
  return (await json<Record<string, T>>(root(meta) + path))[id]
}
export async function taxon(m: Meta, id: string) {
  const [species, fixes, photo] = await Promise.all([lookup<Species>(m, 'species', id), nameFixes(m, id), reviewedPhoto(m, id)])
  const named = species && withName(species, fixes[id])
  return named && isPhotoPath(m.speciesPhotos) ? withPhoto(named, m.speciesPhotos, photo) : named
}
/** The species' reviewed photo; a failed download leaves its group icon. */
async function reviewedPhoto(m: Pick<Meta, 'speciesPhotos'>, id: string) {
  if (!isPhotoPath(m.speciesPhotos)) return undefined
  try {
    return (await json<Record<string, SpeciesPhoto>>(m.speciesPhotos + '/' + searchBucket(id) + '.json'))[id]
  } catch {
    return undefined
  }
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
/** The trail's report sections with every species reported on each, labeled by miles along the trail. */
export async function sectionAreas(m: Pick<Meta, 'release'>, guide: Guide): Promise<ReportArea[]> {
  const path = guide.sectionPath
  if (!path || !/^sections-\d+\.json$/.test(path)) return []
  const areas = (await json<Record<string, ReportArea[]>>(root(m) + path))[guide.trail.id] ?? []
  return areas.map((area) => ({ ...area, label: stretchLabel(area.label, guide.trail.lines, area.lines) }))
}
export async function sectionReports(m: Meta, guide: Guide, species: string): Promise<ReportSection[]> {
  return reportsForSpecies(await sectionAreas(m, guide), species)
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
  trails: Record<string, Pick<Guide, 'trail' | 'sectionPath'> & { credits?: Credit[]; facilities?: Facility[]; deferredNearby?: boolean }>
  taxa: Record<string, Species>
  nearby?: Record<string, Report[]>
}

// These are standalone gzip files so initial transfer size is bounded even on
// hosts that do not compress JSON or honor byte-range requests.
const bundleCache = new Map<string, Promise<TrailGuideBundle>>()
function trailBundle(url: string) {
  let task = bundleCache.get(url)
  if (!task) {
    const signal = AbortSignal.timeout(downloadTimeout)
    task = fetch(url, { signal }).then((response) => {
      if (!response.ok || !response.body) throw Error('Guide download failed')
      const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
      return new Response(stream).json() as Promise<TrailGuideBundle>
    }).catch((error) => { throw signal.aborted ? signal.reason : error })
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
  const path = guideBundlePath(m)
  if (!path) return undefined
  return (await guideBundle(id, path)).trails[id].facilities ?? []
}

function guideBundlePath(m: Pick<Meta, 'release' | 'trailGuides'>) {
  const path = m.trailGuides
  if (path === '/trail-guides-v2/' + m.release || path === '/trail-guides-v1/' + m.release) return path
}

async function bundledGuide(m: Meta, id: string, base: string): Promise<Guide> {
  const bundle = await guideBundle(id, base)
  const { trail, credits = [], sectionPath, facilities, deferredNearby } = bundle.trails[id]
  if (trail.id !== id || trail.version !== m.release) throw Error('Invalid guide')
  const area = nearbyArea(trail.anchor)
  const nearby = !deferredNearby && bundle.nearby ? bundle.nearby[area] ?? [] : undefined
  const taxa: Guide['taxa'] = {}
  for (const { species_id } of [...trail.rows, ...(nearby ?? [])]) {
    const species = bundle.taxa[species_id]
    if (!species) throw Error('Missing guide species')
    taxa[species_id] = species
  }
  const nearbyPath = deferredNearby ? base + '/nearby-' + area + '.bin' : undefined
  return { trail, taxa, credits, sectionPath, facilities, nearby, nearbyPath, cutoff: m.cutoff }
}

export async function loadGuideNearby(book: Guide): Promise<Guide> {
  if (!book.nearbyPath) return book
  const area = nearbyArea(book.trail.anchor)
  const bundle = await trailBundle(book.nearbyPath)
  const nearby = bundle.nearby?.[area]
  if (!nearby || nearby.some(({ species_id }) => !bundle.taxa[species_id])) throw Error('Invalid nearby reports')
  return { ...book, nearby, taxa: { ...bundle.taxa, ...book.taxa }, nearbyPath: undefined, nearbyFailed: false }
}

export async function guide(m: Meta, id: string): Promise<Guide> {
  const path = guideBundlePath(m)
  if (path) {
    try {
      return await bundledGuide(m, id, path)
    } catch (error) {
      if (error instanceof DOMException && error.name === 'TimeoutError') throw error
      // Keep the original shards readable if a cached build's bundles are missing.
    }
  }
  const trail = await lookup<Trail>(m, 'trail', id)
  const area = nearbyArea(trail.anchor)
  const [nearbyPath, hasNearby, creditPath, sectionPath] = await Promise.all([manifestEntry(m, 'nearby', area),
    hasManifestKind(m, 'nearby'), manifestEntry(m, 'credits', id), manifestEntry(m, 'sections', id)])
  const local = new Set(trail.rows.map((row) => row.species_id))
  const [items, credits, nearbyData] = await Promise.all([
    Promise.all([...local].map((sid) => taxon(m, sid))),
    creditPath ? lookup<Credit[]>(m, 'credits', id) : [],
    nearbyPath ? json<Record<string, Report[]>>(root(m) + nearbyPath).then(async (shard) => {
      const rows = shard[area]
      const taxa = await Promise.all(rows.filter((row) => !local.has(row.species_id))
        .map((row) => taxon(m, row.species_id)))
      if (taxa.some((item) => !item)) throw Error('Missing nearby species')
      return { rows, taxa }
    }).catch(() => undefined) : { rows: hasNearby ? [] : undefined, taxa: [] },
  ])
  return { trail, taxa: Object.fromEntries([...items, ...(nearbyData?.taxa ?? [])].map((s) => [s.id, s])),
    credits, cutoff: m.cutoff, sectionPath,
    nearby: nearbyData?.rows, nearbyFailed: !nearbyData }
}
