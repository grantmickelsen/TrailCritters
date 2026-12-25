<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down'
  // Reveals the bugs, mushrooms, plants and lichens that the Animals filter hides.
  export let count: number
  export let showAll: () => void
</script>

{#if count}<button class="text-action quiet-toggle" onclick={showAll}>
    Show {count} more: bugs, mushrooms, plants & lichens <ChevronDown size={17} />
  </button>{/if}
