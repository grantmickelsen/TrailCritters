import type { Species } from './model'

/**
 * A species name corrected after the release was built, from taxonomy/<release>.json.
 * GBIF's backbone, which keys the release, files some California animals under
 * the wrong species or an obscure English name; the correction follows the
 * iNaturalist taxon that the species' observers actually chose.
 */
export type NameFix = {
  name: string
  scientific: string
  aliases: string[]
  /** Set for mushrooms, which the release files under Fungi with lichens, rusts and mildews. */
  group?: 'Mushrooms'
}

/** The corrected name, scientific name and search aliases, keeping the old names as aliases. */
export function withName<T extends Pick<Species, 'name' | 'scientific'>>(species: T, fix: NameFix | undefined): T {
  if (!fix) return species
  const old = (species as T & { aliases?: string[] }).aliases ?? []
  const aliases = [...new Set([...old, ...fix.aliases])].filter((a) => a !== fix.name && a !== fix.scientific)
  return { ...species, name: fix.name, scientific: fix.scientific, aliases, ...(fix.group && { group: fix.group }) }
}

export const speciesNamesPath = (release: string) => '/species-names-v1/' + release
