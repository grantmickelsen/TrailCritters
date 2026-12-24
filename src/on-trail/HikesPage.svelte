<script lang="ts">
  import { onMount, tick } from 'svelte'
  import ArrowLeft from '@lucide/svelte/icons/arrow-left'
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import { dateLabel, localDate } from '../model'
  import { declineSaving } from './drive'
  import { durationLabel, feetLabel, milesLabel } from './format'
  import { allHikes, allPacks, type Pack } from './hike-store'
  import HikeSummary from './HikeSummary.svelte'
  import { deletePack } from './offline-map'
  import { movingMs, type Hike } from './tracker'

  // Hikes recorded on this device, and trails saved for offline.
  export let openTrail: (id: string) => void
  export let onSaved: () => void

  let hikes: Hike[] = [], packs: Pack[] = [], chosen: Hike | undefined
  let status: 'loading' | 'ready' | 'failed' = 'loading'
  let block: HTMLElement
  async function load() {
    try {
      const [found, downloads] = await Promise.all([allHikes(), allPacks()])
      hikes = found.filter((hike) => hike.status === 'done')
      packs = downloads
      status = 'ready'
    } catch {
      status = 'failed'
    }
  }
  onMount(load)
  $: walked = hikes.reduce((sum, hike) => sum + hike.distance, 0)
  $: climbed = hikes.reduce((sum, hike) => sum + hike.climb.gain, 0)
  async function show(hike: Hike | undefined) {
    chosen = hike
    await tick()
    block?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true })
  }
  async function forget(pack: Pack) {
    declineSaving(pack.id)
    await deletePack(pack).catch(() => {})
    await load()
    onSaved()
  }
</script>

<div class="block" bind:this={block}>
  {#if chosen}
    <button class="text-action" onclick={() => show(undefined)}><ArrowLeft size={16} /> All hikes</button>
    {#key chosen.id}
      <HikeSummary hike={chosen} onChanged={load} onDeleted={async () => { await load(); await show(undefined) }} />
    {/key}
  {:else}
    <h1 tabindex="-1">My hikes</h1>
    {#if status === 'failed'}<p>Couldn’t read the hikes saved on this device.</p>
    {:else if status === 'ready'}
      {#if hikes.length}
        <p>{hikes.length} {hikes.length === 1 ? 'hike' : 'hikes'} · {milesLabel(walked)} mi · {feetLabel(climbed)} ft climbed</p>
      {:else}<p>Open a trail and tap Start hike to record your first one. Hikes stay on this device.</p>{/if}
      {#each hikes as hike (hike.id)}
        <button class="row" onclick={() => show(hike)}>
          <span class="grow"><strong>{hike.name}</strong>
            <small>
              {dateLabel(localDate(hike.startedAt))} · {milesLabel(hike.distance)} mi · {durationLabel(movingMs(hike, Date.now()) / 1000)}
            </small></span>
          <ChevronRight size={17} />
        </button>
      {/each}
      {#if packs.length}
        <h2>Saved for offline</h2>
        {#each packs as pack (pack.id)}
          <div class="row">
            <button class="grow open" onclick={() => openTrail(pack.id)}>
              <span><strong>{pack.guide.trail.name}</strong>
                <small>{(pack.bytes / 1048576).toFixed(1)} MB{pack.zoom ? '' : ' · No map'}</small></span>
            </button>
            <button class="text-action" aria-label={'Remove offline copy of ' + pack.guide.trail.name}
              onclick={() => forget(pack)}>Remove</button>
          </div>
        {/each}
      {/if}
    {/if}
  {/if}
</div>

<style>
  .open { justify-content: start; }
</style>
