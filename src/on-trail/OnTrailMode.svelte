<script lang="ts">
  import { onMount } from 'svelte'
  import Footprints from '@lucide/svelte/icons/footprints'
  import { sectionAreas } from '../data'
  import type { Guide, HikeOption, Meta, Reading, Species, Trail } from '../model'
  import { readTerrain } from '../terrain-data'
  import { milesLabel } from './format'
  import { getPack } from './hike-store'
  import OnTrail from './OnTrail.svelte'
  import { makePlan, type Plan } from './plan'
  import { closeLeftover, leftoverHike, prepareSound, record, session, startCompass } from './recorder'
  import type { Hike } from './tracker'

  // On Trail mode's place in the app: the full-screen walk while it is open,
  // a bar to get back to it while it isn't, and a hike the last visit left unfinished.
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

  let plan: Plan | undefined, leftover: Hike | undefined, busy = false, message = ''
  $: if (!open) plan = undefined
  else if (!$session && !plan && book) plan = makePlan(book, hikeOption)
  $: active = !!$session
  $: if ($session) leftover = undefined
  $: docked = !open && (!!$session || !!leftover)
  onMount(async () => {
    const found = await leftoverHike().catch(() => undefined)
    if (!$session) leftover = found
  })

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
  section button { padding: 0 12px; border: 1px solid #fff9; border-radius: 10px; }
  section button:not(:disabled):hover { color: inherit; background: #fff2; }
  @media (min-width: 768px) {
    .dock { right: auto; width: 356px; }
  }
</style>
