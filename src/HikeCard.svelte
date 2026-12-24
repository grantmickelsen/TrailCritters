<script lang="ts">
  import ArrowRight from '@lucide/svelte/icons/arrow-right'
  import X from '@lucide/svelte/icons/x'
  import CritterShape from './CritterShape.svelte'
  import { climb, miles, type HikePick } from './discover'
  import { months } from './model'

  // What one hike on the home map offers: its length, climb and the animals it
  // is known for. With `open`, it is a card to act on; without, a hover readout.
  export let pick: HikePick
  export let month: number
  export let open: ((id: string) => void) | undefined = undefined
  export let close: () => void = () => {}

  $: ({ hike } = pick)
  $: shown = pick.animals.slice(0, 3)
  let broken = new Set<string>()
</script>

<section class="hike-card" class:action={!!open} aria-label={'Preview of ' + hike.name}>
  <div class="hike-title">
    <h2>{hike.name}</h2>
    {#if open}<button aria-label="Close preview" onclick={close}><X size={19} /></button>{/if}
  </div>
  <p>{hike.area}<br />{[miles(hike.meters), climb(hike.gain), hike.species.toLocaleString() + ' species reported'].filter(Boolean).join(' · ')}</p>
  {#if open}<button class="primary wide" onclick={() => open?.(hike.id)}>Open trail guide <ArrowRight size={17} /></button>{/if}
  <ul>
    {#each shown as animal (animal.id)}
      <li>
        {#if animal.photo && !broken.has(animal.id)}
          <img src={animal.photo} alt="" width="44" height="44" decoding="async"
            onerror={() => (broken = new Set([...broken, animal.id]))} />
        {:else}<span class={'hike-icon tone-' + animal.group.toLowerCase()}><CritterShape kind={animal.kind} /></span>{/if}
        <span class="grow"><strong>{animal.name}</strong>
          <small>{animal.visits.toLocaleString()} reporting visits</small></span>
        {#if animal.months}
          <span class="spark" aria-hidden="true">
            {#each animal.months as level, i}<s class:now={i === month} style:height={Math.max(2, level * 24) + 'px'}></s>{/each}
          </span>
        {/if}
      </li>
    {/each}
  </ul>
  <small>Bars show when each animal is usually reported in this region, with {months[month]} marked.</small>
</section>

<style>
  .hike-card {
    padding: 15px 18px 14px;
    border: 1px solid var(--edge);
    border-radius: 14px;
    background: var(--card);
  }
  .hike-title {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
  }
  .hike-title button {
    width: 44px;
    margin: -10px -12px -8px 0;
    flex-shrink: 0;
  }
  h2 {
    margin: 0;
    font-size: 21px;
  }
  p {
    margin: 3px 0 6px;
    color: var(--muted);
    font-size: 13.5px;
  }
  ul {
    margin: 0 0 6px;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: 11px;
    padding: 5px 0;
    line-height: 1.2;
  }
  img,
  .hike-icon {
    display: grid;
    place-items: center;
    flex: none;
    width: 44px;
    height: 44px;
    border-radius: 10px;
    background: var(--soft);
    object-fit: cover;
  }
  .hike-icon :global(svg) {
    width: 30px;
  }
  .spark {
    display: flex;
    align-items: flex-end;
    gap: 2px;
    height: 24px;
  }
  .spark s {
    width: 5px;
    border-radius: 1px;
    background: var(--edge);
  }
  .spark .now {
    background: var(--rust);
  }
  .wide {
    margin: 3px 0 8px;
  }
</style>
