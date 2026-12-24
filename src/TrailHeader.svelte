<script lang="ts">
  import CloudSun from '@lucide/svelte/icons/cloud-sun'
  import Leaf from '@lucide/svelte/icons/leaf'
  import Sun from '@lucide/svelte/icons/sun'
  import HikeOptions from './HikeOptions.svelte'
  import TrailArea from './TrailArea.svelte'
  import { bands, months, solar } from './model'
  import type { Hike, HikeOption, Meta, Reading, Trail } from './model'
  import { secondaryLayers } from './features'
  import { weatherLine } from './app-helpers'
  import type { Facility } from './context'

  // The trail's name, protected area and trailhead facilities, route
  // options, length and climb, and the season and time of day.
  export let meta: Meta
  export let trail: Trail
  export let facilities: Facility[] | undefined
  export let hike: Hike | undefined
  export let hikeOption: HikeOption | undefined
  export let chooseHike: (id: string) => void
  export let externalContent: boolean
  export let clock: ReturnType<typeof solar>
  export let reading: Reading | undefined
  export let waiting: boolean
</script>

<h1 tabindex="-1">{trail.name}</h1>
<TrailArea {meta} id={trail.id} lines={trail.lines} area={trail.area} savedFacilities={facilities} {externalContent} />
{#if trail.rich}<strong class="badge"><Leaf size={16} /> Lots of life</strong>{/if}
{#if hike}<HikeOptions {hike} option={hikeOption} select={chooseHike} />{/if}
{#if !hikeOption}<div class="facts">
  <div>{trail.mapped_network ? 'Mapped length' : 'Length'}<strong>{(trail.length_m / 1609.344).toFixed(1)} mi</strong></div>
  <div>
    Ascent<strong>
      {trail.gain_m === null ? 'Unavailable' : Math.round(trail.gain_m / 0.3048) + ' ft'}
    </strong>
  </div>
  <div>Difficulty<strong>{trail.difficulty ?? 'Unavailable'}</strong></div>
</div>{/if}
<slot />
<div class="context"><Sun size={16} /> {months[clock.month]} · {bands[clock.band]}</div>
{#if secondaryLayers}<div class="context">
  <CloudSun size={16} />
  {weatherLine(reading, waiting, externalContent)}
</div>{/if}
<div class="context"><Leaf size={16} /> {trail.habitats.join(', ') || 'Unavailable'}</div>
