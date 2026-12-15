import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { nearbyArea, type Manifest, type TrailGuideBundle } from '../src/data'
import type { Credit, Meta, Report, ReportArea, Species, Trail } from '../src/model'
import { trailFragments, type FragmentCandidate } from './trail-fragments'
import type { Facility } from '../src/context'
import { searchBucket } from '../src/search-bucket'

export function writeTrailGuides(
  release: string,
  data: string,
  output: string,
  fileBudget: number,
  facilities: Record<string, Facility[]> = {},
  visit?: (trail: Trail) => void,
) {
  const source = join(data, release)
  const read = <T>(path: string): T => JSON.parse(readFileSync(join(source, path), 'utf8'))
  const meta = read<Meta>('meta.json')
  const index = read<Manifest>(meta.manifest)
  const collect = <T>(paths: Record<string, string>) =>
    Object.assign({}, ...[...new Set(Object.values(paths))].map((path) => read<Record<string, T>>(path))) as Record<string, T>
  const taxa = collect<Species>(index.species)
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
  const sectionPath = index.sections?.[featuredTrail]
  const featuredReports = featuredSighting(
    sectionPath ? read<Record<string, ReportArea[]>>(sectionPath)[featuredTrail] : undefined,
    records.get(featuredTrail), taxa, !!sectionPath)

  const lookup = Array.from({ length: 64 }, () => Object.create(null) as Record<string, number>)
  const bundles: Buffer[] = []
  function pack(records: typeof trails) {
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
    const bytes = gzipSync(JSON.stringify(bundle), { level: 2 })
    if (bytes.length > 128 * 1024 && records.length > 1) {
      const middle = records.length >> 1
      const area = records[middle].area
      let split = middle
      if (nearby?.[area]) {
        // Keep one copy of a dense area's reports and taxa in the bundle.
        while (split > 0 && records[split - 1].area === area) split--
        if (!split) {
          split = middle
          while (split < records.length && records[split].area === area) split++
        }
      }
      if (split < records.length) {
        pack(records.slice(0, split))
        pack(records.slice(split))
        return
      }
    }
    for (const { id } of records) lookup[searchBucket(id)][id] = bundles.length
    bundles.push(bytes)
  }
  for (let start = 0; start < trails.length;) {
    let end = Math.min(start + 64, trails.length)
    const area = trails[end - 1].area
    if (nearby?.[area]) {
      while (end < Math.min(start + 128, trails.length) && trails[end].area === area) end++
    }
    pack(trails.slice(start, end))
    start = end
  }
  if (bundles.length + lookup.length > fileBudget) {
    console.log('Trail guide bundles exceed the remaining site file budget, using release shards')
    return { featuredReports, fragments }
  }
  const dir = '/trail-guides-v1/' + release
  const target = join(output, dir.slice(1))
  mkdirSync(target, { recursive: true })
  lookup.forEach((part, i) => writeFileSync(join(target, 'index-' + i + '.json'), JSON.stringify(part)))
  bundles.forEach((part, i) => writeFileSync(join(target, 'guides-' + i + '.bin'), part))
  console.log('Trail guide bundles', bundles.length, 'files', bundles.reduce((total, part) => total + part.length, 0), 'bytes')
  return { trailGuides: dir, featuredReports, fragments }
}

/** The Yosemite fork whose shared approach and Mist Trail branch the home page link demonstrates. */
export const featuredTrail = 'osm-r-6451906'
/** California ground squirrel, the original pick, stays first while it reports on two stretches. */
const preferredSpecies = '8080937'

/**
 * Picks the animal for the home page's section-report link: one reported on at
 * least two Mist Trail sections, so the numbered stretches have something to
 * compare. A release with Mist Trail sections where no animal qualifies throws,
 * so the link cannot silently drop out of a production build.
 */
export function featuredSighting(
  areas: ReportArea[] | undefined,
  trailRecord: string | undefined,
  taxa: Record<string, Pick<Species, 'name' | 'group'>>,
  required: boolean,
) {
  const totals = new Map<string, { stretches: number; visits: number }>()
  for (const { reports } of areas ?? []) {
    for (const [id, [visits]] of Object.entries(reports)) {
      const total = totals.get(id) ?? { stretches: 0, visits: 0 }
      totals.set(id, { stretches: total.stretches + 1, visits: total.visits + visits })
    }
  }
  const eligible = [...totals].filter(([id, { stretches }]) =>
    stretches >= 2 && taxa[id] && !['Plants', 'Fungi'].includes(taxa[id].group))
  eligible.sort(([a, x], [b, y]) =>
    Number(b === preferredSpecies) - Number(a === preferredSpecies) || y.visits - x.visits || a.localeCompare(b))
  if (!eligible.length || !trailRecord) {
    if (required) throw Error('No animal has reports on two Mist Trail sections, so the featured report link would be missing')
    return undefined
  }
  const speciesId = eligible[0][0]
  return {
    trailId: featuredTrail,
    trailName: (JSON.parse(trailRecord) as Trail).name,
    speciesId,
    speciesName: taxa[speciesId].name,
  }
}
