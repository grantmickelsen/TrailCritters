import type { Point, ReportArea, ReportSection, Species, Trail } from './model'

const colors = ['#62ddca', '#ffb567', '#cfb6fa', '#e7dc68']

export function reportColor(index: number) {
  return colors[index % colors.length]
}

export function reportAnchor({ lines }: ReportSection): Point {
  const paths = lines.map((line) => {
    const distances = line.map(([x, y], i) => i ? Math.hypot(x - line[i - 1][0], y - line[i - 1][1]) : 0)
    return { line, distances, length: distances.reduce((total, distance) => total + distance, 0) }
  })
  const { line, distances, length } = paths.reduce((longest, path) => path.length > longest.length ? path : longest)
  let remaining = length / 2
  for (let i = 1; i < line.length; i++) {
    if (remaining <= distances[i] && distances[i] > 0) {
      const [x, y] = line[i - 1]
      const fraction = remaining / distances[i]
      return [x + (line[i][0] - x) * fraction, y + (line[i][1] - y) * fraction]
    }
    remaining -= distances[i]
  }
  return line[0]
}

export const visitLabel = (count: number) =>
  count.toLocaleString() + (count === 1 ? ' reporting visit' : ' reporting visits')

export type SectionTotals = { visits: number; sections: number; exceeded: boolean }

/**
 * The whole-trail figure shown beside section counts: the same reporting
 * visits as the trail's species list, so the two views quote one number.
 */
export function sectionTotals(
  trail: Pick<Trail, 'rows'> | undefined,
  species: Pick<Species, 'id'> | undefined,
  sections: Pick<ReportSection, 'visits'>[],
): SectionTotals {
  const visits = trail?.rows.find((row) => row.species_id === species?.id)?.k ?? 0
  return { visits, sections: sections.length, exceeded: sections.some((section) => section.visits > visits) }
}

/** Says what each count includes, and why sections need not add up to the whole trail. */
export function sectionCountNote({ sections, exceeded }: SectionTotals) {
  return [
    'The whole-trail count includes iNaturalist and eBird reports closest to this trail.',
    'Section counts include iNaturalist reports within 100 m of each stretch.',
    exceeded ? 'Stretches another trail shares also count reports closest to that trail, so a section can exceed the whole trail.' : '',
    sections > 1 ? 'One visit can report from more than one stretch, so sections need not add up to the whole trail.' : '',
    'Counts reflect reporting effort.',
  ].filter(Boolean).join(' ')
}

/**
 * Species with qualifying reports on any of the given stretches, such as the
 * segments of one hike route. Section visit counts are not added up into a
 * route total: one visit can report from several stretches, and a stretch
 * shared with another trail also counts that trail's reports, so a sum can
 * exceed the whole trail. Lists keep the whole-trail count and use this only
 * to say which species were reported along the route.
 */
export function reportedOnStretches(sections: Pick<ReportArea, 'reports'>[]) {
  return new Set(sections.flatMap((section) => Object.keys(section.reports)))
}
