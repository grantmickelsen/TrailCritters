<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import Leaf from '@lucide/svelte/icons/leaf'
  import Mountain from '@lucide/svelte/icons/mountain'
  import AreaLabel from './AreaLabel.svelte'
  import WildlifeIcon from './WildlifeIcon.svelte'
  import WildlifeThumbnail from './WildlifeThumbnail.svelte'
  import { root } from './data'
  import type { Hit, Meta } from './model'
  import type { NearbyGroup } from './place-search'
  import type { Saved } from './storage'
  import type { SamplePhotos } from './app-helpers'

  export let meta: Meta
  export let offline: boolean
  export let savedHits: Saved[]
  export let failed: boolean
  export let loading: boolean
  export let empty: boolean
  export let hits: Hit[]
  export let nearbyTrails: NearbyGroup[] | undefined
  export let samplePhotos: SamplePhotos
  export let thumbnailMode: boolean
  export let openTrail: (button: HTMLElement, id: string) => void
  export let openSpecies: (button: HTMLElement, id: string) => void
  export let retry: () => void
  export let retryPlaces: () => void
</script>

<div class="results">
  {#if offline}
    <p>Offline · Search saved trails</p>
    {#each savedHits as g (g.id)}
      <button
        data-key={g.id}
            onclick={(event) => openTrail(event.currentTarget, g.id)}
      >
        {g.trail.name}
      </button>
    {:else}<p>Open this trail online to save it here.</p>{/each}
  {:else if failed}<p>Couldn’t load search.</p>
    <button onclick={retry}>Retry</button>
  {:else if loading}<p>Loading search…</p>
  {:else if empty}<p>No matches</p>
  {:else}
    {#each nearbyTrails ?? [] as group (group.label)}
      {@const label = 'Trails near ' + group.label}
      <div role="group" aria-label={label}>
        <p class="result-group" aria-hidden="true">{label}</p>
        {#each group.trails as hit (hit.id)}
          <button data-key={hit.id} onclick={(event) => openTrail(event.currentTarget, hit.id)}>
            <Mountain size={19} />
            <span>
              <strong>{hit.name}</strong>
              <small><AreaLabel {meta} id={hit.id} area={hit.area}
                before={hit.miles < 0.1 ? '<0.1 mi' : `~${hit.miles} mi`} /></small>
            </span><ChevronRight size={17} />
          </button>
        {:else}<p>No trails within 25 mi.</p>{/each}
      </div>
    {/each}
    {#each hits[0]?.kind === 'species' ? ['species', 'trail'] : ['trail', 'species'] as kind}
      {@const items = hits.filter((h) => h.kind === kind)}
      {#if items.length}
        {@const label = kind === 'trail' ? 'Trails' : 'Species'}
        <div role="group" aria-label={label}>
          <p class="result-group" aria-hidden="true">{label}</p>
          {#each items as hit (hit.id)}
              {@const photo = samplePhotos?.[hit.id]?.url ?? (hit.thumbnail ? root(meta) + hit.thumbnail : undefined)}
            <button
              data-key={hit.id}
                onclick={(event) => kind === 'trail'
                  ? openTrail(event.currentTarget, hit.id) : openSpecies(event.currentTarget, hit.id)}
            >
                {#if kind === 'trail'}<Mountain size={19} />
                {:else if thumbnailMode}
                  <span class="wildlife-thumbnail wildlife-thumbnail-small" aria-hidden="true">
                    <WildlifeIcon group={hit.group} size={19} />
                    {#if photo}<WildlifeThumbnail url={photo} />{/if}
                  </span>
                {:else}<Leaf size={19} />{/if}
              <span>
                <strong>{hit.name}</strong><small>{#if kind === 'trail'}<AreaLabel {meta} id={hit.id}
                  area={hit.area || hit.group} before={hit.length_m ? (hit.length_m / 1609.344).toFixed(1) + ' mi' : ''}
                />{:else}{hit.area || hit.group}{/if}</small>
              </span><ChevronRight size={17} />
            </button>
          {/each}
        </div>
      {/if}
    {/each}
    {#if !nearbyTrails}
      <p>Couldn’t load city and ZIP search.</p>
      <button onclick={retryPlaces}>Retry city and ZIP search</button>
    {/if}
  {/if}
</div>
