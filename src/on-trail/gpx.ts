import type { Hike } from './tracker'

const escape = (text: string) =>
  text.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')

/** The recorded track as GPX 1.1, which other hiking apps can import. */
export function toGpx(hike: Hike) {
  const iso = (time: number) => new Date(time).toISOString()
  const marks = hike.waypoints.map(({ point, time, label }) =>
    `  <wpt lat="${point[1]}" lon="${point[0]}"><time>${iso(time)}</time><name>${escape(label)}</name></wpt>`)
  const segments = hike.track.filter((segment) => segment.length).map((segment) => '    <trkseg>\n' +
    segment.map(([lng, lat, time, z]) => `      <trkpt lat="${lat}" lon="${lng}">` +
      (z === null ? '' : `<ele>${z}</ele>`) + `<time>${iso(time)}</time></trkpt>`).join('\n') + '\n    </trkseg>')
  return ['<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="TrailCritters" xmlns="http://www.topografix.com/GPX/1/1">',
    `  <metadata><name>${escape(hike.name)}</name><time>${iso(hike.startedAt)}</time></metadata>`,
    ...marks,
    '  <trk>', `    <name>${escape(hike.name)}</name>`, ...(hike.notes ? [`    <desc>${escape(hike.notes)}</desc>`] : []),
    ...segments, '  </trk>', '</gpx>', ''].join('\n')
}
export function saveGpx(hike: Hike) {
  const url = URL.createObjectURL(new Blob([toGpx(hike)], { type: 'application/gpx+xml' }))
  const link = document.createElement('a')
  link.href = url
  link.download = (hike.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'hike') + '.gpx'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 3000)
}
