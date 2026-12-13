import type { Species } from './model'

export const pilotPhotos: Partial<Record<string, NonNullable<Species['media']>>> = {
  's-1': {
    url: '/art/thumbnail-pilot/california-quail.webp',
    creator: 'Polinova',
    source: 'https://commons.wikimedia.org/wiki/File:CaliforniaQuail.jpg',
    license: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    modification: 'Cropped and resized',
  },
  's-2': {
    url: '/art/thumbnail-pilot/western-fence-lizard.webp',
    creator: 'Connor Long',
    source: 'https://commons.wikimedia.org/wiki/File:Male_Sceloporus_occidentalis_occidentalis.jpg',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    modification: 'Cropped and resized',
  },
  's-10': {
    url: '/art/thumbnail-pilot/bobcat.webp',
    creator: 'Marlin Harms',
    source: 'https://commons.wikimedia.org/wiki/File:Bobcat_(Lynx_rufus)_California.jpg',
    license: 'CC BY 2.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/2.0/',
    modification: 'Cropped and resized',
  },
}
