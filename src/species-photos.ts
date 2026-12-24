import type { Species } from './model'

/**
 * Hand-reviewed wildlife photos, kept in photos/ and written beside the release
 * at build time (tools/species-photos.ts). They replace every photo inside the
 * release, which was picked without anyone looking at it: a species without a
 * reviewed photo shows its group icon.
 */
export type SpeciesPhoto = Omit<NonNullable<Species['media']>, 'url'>

const location = /^\/species-photos-v1\/[0-9a-f]{12}$/
export const isPhotoPath = (path: string | undefined): path is string => !!path && location.test(path)
export const photoFile = (path: string, id: string) => `${path}/photo-${id}.webp`

export function withPhoto<T extends Pick<Species, 'id' | 'media'>>(species: T, path: string, photo?: SpeciesPhoto): T {
  return { ...species, media: photo ? { ...photo, url: photoFile(path, species.id) } : null }
}
