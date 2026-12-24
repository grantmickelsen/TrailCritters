<script lang="ts">
  import { onMount } from 'svelte'
  import CarFront from '@lucide/svelte/icons/car-front'
  import Footprints from '@lucide/svelte/icons/footprints'
  import X from '@lucide/svelte/icons/x'
  import { sectionAreas } from '../data'
  import type { Guide, HikeOption, Meta, Reading, Species, Trail } from '../model'
  import { readTerrain } from '../terrain-data'
  import { arrival, directionsUrl, drive, type Drive } from './drive'
  import { milesLabel, nearLabel } from './format'
  import { getPack } from './hike-store'
  import { ensurePack, saving } from './offline-map'
  import OnTrail from './OnTrail.svelte'
  import { makePlan, type Plan } from './plan'
  import {
    closeLeftover, leftoverHike, located, prepareSound, record, session, startCompass, watchPosition,
  } from './recorder'
  import type { Hike } from './tracker'

  // On Trail mode's place in the app: the full-screen walk while it is open,
  // a bar to get back to it while it isn't, a hike the last visit left unfinished,
  // and a hike waiting for someone driving to it.
  export let open: boolean
  /** A hike is being recorded. */
  export let active = false
  /** The bar is showing over the field guide. */
  export let docked = false
  export let meta: Meta | undefined
  export let book: Guide | undefined
  export let hikeOption: HikeOption | undefined
  export let dark: boolean
  export let offline: boolean
  export let externalContent: boolean
  export let thumbnailMode: boolean
  export let reading: Reading | undefined
  export let enter: () => void
  export let leave: () => void
  export let spot: (trail: Trail, species: Species) => Promise<boolean>
  export let onSaved: () => void
  export let findGuide: (id: string) => Promise<Guide>

  let plan: Plan | undefined, chosen: Plan | undefined, leftover: Hike | undefined, busy = false, message = ''
  $: if (!open) plan = undefined
  else if (!$session && !plan) plan = chosen ?? (book && makePlan(book, hikeOption))
  $: active = !!$session
  $: if ($session) leftover = undefined
  $: docked = !open && (!!$session || !!leftover || !!$drive)
  onMount(async () => {
    const found = await leftoverHike().catch(() => undefined)
    if (!$session) leftover = found
  })

  // --- A hike waiting for a drive ---
  let visible = !document.hidden, where: ReturnType<typeof arrival> | undefined, stopLooking: (() => void) | undefined
  $: job = $drive && $saving[$drive.trailId]
  $: if ($drive && meta && !offline && visible) void keep($drive, meta)
  $: look($drive, visible && !open && !$session && !leftover)
  /** Finishes saving the trail, since opening a maps app can cut a download short. */
  async function keep(trip: Drive, from: Meta) {
    if (trip.saved === 'all' || trip.saved === 'declined' || $saving[trip.trailId]) return
    try {
      const guide = await guideFor(trip.trailId), made = makePlan(guide, optionOf(guide, trip))
      if (!made) return
      const pack = await ensurePack({ meta: from, guide, terrainIds: made.terrainIds, basemap: externalContent })
      const saved = pack.zoom || !externalContent ? 'all' : 'guide'
      if ($drive?.trailId !== trip.trailId || $drive.saved === saved || $drive.saved === 'declined') return
      $drive = { ...$drive, saved }
      onSaved()
    } catch {
      // The next look at this page, or the next connection, tries again.
    }
  }
  /** Checks for arrival while the bar shows, without ever being what asks for permission. */
  async function look(trip: Drive | undefined, wanted: boolean) {
    stopLooking?.()
    stopLooking = undefined
    if (!trip) where = undefined
    if (!trip || !wanted) return
    const permission = located ? undefined
      : await navigator.permissions?.query({ name: 'geolocation' }).catch(() => undefined)
    if ((!located && permission?.state !== 'granted') || stopLooking || $drive !== trip || open || $session || !visible) return
    stopLooking = watchPosition((fix) => {
      where = arrival(trip, fix)
      // Keep the GPS on only for the last few miles.
      if (where.here || where.away > 8000) {
        stopLooking?.()
        stopLooking = undefined
      }
    }, () => {})
  }
  const optionOf = (guide: Guide, trip: Drive) => guide.trail.hike?.options.find((option) => option.id === trip.optionId)
  const guideFor = async (id: string) =>
    book?.trail.id === id ? book : (await getPack(id).catch(() => undefined))?.guide ?? await findGuide(id)
  async function setOut(trip: Drive) {
    busy = true
    message = ''
    try {
      const guide = await guideFor(trip.trailId)
      chosen = makePlan(guide, optionOf(guide, trip))
      if (chosen) enter()
    } catch {
      message = 'Couldn’t load this trail. Connect and try again.'
    } finally {
      busy = false
    }
  }
  function placeLabel(trip: Drive, at: typeof where, saving: number | undefined) {
    const place = at?.here ? 'You’re here' : at ? nearLabel(at.away) + ' away' : 'Ready to start'
    return saving !== undefined ? `${place} · Saving ${Math.round(saving * 100)}%`
      : trip.saved === 'all' ? place + ' · Saved offline' : place
  }

  async function carryOn(hike: Hike) {
    busy = true
    message = ''
    prepareSound()
    void startCompass()
    try {
      const pack = await getPack(hike.trailId).catch(() => undefined)
      const guide = pack?.guide ?? await findGuide(hike.trailId)
      const grid = pack?.terrain[hike.terrainId] ??
        await readTerrain({ id: hike.terrainId, version: guide.trail.version }, new AbortController().signal).catch(() => undefined)
      const areas = pack?.areas ?? (meta ? await sectionAreas(meta, guide).catch(() => []) : [])
      if (await record(hike, { guide, grid, areas, network: pack?.network })) enter()
      else message = 'This hike is being recorded in another tab.'
    } catch {
      message = 'Couldn’t load this trail. Connect and try again, or finish the hike.'
    } finally {
      busy = false
    }
  }
  // The plan came from the bar, so it goes when its screen closes.
  let wasOpen = false
  $: {
    if (wasOpen && !open) chosen = undefined
    wasOpen = open
  }
  async function close(hike: Hike) {
    busy = true
    try {
      await closeLeftover(hike)
      leftover = undefined
      onSaved()
    } catch {
      message = 'Couldn’t save this hike. Check your device storage.'
    } finally {
      busy = false
    }
  }
</script>

<svelte:document onvisibilitychange={() => (visible = !document.hidden)} />

{#if open}
  <OnTrail {plan} {meta} {dark} {offline} {externalContent} {thumbnailMode} {reading} {leave} {spot} {onSaved} />
{:else if $session}
  <button class="dock" class:alert={$session.live.offRoute && !$session.live.muted} onclick={enter}>
    <Footprints size={20} />
    <span>
      <strong>{$session.live.offRoute && !$session.live.muted ? 'You’re off the trail' : $session.hike.trailName}</strong>
      <small>{$session.hike.status === 'paused' ? 'Paused' : 'Recording'} · {milesLabel($session.hike.distance)} mi</small>
    </span>
    Return to hike
  </button>
{:else if leftover}
  {@const hike = leftover}
  <section class="dock" aria-label="Unfinished hike">
    <Footprints size={20} />
    <span>
      <strong>Unfinished hike</strong>
      <small>{hike.trailName} · {milesLabel(hike.distance)} mi</small>
      {#if message}<small role="alert">{message}</small>{/if}
    </span>
    <button disabled={busy} onclick={() => carryOn(hike)}>Resume</button>
    <button disabled={busy} onclick={() => close(hike)}>Finish</button>
  </section>
{:else if $drive}
  {@const trip = $drive}
  <section class="dock" aria-label="Next hike">
    <CarFront size={20} />
    <button class="open" disabled={busy} onclick={() => setOut(trip)}>
      <strong>{trip.name}</strong>
      <small role="status">{message || placeLabel(trip, where, job?.progress)}</small>
    </button>
    {#if where && !where.here}
      <a href={directionsUrl(trip.app, trip.to)} target="_blank" rel="noreferrer">Directions</a>
    {:else}
      <button disabled={busy} onclick={() => setOut(trip)}>Start hike</button>
    {/if}
    <button class="dismiss" aria-label={'Remove ' + trip.name + ' as your next hike'} onclick={() => { message = ''; $drive = undefined }}><X size={18} /></button>
  </section>
{/if}

<style>
  .dock {
    position: absolute;
    z-index: 7;
    left: 12px;
    right: 12px;
    bottom: calc(12px + env(safe-area-inset-bottom));
    display: flex;
    align-items: center;
    justify-content: start;
    gap: 11px;
    min-height: 58px;
    padding: 8px 14px;
    border-radius: 14px;
    background: #284f40;
    color: #fff9e7;
    box-shadow: 0 3px 14px #0005;
    text-align: left;
    font-weight: 800;
  }
  .dock:not(:disabled):hover { color: #fff9e7; }
  .alert { background: #97241a; }
  span { flex: 1; min-width: 0; line-height: 1.25; }
  strong, small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  small { color: inherit; }
  small[role='alert'] { white-space: normal; }
  section button, section a { padding: 0 12px; border: 1px solid #fff9; border-radius: 10px; }
  section a { display: grid; align-items: center; min-height: 44px; color: inherit; text-decoration: none; }
  section .open small { white-space: normal; }
  section .open:not(:disabled):hover { background: none; }
  section .dismiss { padding: 0 4px; border: 0; }
  section .open { display: block; flex: 1; min-width: 0; padding: 0; border: 0; text-align: left; line-height: 1.25; }
  section button:not(:disabled):hover { color: inherit; background: #fff2; }
  @media (min-width: 768px) {
    .dock { right: auto; width: 356px; }
  }
</style>
