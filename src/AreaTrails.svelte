<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import AreaLabel from './AreaLabel.svelte'
  import type { AreaList } from './app-helpers'
  import type { Meta } from './model'

  // Recommended trails inside the map box the person searched: hikes of a mile
  // or more with wildlife records first, then the most species reported.
  export let meta: Meta
  export let list: AreaList | undefined
  export let openTrail: (id: string) => void
  export let retry: () => void

  const miles = (meters?: number) => meters ? (meters / 1609.344).toFixed(1) + ' mi' : ''
  // Older releases' search shards carry no counts; say nothing rather than "none".
  const species = (count?: number) => count === undefined ? '' : !count ? 'No wildlife reports yet'
    : count === 1 ? '1 species reported' : count.toLocaleString() + ' species reported'
</script>

<div class="block explore">
  <div class="heading"><h1 tabindex="-1">Trails in this area</h1></div>
  {#if list?.failed}
    <p>Couldn’t load trails for this area.</p>
    <button class="primary" onclick={retry}>Retry</button>
  {:else if !list?.trails}
    <p role="status">Finding trails…</p>
  {:else}
    <p class="report-note" role="status">
      {list.trails.length ? 'Day hikes with wildlife reports first, then the most species reported.'
        : 'No trails here. Zoom out or move the map, then search again.'}
    </p>
    {#each list.trails as t (t.id)}
      <button class="row trail-row" data-key={t.id} onclick={() => openTrail(t.id)}>
        <span class="grow">
          <strong>{t.name}</strong>
          <small><AreaLabel {meta} id={t.id} area={t.area || 'Unavailable'} before={miles(t.length_m)} /></small>
          {#if species(t.records)}<small>{species(t.records)}</small>{/if}
        </span><ChevronRight size={17} />
      </button>
    {/each}
  {/if}
</div>
