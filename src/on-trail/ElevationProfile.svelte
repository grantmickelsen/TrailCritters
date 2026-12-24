<script lang="ts">
  import { feetLabel, milesLabel } from './format'
  import type { Profile } from './route'

  // The climb ahead: the route's elevation with the hiker's place on it.
  // Hovering or dragging reads off any point.
  export let profile: Profile
  export let s: number | undefined = undefined

  const width = 340, height = 84
  $: known = profile.z.filter((z): z is number => z !== undefined)
  $: low = Math.min(...known)
  $: high = Math.max(...known)
  $: length = profile.s[profile.s.length - 1]
  // A flat trail should look flat, not stretched to fill the chart.
  $: span = Math.max(high - low, 30)
  const x = (at: number, total: number) => (at / total) * width
  $: y = (z: number) => height - 6 - ((z - low) / span) * (height - 16)
  $: points = profile.s.flatMap((at, i) => (profile.z[i] === undefined ? [] : [{ at, z: profile.z[i]! }]))
  $: trace = points.map((p) => `${x(p.at, length).toFixed(1)},${y(p.z).toFixed(1)}`).join(' ')
  $: done = s === undefined ? 0 : x(s, length)
  const nearest = (at: number, list: typeof points) =>
    list.reduce((best, point) => (Math.abs(point.at - at) < Math.abs(best.at - at) ? point : best))
  let probe: number | undefined
  $: here = s === undefined || !points.length ? undefined : nearest(s, points)
  $: read = probe === undefined || !points.length ? undefined : nearest(probe * length, points)
  $: grade = read && gradeAt(read.at)
  function gradeAt(at: number) {
    const i = points.findIndex((point) => point.at === at), a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)]
    return b.at > a.at ? Math.round(((b.z - a.z) / (b.at - a.at)) * 100) : 0
  }
  const drag = (event: PointerEvent) => {
    const box = (event.currentTarget as Element).getBoundingClientRect()
    probe = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width))
  }
</script>

{#if known.length > 1}
  <figure>
    <svg viewBox="0 0 {width} {height}" preserveAspectRatio="none" role="img"
      aria-label="Elevation from {feetLabel(low)} to {feetLabel(high)} feet over {milesLabel(length)} miles"
      onpointerdown={drag} onpointermove={drag} onpointerleave={() => (probe = undefined)}>
      <defs><clipPath id="walked"><rect width={done} {height} /></clipPath></defs>
      <polygon class="ground" points="{x(points[0].at, length)},{height} {trace} {x(points[points.length - 1].at, length)},{height}" />
      <polygon class="walked" clip-path="url(#walked)"
        points="{x(points[0].at, length)},{height} {trace} {x(points[points.length - 1].at, length)},{height}" />
      <polyline points={trace} />
      {#if read}<line x1={x(read.at, length)} x2={x(read.at, length)} y1="0" y2={height} />{/if}
    </svg>
    {#if here}<i class="here" style:left={(done / width) * 100 + '%'} style:top={(y(here.z) / height) * 84 + 'px'}></i>{/if}
    <figcaption>
      {#if read}Mile {milesLabel(read.at)} · {feetLabel(read.z)} ft · {grade}% grade
      {:else}{feetLabel(low)}–{feetLabel(high)} ft{#if profile.gain !== undefined}{' · '}{feetLabel(profile.gain)} ft of climbing{/if}{/if}
    </figcaption>
  </figure>
{/if}

<style>
  figure { position: relative; margin: 8px 0; }
  svg { display: block; width: 100%; height: 84px; touch-action: pan-y; }
  polyline { fill: none; stroke: var(--rust); stroke-width: 2; vector-effect: non-scaling-stroke; }
  line { stroke: var(--ink); vector-effect: non-scaling-stroke; }
  .ground { fill: var(--soft); }
  .walked { fill: color-mix(in srgb, var(--shared-trail) 45%, transparent); }
  .here { position: absolute; width: 14px; height: 14px; translate: -50% -50%; border: 3px solid #fff; border-radius: 50%; background: #1f6fd1; box-shadow: 0 1px 4px #0006; }
  figcaption { margin-top: 4px; color: var(--muted); font-size: 13px; }
</style>
