import type { Species } from './model'

const critters = [
  'deer',
  'fox',
  'bobcat',
  'rabbit',
  'quail',
  'jay',
  'woodpecker',
  'owl',
  'butterfly',
  'frog',
  'lizard',
  'snake',
] as const
type Kind = (typeof critters)[number]
export type Journey = { kind: Kind; x: number; y: number }

export function chooseCritter(species?: Pick<Species, 'name' | 'group'>): Kind {
  if (species) {
    const name = species.name.toLowerCase()
    for (const kind of critters) if (name.includes(kind)) return kind
    if (/hare|cottontail/.test(name)) return 'rabbit'
    if (/elk|antelope/.test(name)) return 'deer'
    if (/lynx|lion/.test(name)) return 'bobcat'
    if (/salamander|newt|skink/.test(name)) return 'lizard'
    if (species.group === 'Birds') return 'jay'
    if (species.group === 'Insects') return 'butterfly'
    if (species.group === 'Reptiles') return 'snake'
    if (species.group === 'Amphibians') return 'frog'
    if (species.group === 'Mammals') return 'fox'
  }
  return critters[Math.floor(Math.random() * critters.length)]
}
