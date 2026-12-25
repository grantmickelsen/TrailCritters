import { critterArt } from './critter-art'
import type { Species } from './model'

type Cutout = 'deer' | 'fox' | 'bobcat' | 'rabbit' | 'quail' | 'jay' | 'woodpecker' | 'owl'
  | 'butterfly' | 'frog' | 'lizard' | 'snake'
export type Kind = Cutout | keyof typeof critterArt
type Taxon = Pick<Species, 'name' | 'group'> & Partial<Pick<Species, 'scientific' | 'order'>>
export type Journey = { kind: Kind; x: number; y: number; trailId?: string }

const namedTiles: Partial<Record<string, (readonly [Kind, RegExp])[]>> = {
  Mammals: [
    ['squirrel', /\b(squirrel|chipmunk|marmot|sciurus|tamias|tamiasciurus|marmota|otospermophilus|callospermophilus|neotamias)\b/i],
    ['rodent', /\b(mouse|rat|vole|gopher)\b/i],
    ['bear', /\b(bear|ursus)\b/i],
    ['bobcat', /\b(bobcat|lynx)\b/i],
    ['cat', /\b(cougar|mountain lion|puma|felis)\b/i],
    ['fox', /\b(fox|urocyon|vulpes)\b/i],
    ['canid', /\b(coyote|wolf|dog|canis)\b/i],
    ['deer', /\b(deer|elk|odocoileus|cervus)\b/i],
    ['goat', /\b(sheep|goat|ovis|capra)\b/i],
    ['rabbit', /\b(rabbit|hare|cottontail|jackrabbit|sylvilagus|lepus)\b/i],
    ['seal', /\b(seal|sea lion|phoca|mirounga|zalophus|eumetopias|arctocephalus)\b/i],
  ],
  Birds: [
    ['quail', /\b(quail|callipepla|oreortyx)\b/i],
    ['jay', /\b(jay|aphelocoma|cyanocitta|gymnorhinus)\b/i],
    ['woodpecker', /\b(woodpecker|flicker|sapsucker|melanerpes|dryobates|sphyrapicus|colaptes)\b/i],
    ['owl', /\b(owl|bubo|strix|tyto|otus|glaucidium|megascops)\b/i],
    ['hummingbird', /\b(hummingbird|calypte|selasphorus|archilochus|stellula|cynanthus|eugenes)\b/i],
    ['duck', /\b(duck|goose|swan|mallard|teal|merganser)\b/i],
    ['raptor', /\b(hawk|eagle|falcon|kestrel|condor|vulture|osprey|harrier)\b/i],
    ['heron', /\b(heron|egret|bittern|ardea|egretta|botaurus|ixobrychus|nycticorax|butorides)\b/i],
    ['shorebird', /\b(sandpiper|plover|curlew|yellowlegs|snipe|whimbrel|avocet|willet|godwit|dunlin|sanderling|calidris|tringa|numenius|charadrius)\b/i],
  ],
  Reptiles: [
    ['turtle', /\b(turtle|tortoise|terrapin|gopherus|actinemys|trachemys|chelydra|chelonia|dermochelys|lepidochelys|caretta|chrysemys|pseudemys|apalone)\b/i],
    ['snake', /\b(\w*snake|boa|racer|whipsnake|coachwhip|sidewinder|asp|crotalus|thamnophis|pituophis|lampropeltis|rhinocheilus|coluber|masticophis|charina|lichanura|hypsiglena|tantilla|trimorphodon|salvadora|chionactis|diadophis|contia|natrix|nerodia|oxyrhopus|leptotyphlops|ramphotyphlops|indotyphlops)\b/i],
    ['reptile', /\b(legless|anniella)\b/i],
    ['lizard', /\b(lizard|gecko|skink|iguana|chuckwalla|sceloporus|elgaria|uta|urosaurus|phrynosoma|aspidoscelis|plestiodon|xantusia|coleonyx|sauromalus|dipsosaurus|gambelia|crotaphytus|anolis|callisaurus|petrosaurus|uma|scincella|hemidactylus|tarentola|mediodactylus)\b/i],
  ],
  Amphibians: [
    ['salamander', /\b(salamander|newt|axolotl|batrachoseps|taricha|dicamptodon|ambystoma|aneides|ensatina|plethodon|hydromantes)\b/i],
    ['frog', /\b(\w*frog|toad|pseudacris|rana|lithobates|anaxyrus|spea|scaphiopus|bufo)\b/i],
  ],
  Insects: [
    ['butterfly', /\b(butterfly|monarch|painted lady|swallowtail|mourning cloak|fritillary|hairstreak|skipper|danaus|papilio|vanessa|pieris|limenitis)\b/i],
    ['moth', /\b(moth|silkmoth|sphinx moth)\b/i],
    ['ant', /\b(ant|formica|camponotus|solenopsis|pogonomyrmex|tetramorium|linepithema|pheidole)\b/i],
    ['bee', /\b(bee|bumblebee|honeybee|apis|bombus|osmia|andrena|halictus|megachile|xylocopa)\b/i],
    ['beetle', /\b(beetle|ladybug|ladybird|weevil)\b/i],
    ['dragonfly', /\b(dragonfly|damselfly)\b/i],
    ['mantis', /\b(mantis|mantid)\b/i],
    ['grasshopper', /\b(grasshopper|katydid|cricket|locust)\b/i],
  ],
}

const orderTiles: Partial<Record<string, Kind>> = {
  chiroptera: 'bat', rodentia: 'rodent', cetacea: 'whale',
  anseriformes: 'duck', accipitriformes: 'raptor', falconiformes: 'raptor', strigiformes: 'owl',
  testudines: 'turtle', caudata: 'salamander', urodela: 'salamander', anura: 'frog',
  coleoptera: 'beetle', diptera: 'fly', lepidoptera: 'winged', odonata: 'dragonfly', orthoptera: 'grasshopper', mantodea: 'mantis',
}

const groupTiles: Partial<Record<string, Kind>> = {
  Mammals: 'mammal', Birds: 'bird', Insects: 'insect', Reptiles: 'reptile', Amphibians: 'amphibian',
  Plants: 'plant', Fungi: 'fungus', Mushrooms: 'fungus',
}

export function chooseCritter(species?: Taxon): Kind {
  if (!species) return 'trail'
  const names = `${species.name} ${species.scientific ?? ''}`
  return namedTiles[species.group]?.find(([, pattern]) => pattern.test(names))?.[0]
    ?? orderTiles[species.order?.toLowerCase() ?? ''] ?? groupTiles[species.group] ?? 'trail'
}
