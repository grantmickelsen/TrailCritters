import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { nearbyArea, type Manifest, type TrailGuideBundle } from '../src/data'
import type { Credit, Meta, Report, ReportArea, Species, Trail } from '../src/model'
import { trailFragments, type FragmentCandidate } from './trail-fragments'
import { featuredSightings as pickSightings } from './featured-sightings'
import type { Facility } from '../src/context'
import { searchBucket } from '../src/search-bucket'
import { withName, type NameFix } from '../src/species-names'

export function writeTrailGuides(
  release: string,
  data: string,
  output: string,
  fileBudget: number,
  facilities: Record<string, Facility[]> = {},
  visit?: (trail: Trail) => void,
  fixes = new Map<string, NameFix>(),
) {
  const source = join(data, release)
  const read = <T>(path: string): T => JSON.parse(readFileSync(join(source, path), 'utf8'))
  const meta = read<Meta>('meta.json')
  const index = read<Manifest>(meta.manifest)
  const collect = <T>(paths: Record<string, string>) =>
    Object.assign({}, ...[...new Set(Object.values(paths))].map((path) => read<Record<string, T>>(path))) as Record<string, T>
  const taxa = collect<Species>(index.species)
  for (const [id, fix] of fixes) if (taxa[id]) taxa[id] = withName(taxa[id], fix)
  const credits = collect<Credit[]>(index.credits)
  const nearby = index.nearby && collect<Report[]>(index.nearby)
  // Keep the serialized records while sorting so the full geometry catalog
  // does not have to stay expanded in memory during bundling.
  const trails: { id: string; area: string; record: string }[] = []
  const shapes: FragmentCandidate[] = []
  for (const path of new Set(Object.values(index.trail))) {
    for (const trail of Object.values(read<Record<string, Trail>>(path))) {
      visit?.(trail)
      trails.push({ id: trail.id, area: nearbyArea(trail.anchor), record: JSON.stringify(trail) })
      shapes.push({ id: trail.id, name: trail.name, bounds: trail.bounds, length_m: trail.length_m })
    }
  }
  trails.sort((a, b) => a.area.localeCompare(b.area) || a.id.localeCompare(b.id))
  const records = new Map(trails.map(({ id, record }) => [id, record]))
  const fragments = trailFragments(shapes, (id) => (JSON.parse(records.get(id)!) as Trail).lines)
  const sections = collect<ReportArea[]>(index.sections ?? {})
  const featuredSightings = pickSightings(sections,
    (id) => records.has(id) ? JSON.parse(records.get(id)!) as Trail : undefined, taxa, fragments)

  const lookup = Array.from({ length: 64 }, () => Object.create(null) as Record<string, number>)
  const dir = '/trail-guides-v2/' + release
  const target = join(output, dir.slice(1))
  const staging = mkdtempSync(join(output, '.trail-guides-'))
  const packLimit = 128 * 1024
  let bundles = 0
  let totalBytes = 0
  let installed = false
  function pack(records: typeof trails): boolean {
    if (bundles + lookup.length >= fileBudget) return false
    const bundle: TrailGuideBundle = { trails: {}, taxa: {}, nearby: nearby && {} }
    const nearbyRegions = new Map<string, Set<string>>()
    for (const { id, area, record } of records) {
      const trail: Trail = JSON.parse(record)
      const regions = nearbyRegions.get(area) ?? new Set<string>()
      const offTrail = nearby?.[area]
      const reports = regions.has(trail.region) || !offTrail ? trail.rows : [...trail.rows, ...offTrail]
      regions.add(trail.region)
      nearbyRegions.set(area, regions)
      bundle.trails[id] = { trail, credits: credits[id], sectionPath: index.sections?.[id], facilities: facilities[id] }
      if (bundle.nearby && offTrail) bundle.nearby[area] = offTrail
      for (const { species_id } of reports) {
        const species = taxa[species_id]
        const card = bundle.taxa[species_id] ??= { ...species, profiles: {} }
        // In a trail guide the statewide profile and the trail's own region are
        // all that can be used for scoring or identification, including offline.
        for (const region of ['*', trail.region]) {
          if (species.profiles[region]) card.profiles[region] = species.profiles[region]
        }
      }
    }
    const text = JSON.stringify(bundle)
    // Oversized groups will split anyway. Skip compressing their discarded JSON.
    const bytes = records.length > 1 && text.length > 12 * packLimit ? undefined : gzipSync(text, { level: 2 })
    if (!bytes || (bytes.length > packLimit && records.length > 1)) {
      const middle = records.length >> 1
      // Dense areas can still share taxa within a pack, but a single area
      // must never keep several trails together past the transfer target.
      return pack(records.slice(0, middle)) && pack(records.slice(middle))
    }
    for (const { id } of records) lookup[searchBucket(id)][id] = bundles
    writeFileSync(join(staging, 'guides-' + bundles++ + '.bin'), bytes)
    totalBytes += bytes.length
    return true
  }
  try {
    for (let start = 0; start < trails.length;) {
      const end = Math.min(start + 64, trails.length)
      if (!pack(trails.slice(start, end))) {
        console.log('Trail guide bundles exceed the remaining site file budget, using release shards')
        return { featuredSightings, fragments }
      }
      start = end
    }
    lookup.forEach((part, i) => writeFileSync(join(staging, 'index-' + i + '.json'), JSON.stringify(part)))
    mkdirSync(join(output, 'trail-guides-v2'), { recursive: true })
    renameSync(staging, target)
    installed = true
    console.log('Trail guide bundles', bundles, 'files', totalBytes, 'bytes')
    return { trailGuides: dir, featuredSightings, fragments }
  } finally {
    if (!installed) rmSync(staging, { recursive: true, force: true })
  }
}
