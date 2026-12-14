import type { Box, Point, Trail } from './model'

export type Grid = {
  bounds: Box
  size: number
  z: number[] // decimetres, west to east, starting at the north edge
  cover: number[]
  flora?: string // LANDFIRE type, cover, height planes
  shore?: { size: number; bits: string } // packed WorldCover water mask, north-west first
  channels?: { river: boolean; points: Point[] }[] // downstream, 0..4096 from NW
  partial?: boolean
}

type TrailKey = Pick<Trail, 'id' | 'version'>

function packPath(trail: TrailKey) {
  let shard = 0
  if (!trail.version.startsWith('sample-'))
    for (const byte of new TextEncoder().encode(trail.id)) shard = (shard * 31 + byte) % 4096
  return `/terrain/${trail.version}/${shard}.bin`
}

export async function readTerrain(trail: TrailKey, signal: AbortSignal) {
  const response = await fetch(packPath(trail), { signal })
  if (!response.ok || !response.body) throw Error('Missing terrain')
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
  const grid: Grid = (await new Response(stream).json())[trail.id]
  if (
    !grid ||
    !Number.isInteger(grid.size) ||
    grid.size < 2 ||
    grid.size > 97 ||
    !grid.bounds.every(Number.isFinite) ||
    !(grid.bounds[2] > grid.bounds[0] && grid.bounds[3] > grid.bounds[1]) ||
    grid.z.length !== grid.size ** 2 ||
    grid.cover.length !== grid.z.length ||
    !grid.z.every(Number.isFinite) ||
    (grid.channels !== undefined &&
      (!Array.isArray(grid.channels) ||
        !grid.channels.every(
          ({ river, points }) =>
            typeof river === 'boolean' &&
            Array.isArray(points) &&
            points.length >= 2 &&
            points.every(
              (p) =>
                Array.isArray(p) &&
                p.length === 2 &&
                p.every((n) => Number.isInteger(n) && n >= 0 && n <= 4096),
            ),
        )))
  )
    throw Error('Invalid grid')
  return grid
}
