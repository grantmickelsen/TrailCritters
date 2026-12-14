import type { Point, ReportSection } from './model'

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
