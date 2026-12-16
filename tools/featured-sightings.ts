import { art, type FeaturedSighting, type Point, type ReportArea, type Species, type Trail } from '../src/model'
import { reportAnchor, stretchLabel } from '../src/report-sections'
import { displayName, leads } from '../src/species-list'

const mile = 1609.344
/** Section and segment names ("ADT - Seg 8", "Crosstown Trail - Section 4") are pieces of longer routes, not hikes. */
const pieceName = /\b(?:seg|segment|section|stage)\b/i
/**
 * Names a featured card or list can lead with: not a piece of a longer route,
 * not a road or a signed route ("Pole Road", "HikANation Historical Route"),
 * and starting with a letter rather than a route number ("1.38 route").
 */
export const hikeName = (name: string) => /^\p{L}/u.test(name) && !pieceName.test(name) && !/\b(?:road|route|rd)\b/i.test(name)

/**
 * Candidates for the home page's featured sighting card: for each day hike
 * with trail sections, the animal reported on the most visits across two or
 * more of its stretches. The card draws those stretches, so each pick carries
 * a small pre-projected map, the section counts, the whole-trail count and the
 * species' monthly reporting pattern for seasonal rotation.
 *
 * A release with trail sections must yield at least one pick, so the card
 * cannot silently drop out of a production build.
 */
export function featuredSightings(
  sections: Record<string, ReportArea[]>,
  trail: (id: string) => Trail | undefined,
  taxa: Record<string, Species>,
  pieces: Record<string, string> = {},
  limit = 24,
): FeaturedSighting[] {
  const picks: (FeaturedSighting & { rank: number })[] = []
  for (const [trailId, areas] of Object.entries(sections)) {
    if (pieces[trailId]) continue
    const t = trail(trailId)
    if (!t || !hikeName(t.name) || t.length_m < mile || t.length_m > 12 * mile) continue
    const totals = new Map<string, { stretches: number; visits: number }>()
    for (const { reports } of areas) {
      for (const [id, [visits]] of Object.entries(reports)) {
        const total = totals.get(id) ?? { stretches: 0, visits: 0 }
        totals.set(id, { stretches: total.stretches + 1, visits: total.visits + visits })
      }
    }
    const whole = new Map(t.rows.map((row) => [row.species_id, row.k]))
    const best = [...totals]
      .filter(([id, { stretches }]) => stretches >= 2 && taxa[id] && leads(taxa[id].group) && whole.get(id))
      .sort(([a, x], [b, y]) => y.visits - x.visits || whole.get(b)! - whole.get(a)! || a.localeCompare(b))[0]
    if (!best) continue
    const [speciesId, { visits }] = best
    const species = taxa[speciesId]
    const stretches = areas.filter(({ reports }) => reports[speciesId])
    const profile = species.profiles[t.region]?.month ?? species.profiles['*']?.month
    picks.push({
      rank: visits,
      trailId,
      trailName: t.name,
      speciesId,
      speciesName: displayName(species),
      group: species.group,
      photo: species.media?.url.startsWith('/data/') ? species.media.url : undefined,
      art: art(species) === 8 ? undefined : art(species),
      anchor: t.anchor,
      wholeVisits: whole.get(speciesId)!,
      months: profile ? profile.factors.map((f) => Math.round(f * 100) / 100) : Array(12).fill(1),
      sections: stretches.map(({ label, lines, reports }) => ({
        label: stretchLabel(label, t.lines, lines), visits: reports[speciesId][0],
      })),
      map: miniMap(t.lines, stretches),
    })
  }
  if (Object.keys(sections).length && !picks.length) {
    throw Error('No day hike has an animal reported on two of its sections, so the featured sighting card would be missing')
  }
  return picks
    .sort((a, b) => b.rank - a.rank || a.trailId.localeCompare(b.trailId))
    .slice(0, limit)
    .map(({ rank: _, ...pick }) => pick)
}

/**
 * Projects the trail and its reporting stretches into a small SVG box, north
 * up, with lines simplified to what a 300-pixel card can show.
 */
export function miniMap(trail: Point[][], stretches: Pick<ReportArea, 'lines'>[]): FeaturedSighting['map'] {
  const all = [...trail, ...stretches.flatMap((s) => s.lines)].flat()
  const lons = all.map(([x]) => x),
    lats = all.map(([, y]) => y)
  const [west, east, south, north] = [Math.min(...lons), Math.max(...lons), Math.min(...lats), Math.max(...lats)]
  const squash = Math.cos(((south + north) / 2) * (Math.PI / 180))
  const span = Math.max((east - west) * squash, north - south) || 1
  const size = 100,
    pad = 8
  const width = Math.round(((east - west) * squash / span) * size) + 2 * pad
  const height = Math.round(((north - south) / span) * size) + 2 * pad
  const project = ([x, y]: Point): Point => [
    round(pad + ((x - west) * squash / span) * size),
    round(pad + ((north - y) / span) * size),
  ]
  const path = (lines: Point[][]) =>
    lines
      .map((line) => simplify(line.map(project), 0.6))
      .filter((line) => line.length > 1)
      .map((line) => 'M' + line.map(([x, y]) => x + ' ' + y).join('L'))
      .join('')
  return {
    width,
    height,
    trail: path(trail),
    sections: stretches.map((s) => path(s.lines)),
    marks: stretches.map((s) => project(reportAnchor({ label: '', lines: s.lines, visits: 0, groupVisits: 0 }))),
  }
}

const round = (value: number) => Math.round(value * 10) / 10

/** Douglas-Peucker: drops points closer than `tolerance` to the simplified line. */
function simplify(line: Point[], tolerance: number): Point[] {
  if (line.length < 3) return line
  const [ax, ay] = line[0],
    [bx, by] = line[line.length - 1]
  const dx = bx - ax,
    dy = by - ay,
    length = Math.hypot(dx, dy)
  let far = 0,
    index = 0
  for (let i = 1; i < line.length - 1; i++) {
    const [x, y] = line[i]
    const d = length ? Math.abs(dy * x - dx * y + bx * ay - by * ax) / length : Math.hypot(x - ax, y - ay)
    if (d > far) [far, index] = [d, i]
  }
  if (far <= tolerance) return [line[0], line[line.length - 1]]
  return [...simplify(line.slice(0, index + 1), tolerance).slice(0, -1), ...simplify(line.slice(index), tolerance)]
}
