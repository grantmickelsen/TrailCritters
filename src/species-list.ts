import { fold, type Report, type ReportArea, type Species } from './model'

/**
 * Groups that sit behind a filter. Mammals, birds, reptiles, amphibians and any
 * other animal group lead the field guide by default.
 */
export const quietGroups = new Set(['Insects', 'Plants', 'Fungi'])
export const leads = (group: string) => !quietGroups.has(group)

export const filters = [
  { id: 'animals', label: 'Animals', match: leads },
  { id: 'mammals', label: 'Mammals', match: (g: string) => g === 'Mammals' },
  { id: 'birds', label: 'Birds', match: (g: string) => g === 'Birds' },
  { id: 'herps', label: 'Reptiles & Amphibians', match: (g: string) => g === 'Reptiles' || g === 'Amphibians' },
  { id: 'bugs', label: 'Bugs', match: (g: string) => g === 'Insects' },
  { id: 'plants', label: 'Plants & Fungi', match: (g: string) => g === 'Plants' || g === 'Fungi' },
  { id: 'all', label: 'All', match: () => true },
] as const
export type Filter = (typeof filters)[number]['id']
export const defaultFilter: Filter = 'animals'
export const inFilter = (filter: Filter, group: string) =>
  (filters.find((f) => f.id === filter) ?? filters[0]).match(group)

/**
 * Reports of each species: separate visits (one observer's day or one
 * checklist) that recorded it. With route sections, the count is the sum of
 * the selected sections' visit counts. This is the only place list counts are
 * made, so whole-trail and section counts can be reconciled here.
 */
export function reportCounts(rows: Pick<Report, 'species_id' | 'k'>[], sections?: Pick<ReportArea, 'reports'>[]) {
  const counts = new Map<string, number>()
  if (!sections) {
    for (const row of rows) counts.set(row.species_id, row.k)
    return counts
  }
  for (const section of sections) {
    for (const [id, [visits]] of Object.entries(section.reports)) counts.set(id, (counts.get(id) ?? 0) + visits)
  }
  return counts
}

const minor = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'with'])

/**
 * The English name to show, or null when the record has none. Names arrive
 * from several sources with mixed conventions, so they get one display rule:
 * - A name that only repeats the scientific name, or is a bird banding code
 *   such as "WHWA", is not a common name.
 * - "Pacific Diver/Loon" and "White-billed Diver/Yellow-billed Loon" keep the
 *   last alternative, the North American name: "Pacific Loon".
 * - A trailing qualifier moves to the front: "Herring Gull (American)" becomes
 *   "American Herring Gull".
 * - Each word starts with a capital, as in bird checklists, except short
 *   joining words. Letters after the first and after hyphens stay as stored,
 *   so "Douglas-fir" and "McCown's" are unchanged.
 */
export function commonName(species: Pick<Species, 'name' | 'scientific'>): string | null {
  let name = species.name.replace(/\s+/g, ' ').trim()
  if (!name || fold(name) === fold(species.scientific) || /^[A-Z]{2,6}$/.test(name)) return null
  if (name.includes('/')) {
    const parts = name.split('/').map((part) => part.trim()).filter(Boolean)
    const last = parts.at(-1) ?? name
    name = last.includes(' ') || parts.length < 2 ? last : parts[0].replace(/\S+$/, last)
  }
  name = name.replace(/^(.+?) \(([^()]+)\)$/, '$2 $1')
  return name
    .split(' ')
    .map((word, i) => (i && minor.has(word.toLowerCase()) ? word.toLowerCase() : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ')
}

/** Scientific names use a true multiplication sign for hybrids. */
export const scientificName = (species: Pick<Species, 'scientific'>) => species.scientific.replace(/ x /g, ' × ')

export const displayName = (species: Pick<Species, 'name' | 'scientific'>) =>
  commonName(species) ?? scientificName(species)

export type Ranked<T> = T & { count: number; name: string; scientificOnly: boolean }

/**
 * Most reported first, then by displayed name. Rows without a count, such as
 * species with no reports in the selected sections, are left out.
 */
export function rankReports<T extends { species_id: string; s: Species }>(rows: T[], counts: Map<string, number>): Ranked<T>[] {
  return rows
    .flatMap((row) => {
      const count = counts.get(row.species_id) ?? 0
      const common = commonName(row.s)
      return count > 0 ? [{ ...row, count, name: common ?? scientificName(row.s), scientificOnly: !common }] : []
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'en') || a.species_id.localeCompare(b.species_id))
}
