<script lang="ts">
  import MapPin from '@lucide/svelte/icons/map-pin'
  import CircleParking from '@lucide/svelte/icons/circle-parking'
  import Toilet from '@lucide/svelte/icons/toilet'
  import Droplet from '@lucide/svelte/icons/droplet'
  import ExternalLink from '@lucide/svelte/icons/external-link'
  import { chipDetail, trailContext, trailFacilities, trailheads, type Facility, type TrailContext } from './context'
  import type { Meta, Point } from './model'

  // The open trail's area, its other names, a reviewed official page and the
  // facilities mapped at a trail end. No icon means nothing is mapped, which
  // is not the same as nothing being there.
  // Offline, a saved trail can open before any catalog has loaded.
  export let meta: Pick<Meta, 'trailContext' | 'trailGuides' | 'release'> | undefined
  export let id: string
  export let lines: Point[][]
  export let savedFacilities: Facility[] | undefined
  export let area = ''
  export let externalContent = true

  let context: TrailContext | undefined
  let facilities: Facility[] = []
  let loaded = ''
  $: if (meta && id + meta.trailContext !== loaded) load(id, meta, savedFacilities)
  function load(target: string, m: NonNullable<typeof meta>, saved: Facility[] | undefined) {
    const key = target + m.trailContext
    loaded = key
    context = undefined
    facilities = []
    trailContext(m, target)
      .then((found) => { if (loaded === key) context = found })
      .catch(() => {})
    if (!saved) {
      trailFacilities(m, target)
        .then((found) => { if (loaded === key) facilities = found })
        .catch(() => {})
    }
  }
  $: name = context?.area?.name || area || 'Unavailable'
  $: aka = context?.area?.aka ?? []
  $: entrances = trailheads(lines, savedFacilities ?? facilities)
  const short = { p: 'Parking', t: 'Toilet', w: 'Water' } as const
</script>

<div class="area"><MapPin size={16} />{name}</div>
{#if aka.length}<small class="aka">Also known as {aka.join(', ')}</small>{/if}
{#if entrances.length || (context?.area?.link && externalContent)}
  <div class="trailhead">
    {#if entrances.length}
      <div class="trailhead-entrances" aria-label="Mapped trailhead facilities">
        {#each entrances as { name, flags, facilities: here }, e}
          <div class="trailhead-entrance">
            {#if entrances.length > 1}<span>{name}</span>{/if}
            {#if flags}
              <ul class="facility-chips" aria-label={entrances.length === 1 ? 'Mapped at the trailhead'
                : name === 'Along the trail' ? 'Mapped along the trail' : 'Mapped near the ' + name.toLowerCase()}>
                {#each [...flags] as flag}
                  {@const detail = chipDetail(flag as 'p' | 't' | 'w', here)}
                  <!-- Focusable so touch and keyboard users can open the same readout as a hover. -->
                  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
                  <li tabindex="0" data-detail={detail.join('\n')} aria-describedby={`facility-${e}-${flag}`}>
                    {#if flag === 'p'}<CircleParking size={15} />{:else if flag === 't'}<Toilet size={15} />{:else}<Droplet size={15} />{/if}
                    {short[flag as keyof typeof short]}
                  </li>
                {/each}
              </ul>
              {#each [...flags] as flag}
                <span class="visually-hidden" id={`facility-${e}-${flag}`}>{chipDetail(flag as 'p' | 't' | 'w', here).join('. ')}</span>
              {/each}
            {:else}
              <small>No amenities mapped here</small>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
    {#if context?.area?.link && externalContent}
      <a class="before-you-go" href={context.area.link} target="_blank" rel="noopener noreferrer"
        >Before you go<ExternalLink size={13} /></a
      >
    {/if}
  </div>
{/if}
