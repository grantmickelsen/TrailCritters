<script lang="ts">
  import { onDestroy, onMount } from 'svelte'
  import Download from '@lucide/svelte/icons/download'
  import Share2 from '@lucide/svelte/icons/share-2'
  import Trash2 from '@lucide/svelte/icons/trash-2'
  import { dateLabel, localDate, type Point } from '../model'
  import { clockLabel, feetLabel, milesLabel, paceLabel, timeLabel } from './format'
  import { saveGpx, toGpx } from './gpx'
  import { deleteHike, hikePhotos, saveHike } from './hike-store'
  import { metersPerDegree } from './route'
  import { elapsedMs, movingMs, type Hike } from './tracker'

  // A finished hike: its stats, track, photos and notes.
  export let hike: Hike
  export let onDeleted: () => void
  export let onChanged: () => void = () => {}

  let photos: { id: string; url: string }[] = []
  let message = '', confirming = false, gone = false
  onMount(async () => {
    const found = await hikePhotos(hike.id).catch(() => [])
    if (!gone) photos = found.map(({ id, type, image }) => ({ id, url: URL.createObjectURL(new Blob([image], { type })) }))
  })
  onDestroy(() => {
    gone = true
    photos.forEach(({ url }) => URL.revokeObjectURL(url))
  })

  $: moving = movingMs(hike, Date.now()) / 1000
  $: recorded = hike.track.flat()
  $: highest = recorded.reduce<number | undefined>((best, [, , , z]) =>
    z !== null && (best === undefined || z > best) ? z : best, undefined)
  $: marks = hike.waypoints.filter((waypoint) => waypoint.kind !== 'photo')

  const width = 320, height = 200
  $: sketch = drawTrack(hike)
  function drawTrack({ track, lines }: Hike) {
    const walked = track.map((segment) => segment.map(([x, y]): Point => [x, y]))
    const first = lines[0]?.[0] ?? walked[0]?.[0]
    if (!first) return undefined
    const [mx, my] = metersPerDegree(first[1])
    let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity
    for (const part of [...walked, ...lines]) for (const [x, y] of part) {
      west = Math.min(west, x * mx)
      east = Math.max(east, x * mx)
      south = Math.min(south, y * my)
      north = Math.max(north, y * my)
    }
    const scale = Math.min((width - 24) / Math.max(east - west, 1), (height - 24) / Math.max(north - south, 1))
    const draw = (part: Point[]) => part.map(([x, y]) =>
      `${(width / 2 + (x * mx - (west + east) / 2) * scale).toFixed(1)},${(height / 2 - (y * my - (south + north) / 2) * scale).toFixed(1)}`).join(' ')
    return { lines: lines.map(draw), walked: walked.map(draw) }
  }

  async function save() {
    hike.name = hike.name.trim() || hike.trailName
    try {
      await saveHike(hike)
      message = 'Saved.'
      onChanged()
    } catch {
      message = 'Couldn’t save this change. Check your device storage.'
    }
  }
  async function remove() {
    if (!confirming) {
      confirming = true
      return
    }
    try {
      await deleteHike(hike.id)
      onDeleted()
    } catch {
      message = 'Couldn’t delete this hike.'
    }
  }
  const gpxFile = () => new File([toGpx(hike)], 'hike.gpx', { type: 'application/gpx+xml' })
  const canShare = typeof navigator.canShare === 'function' && navigator.canShare({ files: [gpxFile()] })
  const share = () => navigator.share({ title: hike.name, files: [gpxFile()] }).catch(() => {})
</script>

<h1 tabindex="-1">{hike.name}</h1>
<p class="when">
  {dateLabel(localDate(hike.startedAt))} · {timeLabel(hike.startedAt)}–{timeLabel(hike.endedAt ?? hike.startedAt)}
</p>
{#if sketch}
  <svg class="track" viewBox="0 0 {width} {height}" role="img" aria-label={'Your track on ' + hike.trailName}>
    {#each sketch.lines as points}<polyline class="planned" {points} />{/each}
    {#each sketch.walked as points}<polyline {points} />{/each}
  </svg>
{/if}
<dl class="hike-stats">
  <div><dt>Distance</dt><dd>{milesLabel(hike.distance)} <small>mi</small></dd></div>
  <div><dt>Moving time</dt><dd>{clockLabel(moving)}</dd></div>
  <div><dt>Total time</dt><dd>{clockLabel(elapsedMs(hike, Date.now()) / 1000)}</dd></div>
  <div><dt>Climbed</dt><dd>{hike.elevationSource ? feetLabel(hike.climb.gain) : '–'} <small>ft</small></dd></div>
  <div><dt>Average pace</dt><dd>{paceLabel(hike.distance, moving)} <small>/mi</small></dd></div>
  <div><dt>High point</dt><dd>{highest === undefined ? '–' : feetLabel(highest)} <small>ft</small></dd></div>
</dl>
{#if hike.filled}
  <p class="note">
    {milesLabel(hike.filled)} mi was filled in along the trail, because the phone sent no positions while it was locked.
  </p>
{/if}
{#if photos.length}
  <div class="photos">
    {#each photos as photo (photo.id)}<img src={photo.url} alt="From this hike" loading="lazy" />{/each}
  </div>
{/if}
{#if marks.length}
  <h2>Marked on the way</h2>
  <ul>
    {#each marks as waypoint (waypoint.id)}<li>{waypoint.label} <small>{timeLabel(waypoint.time)}</small></li>{/each}
  </ul>
{/if}
<label>Name<input bind:value={hike.name} maxlength="120" onchange={save} /></label>
<label>Notes<textarea bind:value={hike.notes} maxlength="4000" rows="3" onchange={save}></textarea></label>
<div class="actions">
  <button onclick={() => saveGpx(hike)}><Download size={16} /> GPX</button>
  {#if canShare}<button onclick={share}><Share2 size={16} /> Share</button>{/if}
  <button onclick={remove}><Trash2 size={16} /> {confirming ? 'Delete for good' : 'Delete'}</button>
</div>
<p role="status">{message}</p>

<style>
  .when { margin: 4px 0 12px; color: var(--muted); }
  .track { width: 100%; border: 1px solid var(--edge); border-radius: 11px; background: var(--card); }
  polyline { fill: none; stroke: var(--shared-trail); stroke-width: 3.5; stroke-linejoin: round; stroke-linecap: round; }
  .planned { stroke: var(--rust); stroke-width: 7; opacity: 0.3; }
  .note { color: var(--muted); font-size: 13px; }
  .photos { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin: 12px 0; }
  .photos img { width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: 8px; }
  ul { margin: 0; padding: 0; list-style: none; }
  li { padding: 6px 0; border-bottom: 1px solid var(--edge); }
  li small { display: inline; }
  label { display: grid; gap: 4px; margin-top: 12px; font-weight: 800; }
  input, textarea {
    width: 100%;
    padding: 10px 12px;
    border: 1px solid var(--edge);
    border-radius: 10px;
    background: var(--card);
    color: inherit;
    font: inherit;
    font-weight: 600;
    resize: vertical;
  }
</style>
