import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { searchBucket } from '../src/search-bucket'
import type { SpeciesPhoto } from '../src/species-photos'

type Entry = SpeciesPhoto & { scientific: string; crop: number[]; hash: string }
export type SpeciesPhotos = { path: string; photos: Map<string, SpeciesPhoto>; dir: string }

/**
 * The reviewed photos in photos/ (see tools/species_photos.py) whose species id and scientific name
 * match this release, or undefined for a release with no photos of its own, such as the sample.
 */
export function loadSpeciesPhotos(release: string, data: string, dir = 'photos'): SpeciesPhotos | undefined {
  const manifest = join(dir, 'photos.json')
  const source = join(data, release)
  const read = (file: string) => JSON.parse(readFileSync(join(source, file), 'utf8'))
  const meta = read('meta.json')
  if (!existsSync(manifest) || meta.sample || meta.baseline) return undefined
  const entries = JSON.parse(readFileSync(manifest, 'utf8')) as Record<string, Entry>
  const index = read(meta.manifest) as { species: Record<string, string> }
  const photos = new Map<string, SpeciesPhoto>()
  const digest = createHash('sha256')
  for (const file of [...new Set(Object.values(index.species))].sort()) {
    for (const [id, species] of Object.entries(read(file) as Record<string, { scientific: string }>)) {
      const entry = entries[id]
      if (!entry || entry.scientific !== species.scientific) continue
      const { scientific: _, crop: __, hash, ...photo } = entry
      const bytes = readFileSync(join(dir, `photo-${id}.webp`))
      if (createHash('sha256').update(bytes).digest('hex') !== hash) throw Error('Photo checksum mismatch for ' + id)
      photos.set(id, photo)
      digest.update(id + JSON.stringify(photo) + hash)
    }
  }
  if (!photos.size) throw Error('No reviewed photo matches this release')
  return { path: '/species-photos-v1/' + digest.digest('hex').slice(0, 12), photos, dir }
}

/** Writes the photos, and their credits in 64 buckets by species id. */
export function writeSpeciesPhotos({ path, photos, dir }: SpeciesPhotos, output: string) {
  const target = join(output, path.slice(1))
  mkdirSync(target, { recursive: true })
  const buckets = Array.from({ length: 64 }, () => ({}) as Record<string, SpeciesPhoto>)
  for (const [id, photo] of photos) {
    buckets[searchBucket(id)][id] = photo
    copyFileSync(join(dir, `photo-${id}.webp`), join(target, `photo-${id}.webp`))
  }
  buckets.forEach((bucket, i) => writeFileSync(join(target, i + '.json'), JSON.stringify(bucket)))
  return path
}
