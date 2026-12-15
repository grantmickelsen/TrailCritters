<script lang="ts">
  export let url: string
</script>

<img data-wildlife-thumbnail src={url} alt="" loading="lazy" decoding="async"
  width="192" height="192" onerror={(event) => event.currentTarget.setAttribute('hidden', '')} />
