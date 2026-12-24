export const mile = 1609.344
const foot = 0.3048
export const milesLabel = (m: number) => (m / mile).toFixed(m < 10 * mile ? 2 : 1)
export const feetLabel = (m: number) => Math.round(m / foot).toLocaleString('en-US')
/** A distance a hiker can act on: feet when close, miles when not. */
export function nearLabel(m: number) {
  if (m >= 300) return (m / mile).toFixed(1) + ' mi'
  const feet = m / foot
  return (feet < 100 ? Math.max(10, Math.round(feet / 10) * 10) : Math.round(feet / 50) * 50) + ' ft'
}
/** 0:42:07 while recording. */
export function clockLabel(seconds: number) {
  const s = Math.max(0, Math.floor(seconds))
  const two = (n: number) => String(n).padStart(2, '0')
  return Math.floor(s / 3600) + ':' + two(Math.floor(s / 60) % 60) + ':' + two(s % 60)
}
/** 2 h 5 min, for estimates. */
export function durationLabel(seconds: number) {
  const minutes = Math.max(1, Math.round(seconds / 60))
  if (minutes < 60) return minutes + ' min'
  return Math.floor(minutes / 60) + ' h' + (minutes % 60 ? ' ' + (minutes % 60) + ' min' : '')
}
/** Minutes per mile, or a dash before there is enough to go on. */
export function paceLabel(meters: number, seconds: number) {
  if (meters < 30 || seconds <= 0) return '–'
  const pace = Math.round(seconds / (meters / mile))
  return pace >= 5999 ? '–' : Math.floor(pace / 60) + ':' + String(pace % 60).padStart(2, '0')
}
export const timeLabel = (at: number) =>
  new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
