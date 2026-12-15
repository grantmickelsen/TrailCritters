<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import AreaLabel from './AreaLabel.svelte'
  import Badge from './Badge.svelte'
  import WildlifeIcon from './WildlifeIcon.svelte'
  import WildlifeThumbnail from './WildlifeThumbnail.svelte'
  import type { Meta, Species } from './model'
  import type { Photo, Rank } from './app-helpers'

  // Trails in the map view with records of a species, best first.
  export let meta: Meta
  export let animal: Species
  export let photo: Photo | undefined
  export let offline: boolean
  export let rank: Rank | undefined
  export let ranking: boolean
  export let rankError: boolean
  export let retry: () => void
  export let nearest: () => void
  export let openTrail: (button: HTMLElement, id: string) => void
</script>

<h2>Trails in view</h2>
{#if offline && !rank}<p>Trail rankings are available online.</p>
{:else if rankError}<p>Couldn’t load these trails.</p>
  <button class="primary" onclick={retry}>Retry</button>
{:else if !rank || (ranking && !rank.rows.length)}<p role="status">Looking for trails…</p>
{:else if !rank.occupied}<p>No California trail records</p>
{:else if !rank.rows.length}<p>No trails with records here</p>
  <button class="primary" onclick={nearest}>Show nearest trails</button>
{:else}
  <small aria-busy={ranking}>
    {rank.included ? 'Weather included' : 'Ranked by season and time'}
  </small>
  {#each rank.rows as row (row.id)}
    <button
      class="row ranked"
      data-key={row.id}
          onclick={(event) => openTrail(event.currentTarget, row.id)}
    >
        {#if photo && animal}
          <span class="wildlife-thumbnail wildlife-thumbnail-small" aria-hidden="true">
            <WildlifeIcon group={animal.group} size={19} /><WildlifeThumbnail url={photo.url} />
          </span>
        {/if}
      <span class="grow">
        <strong>{row.name}</strong><small><AreaLabel {meta} id={row.id} area={row.area} /></small><Badge
          value={row.value}
        />{#if row.few}<small>Few records</small>{/if}
      </span><ChevronRight size={18} />
    </button>
  {/each}
{/if}
