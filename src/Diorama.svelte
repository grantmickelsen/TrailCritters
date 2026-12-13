<script lang="ts">
  import { onMount } from 'svelte'
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw'
  import RotateCw from '@lucide/svelte/icons/rotate-cw'
  import Mountain from '@lucide/svelte/icons/mountain'
  import {
    landfire,
    packedFlora,
    satellite,
    satelliteDate,
    type Flora,
    type Satellite,
  } from './observations'
  import type { Reading, Trail } from './model'
  import { flatGrid, readTerrain, sunlight, terrain, type Grid, type Surface } from './terrain'
  import { draw } from './project'

  export let trail: Trail
  export let dark: boolean
  export let sheet: number
  export let now: number
  export let reading: Reading | undefined
  export let offline: boolean
  export let externalContent: boolean
  export let covered: boolean
  let flora: Flora | undefined
  let imagery: Satellite | undefined
  let request: AbortController | undefined
  $: date = satelliteDate(now)
  $: if (grid) observe(grid, date, offline, externalContent)
  function observe(data: Grid, day: string, disconnected: boolean, allowSatellite: boolean) {
    if (allowSatellite && disconnected && request && imagery?.date === day) return
    request?.abort()
    request = new AbortController()
    const { signal } = request
    if (!allowSatellite || imagery?.date !== day) imagery = undefined
    flora ??= packedFlora(data.flora)
    if (!flora)
      landfire(data.bounds, signal)
        .then((result) => {
          if (!signal.aborted) flora = result
        })
        .catch(() => {})
    if (allowSatellite)
      satellite(data, day, signal)
        .then((result) => {
          if (!signal.aborted) imagery = result
        })
        .catch(() => {})
  }
  $: sources = [
    flora ? 'LANDFIRE 2025' : 'WorldCover 2021',
    imagery?.green ? '8-day greenness' : '',
    imagery?.snow ? 'snow index' : '',
    imagery?.green || imagery?.snow ? 'VIIRS · ' + imagery.date : 'Seasonal colors',
    reading
      ? 'Weather model · ' +
        new Date(reading.observed ?? reading.at).toLocaleTimeString([], {
          hour: 'numeric',
          minute: '2-digit',
          timeZone: 'America/Los_Angeles',
          timeZoneName: 'short',
        }) +
        (reading.gust != null ? ' · Gusts ' + Math.round(reading.gust) + ' km/h' : '')
      : 'No weather adjustment',
  ]
    .filter(Boolean)
    .join(' · ')
  let canvas: HTMLCanvasElement
  let grid: Grid | undefined
  let unavailable = false
  let origin: { x: number; y: number } | undefined
  const initial = -Math.PI / 5
  let angle = initial
  let drag: { id: number; x: number; angle: number } | undefined
  let frame: number
  let paused = false
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  $: sun = sunlight(now, trail.anchor)
  $: sunLabel =
    sun.up > 0
      ? `Sun bearing ${Math.round((sun.bearing * 180) / Math.PI) % 360}°, elevation ${Math.round((sun.altitude * 180) / Math.PI)}°`
      : 'Sun below the horizon'
  $: surface = terrain(grid ?? flatGrid(trail.bounds), trail.lines, dark, sun, {
    now,
    reading,
    flora,
    satellite: imagery,
  })
  $: if (canvas) schedule(surface, angle, !!drag, paused, covered)
  function schedule(model: Surface, rotation: number, dragging: boolean, frozen: boolean, obscured: boolean) {
    cancelAnimationFrame(frame)
    if (document.hidden || obscured) return
    frame = requestAnimationFrame((time) => {
      const scene = draw(canvas, model, rotation, dragging)
      origin = scene?.origin
      const animate = scene?.animate
      if (!animate) return
      let last = -Infinity
      const tick = (t: number) => {
        if (t - last >= 1000 / 24) {
          animate(frozen || motion.matches ? 0 : t / 1000)
          last = t
        }
        if (!frozen && !motion.matches) frame = requestAnimationFrame(tick)
      }
      tick(time)
    })
  }
  export function landing() {
    const rect = canvas?.getBoundingClientRect()
    if (origin && rect) return { x: rect.left + origin.x, y: rect.top + origin.y }
  }
  function turn(by: number) {
    angle += (by * Math.PI) / 6
  }
  onMount(() => {
    const abort = new AbortController()
    readTerrain(trail, abort.signal)
      .then((data) => (grid = data))
      .catch(() => (unavailable = true))
    const refresh = () => schedule(surface, angle, !!drag, paused, covered)
    const observer = new ResizeObserver(refresh)
    motion.addEventListener('change', refresh, { signal: abort.signal })
    document.addEventListener('visibilitychange', refresh, { signal: abort.signal })
    observer.observe(canvas)
    return () => {
      request?.abort()
      abort.abort()
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  })
</script>

<section class="diorama" style:bottom={sheet + 'px'} aria-label="3D trail terrain">
  <div class="title">
    <div><Mountain size={17} /> Trail relief</div>
    <h2>{trail.name}</h2>
  </div>
  <canvas
    class="outline"
    bind:this={canvas}
    title={sunLabel}
    aria-label={trail.name +
      ' in 3D. ' +
      sunLabel +
      '. Drag or use the rotation buttons to turn the terrain.'}
    onpointerdown={(event) => {
      if (event.button !== 0 || drag) return
      canvas.setPointerCapture(event.pointerId)
      drag = { id: event.pointerId, x: event.clientX, angle }
    }}
    onpointermove={(event) => {
      if (drag?.id === event.pointerId)
        angle = drag.angle + ((event.clientX - drag.x) * Math.PI * 2) / canvas.clientWidth
    }}
    onlostpointercapture={() => (drag = undefined)}
  ></canvas>
  <div class="controls">
    <button aria-label="Rotate terrain left" onclick={() => turn(-1)}><RotateCcw size={18} /></button>
    <button
      aria-label="Reset terrain rotation"
      title="Reset terrain rotation"
      onclick={() => (angle = initial)}
    >
      <svg
        viewBox="0 0 40 40"
        width="38"
        height="38"
        aria-hidden="true"
        style:transform={'rotate(' + angle + 'rad)'}
      >
        <text x="20" y="11" text-anchor="middle" fill="currentColor" font-size="11">N</text>
        <path d="M20 13L28 34L20 29L12 34Z" fill="var(--rust)" />
        <path d="M20 13L20 29L12 34Z" fill="currentColor" />
        {#if sun.up > 0}
          <circle
            cx={20 + 17 * Math.sin(sun.bearing)}
            cy={20 - 17 * Math.cos(sun.bearing)}
            r="2.6"
            fill="#ffca46"
            stroke="#aa571c"
          />
        {/if}
      </svg>
    </button>
    <button aria-label="Rotate terrain right" onclick={() => turn(1)}><RotateCw size={18} /></button>
  </div>
  <div class="legend">
    {#if grid}
      <span class="route"></span> Trail <span class="contour"></span>
      {surface.range ? surface.step.toLocaleString() + ' ft contours' : 'Level terrain'}
      {grid.partial ? ' · Interpolated' : ''}
    {:else if unavailable}Elevation unavailable{:else}Loading terrain…{/if}
  </div>
  <small>© OpenStreetMap · USGS 3DEP · ESA WorldCover 2021</small>
  {#if grid}
    <details>
      <summary>Scene data</summary>
      <div>
        {sources}
        <label class="preference"><input type="checkbox" bind:checked={paused} /> Pause terrain animation</label>
      </div>
    </details>
  {/if}
</section>

<style>
  .diorama {
    position: absolute;
    inset: 0;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto auto auto;
    justify-items: center;
    background: radial-gradient(ellipse at 50% 39%, var(--card), var(--paper) 68%, var(--soft));
    overflow: hidden;
    padding: 38px 0 10px;
  }
  details {
    position: absolute;
    left: 12px;
    bottom: 10px;
    max-width: min(300px, 72%);
    font-size: 12px;
    border-radius: 12px;
    background: var(--card);
    border: 1px solid var(--edge);
    line-height: 1.5;
  }
  summary {
    padding: 5px 10px;
    font-weight: 800;
    cursor: pointer;
  }
  details div {
    position: absolute;
    bottom: calc(100% + 6px);
    left: 0;
    width: min(268px, 78vw);
    background: var(--card);
    border: 1px solid var(--edge);
    border-radius: 12px;
    padding: 10px 12px;
    box-shadow: 0 3px 14px #35201219;
  }
  details[open] {
    z-index: 1;
  }
  @media (max-width: 640px) {
    details {
      bottom: 47px;
      left: auto;
      right: 8px;
      font-size: 11px;
    }
    summary {
      padding: 5px 7px;
    }
    details div {
      left: auto;
      right: 0;
    }
  }
  .title {
    text-align: center;
    width: calc(100% - 240px);
    align-self: center;
  }
  .title div {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    text-transform: uppercase;
    font-size: 12px;
    letter-spacing: 0.18em;
    font-weight: 900;
    color: var(--rust);
  }
  .title h2 {
    font-size: clamp(23px, 2.6vw, 40px);
    margin: 7px 0 0;
    overflow-wrap: anywhere;
    display: -webkit-box;
    line-clamp: 2;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .diorama canvas {
    position: static;
    width: 100%;
    height: 100%;
    min-height: 0;
    min-width: 0;
    cursor: grab;
    touch-action: none;
    animation: lift 0.46s cubic-bezier(0.2, 0.75, 0.34, 1) both;
  }
  .diorama canvas:active {
    cursor: grabbing;
  }
  @keyframes lift {
    from {
      opacity: 0;
      transform: translateY(18px) scale(0.93);
    }
  }
  .controls {
    display: flex;
    align-items: center;
    border: 1px solid var(--edge);
    border-radius: 28px;
    background: var(--card);
    box-shadow: 0 2px 3px #332d1e15;
  }
  .controls button {
    width: 50px;
  }
  .legend {
    display: flex;
    align-items: center;
    gap: 9px;
    margin: 15px 0 8px;
    font-size: 14px;
    font-weight: 800;
  }
  .route,
  .contour {
    width: 26px;
    border-radius: 4px;
  }
  .route {
    border-top: 4px solid #d95629;
    box-shadow: 0 0 0 1px #ffedb9;
  }
  .contour {
    margin-left: 14px;
    border-top: 1.5px solid currentColor;
  }
  small {
    font-size: 11px;
  }
  @media (max-width: 960px), (max-height: 580px) {
    .title {
      display: none;
    }
    .diorama {
      grid-template-rows: minmax(0, 1fr) auto auto auto;
      padding-top: 52px;
    }
  }
  @media (max-width: 767px) {
    .diorama {
      top: 66px;
      padding: 23px 0 4px;
    }
    .controls button {
      width: 46px;
    }
    .legend {
      font-size: 12px;
      margin: 6px 0 3px;
    }
    small {
      font-size: 10px;
    }
  }
  @media (max-width: 767px) and (max-height: 670px) {
    .diorama {
      padding-top: 8px;
    }
    .controls {
      position: absolute;
      left: 12px;
      bottom: 42px;
      flex-direction: column;
    }
    .diorama canvas {
      width: calc(100% - 94px);
    }
    .diorama {
      grid-template-rows: minmax(0, 1fr) auto auto;
    }
  }
</style>
