<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down'
  // Reveals the bugs, plants and fungi that the Animals filter hides.
  export let count: number
  export let showAll: () => void
</script>

{#if count}<button class="text-action quiet-toggle" onclick={showAll}>
    Show {count} more: bugs, plants & fungi <ChevronDown size={17} />
  </button>{/if}
