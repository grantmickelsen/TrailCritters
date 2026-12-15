<script lang="ts">
  import CircleParking from '@lucide/svelte/icons/circle-parking'
  import Toilet from '@lucide/svelte/icons/toilet'
  import Droplet from '@lucide/svelte/icons/droplet'
  import { flagLabels, trailContext, type TrailContext } from './context'
  import type { Meta } from './model'

  // A list row's area name and trailhead icons. The release label shows until
  // the Overture context for the trail arrives. The icons are decorative here:
  // the open trail lists its facilities for screen readers.
  export let meta: Pick<Meta, 'trailContext'> | undefined
  export let id: string
  export let area = ''
  export let before = ''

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
  $: name = context?.area?.name || area
  $: flags = [...(context?.flags ?? '')] as (keyof typeof flagLabels)[]
</script>

{before}{#if name && before}{' · '}{/if}{name}{#if flags.length}<span class="facility-icons" aria-hidden="true">{#each flags as flag}<span title={flagLabels[flag]}>{#if flag === 'p'}<CircleParking size={13} />{:else if flag === 't'}<Toilet
          size={13}
        />{:else}<Droplet size={13} />{/if}</span>{/each}</span>{/if}
