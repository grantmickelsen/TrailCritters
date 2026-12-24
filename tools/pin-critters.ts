import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chooseCritter, type Kind } from '../src/critter'
import type { Meta, Species, Trail } from '../src/model'

// Animals people look out for whose silhouettes stay readable on a small map
// pin, most sought-after first.
const pinKinds: Kind[] = [
  'bear', 'bobcat', 'fox', 'turtle', 'heron', 'hummingbird', 'snake', 'frog',
  'deer', 'quail', 'rabbit', 'butterfly', 'squirrel',
]

/**
 * An animal for the home map pin of each trail. Every animal shown has regular
 * reports on its trail, and the least used one so far goes first, so the map
 * shows a variety. Every third trail, and any trail without one of these
 * animals, is left out and keeps the paw print.
 */
export function pinCritters(trails: Pick<Trail, 'id' | 'rows'>[], taxa: Record<string, Species>) {
  const pins: Record<string, Kind> = {}
  const used = new Map<Kind, number>()
  trails.forEach((trail, i) => {
    if (i % 3 === 2) return
    const kinds = new Set(trail.rows.filter((row) => !row.few && taxa[row.species_id])
      .map((row) => chooseCritter(taxa[row.species_id])))
    const [kind] = pinKinds.filter((kind) => kinds.has(kind))
      .sort((a, b) => (used.get(a) ?? 0) - (used.get(b) ?? 0))
    if (!kind) return
    pins[trail.id] = kind
    used.set(kind, (used.get(kind) ?? 0) + 1)
  })
  return pins
}

/** Pins for the trails the home map shows: the featured trails, or the release's overview. */
export function readPinCritters(release: string, data: string, featured?: { id: string }[]) {
  const read = <T>(path: string): T => JSON.parse(readFileSync(join(data, release, path), 'utf8'))
  const meta = read<Meta>('meta.json')
  const index = read<{ trail: Record<string, string>; species: Record<string, string> }>(meta.manifest)
  const shards = new Map<string, Record<string, unknown>>()
  const find = <T>(paths: Record<string, string>, id: string) => {
    const path = paths[id]
    if (!path) return undefined
    if (!shards.has(path)) shards.set(path, read(path))
    return shards.get(path)![id] as T | undefined
  }
  const trails = (featured ?? meta.overview).flatMap(({ id }) => find<Trail>(index.trail, id) ?? [])
  const taxa: Record<string, Species> = {}
  for (const { species_id: id } of trails.flatMap((trail) => trail.rows)) {
    const species = taxa[id] ?? find<Species>(index.species, id)
    if (species) taxa[id] = species
  }
  return pinCritters(trails, taxa)
}
