<script lang="ts">
  import { onMount, tick } from 'svelte'
  import Check from '@lucide/svelte/icons/check'
  import CircleParking from '@lucide/svelte/icons/circle-parking'
  import ExternalLink from '@lucide/svelte/icons/external-link'
  import MapPin from '@lucide/svelte/icons/map-pin'
  import { facilityLabel, trailFacilities, type Facility } from '../context'
  import type { Guide, HikeOption, Meta } from '../model'
  import { destination, directionsUrl, drive, makeDrive, mapsApps, mapsNames } from './drive'
  import { nearLabel } from './format'
  import { ensurePack, saving } from './offline-map'
  import { makePlan } from './plan'

  // Directions to the trailhead in the hiker's own maps app. Opening this also
  // saves the trail, while there is still a signal and before the maps app
  // takes over the screen.
  export let meta: Meta
  export let book: Guide
  export let hikeOption: HikeOption | undefined
  export let externalContent: boolean
  export let offline: boolean
  export let onSaved: () => void

  let section: HTMLElement | undefined
  // It opens low on a phone's screen, under the thumb that asked for it.
  $: if (section) void tick().then(reveal)
  function reveal() {
    // scrollIntoView would also shift the fixed parts of the panel around it.
    const page = section?.closest('main')
    if (!section || !page) return
    const barHeight = 86, hidden = section.getBoundingClientRect().bottom + barHeight - page.getBoundingClientRect().bottom
    if (hidden > 0) page.scrollBy({ top: hidden })
  }
  let facilities: Facility[] | undefined = book.facilities
  let status: 'saving' | 'saved' | 'no-map' | 'failed' = 'saving'
  $: plan = makePlan(book, hikeOption)
  $: to = plan && facilities && destination(plan, facilities)
  $: job = $saving[book.trail.id]
  onMount(async () => {
    if (!facilities) void trailFacilities(meta, book.trail.id).catch(() => []).then((found) => (facilities = found))
    if (!plan) return
    try {
      const pack = await ensurePack({ meta, guide: book, terrainIds: plan.terrainIds, basemap: externalContent }, offline)
      status = pack.zoom || !externalContent ? 'saved' : 'no-map'
      onSaved()
    } catch {
      status = 'failed'
    }
  })
</script>

{#if plan && to}
  <section class="drive" aria-label="Drive there" bind:this={section}>
    {#if to.lot}
      <p><CircleParking size={18} /><span><strong>{facilityLabel(to.lot)}</strong>
        <small>{to.walk < 60 ? (to.reaches === 'start' ? 'Right at the start of the walk' : 'Right by the trail')
          : `${nearLabel(to.walk)} from ${to.reaches === 'start' ? 'the start of the walk' : 'the trail'}`}</small></span></p>
    {:else}
      <p><MapPin size={18} /><span><strong>No parking is mapped here</strong>
        <small>Directions go to the start of the walk. Check where you can park before you leave.</small></span></p>
    {/if}
    <div class="apps">
      {#each mapsApps() as app}
        <a href={directionsUrl(app, to.point)} target="_blank" rel="noreferrer"
          onclick={() => plan && to && drive.set(makeDrive(plan, to.point, app, hikeOption?.id))}>
          {mapsNames[app]}<ExternalLink size={14} />
        </a>
      {/each}
    </div>
    <small role="status">
      {#if status === 'saved'}<Check size={14} /> Saved for offline. Come back here when you arrive.
      {:else if status === 'no-map'}Saved for offline without the map. Come back here when you arrive.
      {:else if status === 'failed'}Not saved for offline. Open this trail again before you lose signal.
      {:else}Saving this trail for offline…{job ? ' ' + Math.round(job.progress * 100) + '%' : ''}{/if}
    </small>
  </section>
{/if}

<style>
  .drive { margin-top: 10px; padding: 12px 14px; border: 1px solid var(--edge); border-radius: 12px; background: var(--card); }
  p { display: flex; align-items: flex-start; gap: 9px; margin: 0 0 10px; line-height: 1.3; }
  strong, p small { display: block; }
  .apps { display: flex; gap: 8px; margin-bottom: 8px; }
  a {
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 46px;
    border-radius: 11px;
    background: #284f40;
    color: #fff9e7;
    font-weight: 800;
    text-decoration: none;
  }
</style>
