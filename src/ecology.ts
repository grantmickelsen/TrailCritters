import type { Grid } from './terrain'
import type { Reading } from './model'
import type { Flora, Satellite } from './observations'
import keys from './environment-keys.json'

export type Conditions = { now: number; reading?: Reading; flora?: Flora; satellite?: Satellite }
export type Kind =
  'pine' | 'redwood' | 'oak' | 'mixed' | 'scrub' | 'joshua' | 'grass' | 'fern' | 'stone' | 'bare'
const deciduous = new Set(keys.deciduous),
  broadleaf = new Set(keys.broadleaf),
  mixed = new Set(keys.mixed)
const riparian = new Set(keys.riparian),
  conifer = new Set(keys.conifer)
const deserts = new Set(keys.desert),
  dunes = new Set(keys.dunes)
const bedrock = new Set(keys.bedrock),
  badlands = new Set(keys.badlands)
export const clamp = (v: number) => Math.min(1, Math.max(0, v))
const mix = (a: number[], b: number[], v: number) => a.map((c, i) => c + (b[i] - c) * v)

export function windField(reading?: Reading) {
  // Meteorological bearing is where wind comes FROM. v increases southward.
  const radians = ((reading?.direction ?? 270) * Math.PI) / 180
  const east = -Math.sin(radians),
    south = Math.cos(radians)
  const windLoad = (kmh: number) => 1 - Math.exp(-Math.max(0, kmh) / 36)
  const sustained = windLoad(reading?.W ?? 0)
  const peak = Math.max(sustained, windLoad(reading?.gust ?? 0))
  const speed = 1.2 + 3.8 * sustained + peak
  function strength(t: number, along: number) {
    const wave = t * speed - along * 16
    const burst = (0.5 + 0.5 * Math.sin(wave * 0.39 + 0.65 * Math.sin(wave * 0.83))) ** 4
    return (sustained + (peak - sustained) * burst) * (0.78 + 0.22 * Math.sin(wave))
  }
  return { east, south, peak, sustained, speed, strength }
}
export type Wind = ReturnType<typeof windField>

// Derive one habitat per mesh vertex. LANDFIRE cover and height encode the
// growth form in the hundreds digit. Never treat a shrub height as tree metres.
export function habitat(grid: Grid, conditions: Conditions, dark: boolean) {
  const { flora, reading, satellite, now } = conditions
  const [w, s, e, n] = grid.bounds
  const lat = (s + n) / 2,
    lon = (w + e) / 2
  const desert = (lon > -117.55 && lat < 37) || (lon > -118.4 && lat > 35 && lat < 37.4)
  const coast = lon < -122.3 && lat > 36
  const date = new Date(now - 8 * 3600000)
  const month = date.getUTCMonth() + date.getUTCDate() / 31
  const spring = Math.cos(((month - 2.5) * Math.PI) / 6)
  const moisture = reading ? clamp(((reading.soil ?? 0.1) - 0.08) * 2.4 + reading.r48 / 45) : 0
  const reference = reading?.elevation ?? grid.z[Math.floor(grid.z.length / 2)] / 10
  const wind = windField(reading)
  const cloud = (reading?.C ?? 0) / 100
  const snowing = reading?.snowfall ?? (reading && reading.T <= 0 ? reading.rain : 0)
  const rain = Math.max(0, (reading?.rain ?? 0) - snowing / 0.7)
  const cells = grid.cover.map((cover, i) => {
    const u = (i % grid.size) / (grid.size - 1),
      v = Math.floor(i / grid.size) / (grid.size - 1)
    const p = Math.min(127, Math.floor(v * 128)) * 128 + Math.min(127, Math.floor(u * 128))
    const type = flora?.type[p] ?? 0,
      c = flora?.cover[p] ?? 0,
      h = flora?.height[p] ?? 0
    const altitude = grid.z[i] / 10
    const form = Math.floor(c / 100)
    const mapped = form >= 1 && form <= 3 && c !== 100
    const wet = riparian.has(type) || cover === 90
    const rocky = c === 31 || c === 100 || (!mapped && cover === 60)
    const developed = (c >= 21 && c <= 25) || (!mapped && cover === 50)
    const arid = type > 0 ? deserts.has(type) : desert
    const material = dunes.has(type)
      ? 'sand'
      : badlands.has(type)
        ? 'badland'
        : bedrock.has(type) || rocky
          ? 'rock'
          : 'soil'
    const tree = mapped ? form === 1 : cover === 10
    let kind: Kind
    if (cover === 80 || !cover || developed || c === 11) kind = 'bare'
    else if (rocky || cover === 70) kind = 'stone'
    else if (tree) {
      if (type === 7015) kind = 'redwood'
      else if (mixed.has(type) || type === 7043) kind = 'mixed'
      else if (broadleaf.has(type) || (!conifer.has(type) && altitude < 1000)) kind = 'oak'
      else kind = 'pine'
    } else if (type === 7082 && altitude > 750) kind = 'joshua'
    else if (mapped ? form === 2 : cover === 20) kind = 'scrub'
    else kind = 'grass'
    const density = mapped ? (c % 100) / 100 : kind === 'stone' ? 0.34 : tree ? 0.63 : 0.45
    const height =
      mapped && Math.floor(h / 100) === form ? (h % 100) / (form === 1 ? 1 : 10) : tree ? 16 : 0.6
    const seasonal =
      altitude > 1700 ? 0.48 - 0.35 * Math.cos((month * Math.PI) / 6) : 0.5 + 0.39 * spring
    const ndvi = satellite?.green?.[i] ?? NaN
    const green = clamp(
      (Number.isFinite(ndvi) ? 0.25 * seasonal + 0.75 * clamp((ndvi - 0.1) / 0.62) : seasonal) +
        moisture * 0.16 +
        (wet ? 0.18 : 0) -
        (arid ? 0.26 : 0),
    )
    const autumn =
      deciduous.has(type) || wet
        ? clamp(1 - Math.abs(month - 9.95 + clamp(altitude / 2500) * 0.8) / 1.45)
        : 0
    const index = satellite?.snow?.[i] ?? NaN
    const temp = (reading?.T ?? 0) - (altitude - reference) * 0.0065
    const depth = reading?.snowDepth
    const patch = Math.sin(u * 32 + Math.sin(v * 19)) * 0.09 + Math.sin(v * 47 - u * 9) * 0.08
    const modeled =
      depth != null && depth > 0
        ? clamp(
            depth * 6 +
              clamp((altitude - reference) / 450) * 0.28 +
              patch -
              clamp((temp - 3) / 15) * 0.4,
          )
        : 0
    const winter = clamp((altitude - 2600 + 750 * Math.cos(((month - 1) * Math.PI) / 6)) / 580 + patch)
    const snow =
      cover === 80
        ? 0
        : Math.max(
            cover === 70 ? 1 : 0,
            modeled,
            Number.isFinite(index) ? clamp((index - 0.12) * 1.3 + patch) : depth == null ? winter : 0,
          )
    const mineral =
      material === 'sand'
        ? [233, 209, 160]
        : material === 'badland'
          ? [210, 153, 113]
          : arid
            ? [224, 166, 109]
            : altitude > 1200
              ? [176, 167, 153]
              : [192, 166, 128]
    const meadow = mix(
      arid ? [219, 175, 109] : [218, 179, 99],
      wet ? [101, 161, 112] : [143, 180, 90],
      green,
    )
    const forest = mix(
      coast ? [98, 138, 93] : [137, 147, 85],
      coast ? [49, 112, 91] : [67, 125, 82],
      green,
    )
    let rgb =
      kind === 'stone'
        ? mineral
        : kind === 'bare'
          ? [185, 165, 135]
          : tree
            ? mix(meadow, forest, 0.36 + density * 0.62)
            : kind === 'grass'
              ? meadow
              : mix(meadow, arid ? [154, 143, 86] : [97, 131, 85], 0.25 + density * 0.65)
    rgb = mix(rgb, [201, 127, 50], autumn * 0.58)
    rgb = mix(rgb, [37, 69, 68], moisture * (rocky ? 0.31 : 0.21))
    rgb = mix(rgb, [240, 245, 239], snow)
    if (dark) rgb = rgb.map((v, k) => v * [0.57, 0.69, 0.78][k])
    return { kind, density, height, green, autumn, snow, rgb, arid, wet, material }
  })
  return { cells, wind, cloud, rain, snowing }
}
export type Habitat = ReturnType<typeof habitat>
