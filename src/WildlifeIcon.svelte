<script lang="ts">
  import PawPrint from '@lucide/svelte/icons/paw-print'
  import Leaf from '@lucide/svelte/icons/leaf'
  import Bird from '@lucide/svelte/icons/bird'
  import Bug from '@lucide/svelte/icons/bug'
  import Turtle from '@lucide/svelte/icons/turtle'
  import Footprints from '@lucide/svelte/icons/footprints'
  import MushroomIcon from './MushroomIcon.svelte'
  export let group: string
  export let size: number
  const groupIcons: Record<string, typeof Leaf> = {
    Mammals: PawPrint, Birds: Bird, Insects: Bug, Reptiles: Turtle, Amphibians: Footprints,
  }
</script>

{#if group === 'Mushrooms'}<MushroomIcon {size} />
{:else}<svelte:component this={groupIcons[group] ?? Leaf} {size} aria-hidden="true" />{/if}
