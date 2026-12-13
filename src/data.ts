import type { Aliases, Box, Credit, Guide, Meta, Point, Report, ReportSection, Species, Trail } from './model'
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
  const { release, searchLookup } = await json<{ release: string; searchLookup?: string }>(url)
  const meta = await json<Meta>('/data/' + release + '/meta.json')
  if (meta.schema !== 1 || meta.release !== release) throw Error('Unsupported release')
  return { meta: { ...meta, searchLookup }, aliases: await json<Aliases>(root(meta) + meta.aliases) }
}
async function lookup<T>(meta: Meta, kind: 'species' | 'trail' | 'credits', id: string) {
  const path = (await manifest(meta))[kind][id]
  if (!path) throw Error('Missing record')
  return (await json<Record<string, T>>(root(meta) + path))[id]
}
export const taxon = (m: Meta, id: string) => lookup<Species>(m, 'species', id)
export async function sectionReports(m: Meta, guide: Guide, species: string): Promise<ReportSection[]> {
  const path = guide.sectionPath
  if (!path || !/^sections-\d+\.json$/.test(path)) return []
  type Section = { label: string; lines: Point[][]; reports: Record<string, [number, number]> }
  const areas = (await json<Record<string, Section[]>>(root(m) + path))[guide.trail.id] ?? []
  return areas.flatMap(({ label, lines, reports }) => {
    const counts = reports[species]
    return counts ? [{ label, lines, visits: counts[0], groupVisits: counts[1] }] : []
  })
}
export async function guide(m: Meta, id: string): Promise<Guide> {
  const index = await manifest(m)
  const trail = await lookup<Trail>(m, 'trail', id)
  // Select the same 0.1° area centered on the 0.05° grid as the wildlife build.
  const area = trail.anchor.map((coordinate) => Math.floor(coordinate * 20 + 0.5)).join(',')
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
