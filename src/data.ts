import type { Aliases, Box, Credit, Guide, Meta, Species, Trail } from './model'
export type Manifest = {
  trail: Record<string, string>
  species: Record<string, string>
  credits: Record<string, string>
  postings: Record<string, { path: string; bounds: Box }[]>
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
export async function bootstrap() {
  const url = location.search.includes('catalog=california')
    ? '/data/baseline.json'
    : '/data/current.json'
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
export async function guide(m: Meta, id: string): Promise<Guide> {
  const trail = await lookup<Trail>(m, 'trail', id)
  const [items, credits] = await Promise.all([
    Promise.all(trail.rows.map((r) => taxon(m, r.species_id))),
    (await manifest(m)).credits[id] ? lookup<Credit[]>(m, 'credits', id) : [],
  ])
  return { trail, taxa: Object.fromEntries(items.map((s) => [s.id, s])), credits, cutoff: m.cutoff }
}
