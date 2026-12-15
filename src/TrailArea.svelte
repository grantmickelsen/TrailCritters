<script lang="ts">
  import MapPin from '@lucide/svelte/icons/map-pin'
  import CircleParking from '@lucide/svelte/icons/circle-parking'
  import Toilet from '@lucide/svelte/icons/toilet'
  import Droplet from '@lucide/svelte/icons/droplet'
  import ExternalLink from '@lucide/svelte/icons/external-link'
  import { flagLabels, trailContext, type TrailContext } from './context'
  import type { Meta } from './model'

  // The open trail's area, its other names, a reviewed official page and the
  // facilities mapped at a trail end. No icon means nothing is mapped, which
  // is not the same as nothing being there.
  // Offline, a saved trail can open before any catalog has loaded.
  export let meta: Pick<Meta, 'trailContext'> | undefined
  export let id: string
  export let area = ''
  export let externalContent = true

  let context: TrailContext | undefined
  let loaded = ''
  $: if (meta && id + meta.trailContext !== loaded) load(id, meta)
  function load(target: string, m: Pick<Meta, 'trailContext'>) {
    loaded = target + m.trailContext
    context = undefined
    trailContext(m, target)
      .then((found) => { if (loaded === target + m.trailContext) context = found })
      .catch(() => {})
  }
  $: name = context?.area?.name || area || 'Unavailable'
  $: aka = context?.area?.aka ?? []
  $: flags = [...(context?.flags ?? '')] as (keyof typeof flagLabels)[]
  const short = { p: 'Parking', t: 'Toilet', w: 'Water' } as const
</script>

<div class="area"><MapPin size={16} />{name}</div>
{#if aka.length}<small class="aka">Also known as {aka.join(', ')}</small>{/if}
{#if flags.length || (context?.area?.link && externalContent)}
  <div class="trailhead">
    {#if flags.length}
      <ul class="facility-chips" aria-label="Mapped at the trailhead">
        {#each flags as flag}
          <li title={flagLabels[flag]}>
            {#if flag === 'p'}<CircleParking size={15} />{:else if flag === 't'}<Toilet size={15} />{:else}<Droplet
                size={15}
              />{/if}{short[flag]}
          </li>
        {/each}
      </ul>
    {/if}
    {#if context?.area?.link && externalContent}
      <a class="before-you-go" href={context.area.link} target="_blank" rel="noopener noreferrer"
        >Before you go<ExternalLink size={13} /></a
      >
    {/if}
  </div>
{/if}
