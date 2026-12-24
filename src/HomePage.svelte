<script lang="ts">
  import ArrowRight from '@lucide/svelte/icons/arrow-right'
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import AreaLabel from './AreaLabel.svelte'
  import FeaturedSightingCard from './FeaturedSightingCard.svelte'
  import type { Choice } from './featured-sighting'
  import type { Meta } from './model'
  import type { Saved } from './storage'
  import DiscoverList from './DiscoverList.svelte'
  import HikeCard from './HikeCard.svelte'
  import type { HikePick } from './discover'

  // Featured trails on the home page, or every overview trail when browsing.
  // Offline, the saved trail guides take their place. With discovery data the
  // home page leads with the day hikes on the map instead.
  export let page: 'home' | 'browse'
  export let meta: Meta
  export let offline: boolean
  export let recent: Saved[]
  export let hasBaseline: boolean
  export let browse: () => void
  export let openTrail: (id: string) => void
  export let openSpecies: (button: HTMLElement, id: string) => void
  export let sighting: Choice | undefined = undefined
  export let openSighting: (trailId: string, speciesId: string) => void = () => {}
  export let picks: HikePick[] | undefined = undefined
  export let statewide = false
  export let month = 0
  export let mobile = false
  export let previewed: string | undefined = undefined
  export let preview: (id: string | undefined) => void = () => {}
  export let showAll: () => void = () => {}

  $: listing = page === 'home' && !offline ? picks : undefined
  // In the sheet a preview opens above the list and moves it, so rows there don't preview.
  $: rowPreview = mobile ? () => {} : preview
  $: previewPick = mobile && previewed ? listing?.find((pick) => pick.hike.id === previewed) : undefined
</script>

{#if meta?.baseline}<div class="notice">Statewide trail preview · Wildlife pending</div>{/if}
{#if listing}
  {#if previewPick}<div class="sheet-preview">
      <HikeCard pick={previewPick} {month} open={openTrail} close={() => preview(undefined)} />
    </div>{/if}
  <DiscoverList picks={listing} {statewide} {month} active={previewed} preview={rowPreview} {openTrail} {showAll} />
{:else if page === 'home'}<div class="hero">
    <img
      src="/art/valley.webp"
      alt=""
      width="960"
      height="427"
      decoding="async"
    />
  </div>{/if}
{#if page === 'home' && !offline && sighting}<FeaturedSightingCard choice={sighting} open={openSighting} />{/if}
<div class="block explore">
  <div class="heading">
    <svelte:element this={listing ? 'h2' : 'h1'} class="explore-title" tabindex="-1">
      {offline ? 'Saved trails' : page === 'browse' ? 'Explore trails' : 'Featured trails'}
    </svelte:element>
    {#if !offline && page === 'home'}<button
        class="text-action"
        onclick={browse}
      >
        {meta.baseline ? 'More' : 'View all'}
        <ArrowRight size={16} />
      </button>{/if}
  </div>
  {#each offline ? recent.map((g) => g.trail) : page === 'home' ? meta.overview.slice(0, 3) : meta.overview as t, i}
    <button class="row trail-row" data-key={t.id} onclick={() => openTrail(t.id)}>
      <span
        class="landscape"
        style:background-position={(i % 2) * 100 + '% ' + (Math.floor(i / 2) % 2) * 100 + '%'}
      ></span>
      <span class="grow">
        <strong>{t.name}</strong><small><AreaLabel {meta} id={t.id} area={t.area || 'Unavailable'} /></small>
      </span><ChevronRight size={17} />
    </button>
  {:else}<p>Open a trail online to save its field guide here.</p>{/each}
  {#if page === 'home' && meta?.baseline}<a class="catalog-link" href="/">
      Explore sample sightings <ArrowRight size={16} />
    </a>{/if}
  {#if page === 'home' && !offline && meta.sample}
    <h2>Meet the locals</h2>
    <div class="locals">
      {#each [[0, 'Mule Deer'], [1, 'California Quail'], [4, 'California Poppy']] as item}
          {@const id = 's-' + item[0]}
        <button
            data-key={id}
              onclick={(event) => openSpecies(event.currentTarget, id)}
        >
          <span
            class="art"
            style:--x={Number(item[0]) % 3}
            style:--y={Math.floor(Number(item[0]) / 3)}
            ></span>{item[1]}
        </button>
      {/each}
    </div>
    {#if hasBaseline}<a class="catalog-link" href="/?catalog=california">
        Search all California trails <ArrowRight size={16} />
      </a>{/if}
  {/if}
</div>
