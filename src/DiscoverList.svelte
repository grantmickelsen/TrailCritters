<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import CritterShape from './CritterShape.svelte'
  import { climb, miles, type HikePick } from './discover'
  import { months } from './model'

  // The day hikes on the map right now, in the order the map picks badges.
  export let picks: HikePick[]
  export let statewide: boolean
  export let month: number
  export let active: string | undefined
  export let preview: (id: string | undefined) => void
  export let openTrail: (id: string) => void
  export let showAll: () => void

  const step = 8
  let limit = step
  $: title = statewide ? 'Day hikes across California'
    : picks.length === 1 ? '1 day hike in view' : picks.length.toLocaleString() + ' day hikes in view'
</script>

<div class="block explore discover-list">
  <div class="heading"><h1 tabindex="-1">{title}</h1></div>
  <span class="visually-hidden" role="status">{title}</span>
  {#if picks.length}
    <p class="discover-note">
      Led by {picks[0].lead.group === 'Mushrooms' ? 'a mushroom' : 'an animal'} reported here more than on most trails, for {months[month]}.{statewide ? ' Zoom in for more hikes.' : ''}
    </p>
    {#each picks.slice(0, limit) as { hike, lead } (hike.id)}
      <button class="row trail-row" class:on={active === hike.id} data-key={hike.id} onclick={() => openTrail(hike.id)}
        onpointerenter={(event) => event.pointerType === 'mouse' && preview(hike.id)}
        onpointerleave={(event) => event.pointerType === 'mouse' && preview(undefined)}
        onfocus={(event) => event.currentTarget.matches(':focus-visible') && preview(hike.id)}
        onblur={() => preview(undefined)}>
        <span class={'critter-disc tone-' + lead.group.toLowerCase()}><CritterShape kind={lead.kind} /></span>
        <span class="grow">
          <strong>{hike.name}</strong>
          <small><em>{lead.name}</em> · {lead.visits.toLocaleString()} reporting visits</small>
          <small>{[miles(hike.meters), climb(hike.gain), hike.area].filter(Boolean).join(' · ')}</small>
        </span><ChevronRight size={17} />
      </button>
    {/each}
    {#if picks.length > limit}
      <button class="text-action" onclick={() => (limit += 20)}>Show more hikes</button>
    {/if}
  {:else}
    <p>No day hikes with enough reports of this group here for {months[month]}. Move the map, or choose another month or group.</p>
    <button class="primary" onclick={showAll}>Show all of California</button>
  {/if}
</div>

<style>
  .discover-note {
    margin: 4px 0 4px;
    color: var(--muted);
    font-size: 13px;
  }
  .row.on {
    background: var(--hover);
    box-shadow: 0 0 0 6px var(--hover);
    border-radius: 4px;
  }
  em {
    color: var(--rust);
    font-style: normal;
    font-weight: 800;
  }
</style>
