import { distance, localDate, type FeaturedSighting, type Point } from './model'

export type Choice = { sighting: FeaturedSighting; why: 'near' | 'season' | 'today'; miles?: number; month: number }

const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
  'November', 'December']
export const monthName = (month: number) => months[month]

/**
 * The sighting for the home page card. A visitor who gave a ZIP code sees the
 * nearest one. Otherwise the pick rotates daily through the half of the pool
 * whose species are most reported in the current month, so the card changes
 * with the seasons and between visits while staying deterministic for a day.
 */
export function chooseSighting(pool: FeaturedSighting[] | undefined, now: number, start?: Point): Choice | undefined {
  if (!pool?.length) return undefined
  const [year, month, day] = localDate(now).split('-').map(Number)
  const index = month - 1
  if (start) {
    const [sighting, metres] = pool
      .map((s) => [s, distance(start, [[s.anchor]])] as const)
      .reduce((best, next) => (next[1] < best[1] ? next : best))
    return { sighting, why: 'near', miles: Math.max(1, Math.round(metres / 1609.344)), month: index }
  }
  const seasonal = pool
    .map((sighting, order) => ({ sighting, order, level: sighting.months[index] ?? 0 }))
    .sort((a, b) => b.level - a.level || a.order - b.order)
    .slice(0, Math.ceil(pool.length / 2))
  const days = Math.floor(Date.UTC(year, index, day) / 86400000)
  const { sighting, level } = seasonal[days % seasonal.length]
  return { sighting, why: level >= 0.5 ? 'season' : 'today', month: index }
}
