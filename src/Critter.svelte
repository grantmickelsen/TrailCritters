<script lang="ts">
  import { onMount } from 'svelte'
  import type { Journey } from './critter'
  import { critterArt } from './critter-art'

  export let journey: Journey
  export let destination: () => { x: number; y: number } | undefined
  export let done: () => void
  export let waitMs: number

  const { x, y, kind } = journey
  const bird = ['quail', 'owl', 'jay', 'woodpecker'].includes(kind)
  const cutout = kind in critterArt ? critterArt[kind as keyof typeof critterArt] : undefined
  let tile: HTMLSpanElement

  onMount(() => {
    const deadline = performance.now() + waitMs
    let animation: Animation | undefined
    function move(now: number) {
      const target = destination()
      if (!target && now < deadline) {
        frame = requestAnimationFrame(move)
        return
      }
      const frames: Keyframe[] = [{ opacity: 1, transform: 'translate(0, 0)' }]
      if (target) {
        const dx = target.x - x, dy = target.y - y
        const lift = Math.min(22, Math.hypot(dx, dy) * 0.12)
        const midpoint = Math.max(18 - y, dy * 0.55 - lift)
        const end = `translate(${dx}px, ${dy}px) scale(0.76)`
        frames.push(
          { transform: `translate(${dx * 0.55}px, ${midpoint}px)`, offset: 0.48 },
          { transform: end, opacity: 1, offset: 0.84 },
          { transform: end, opacity: 0 },
        )
      } else {
        frames.push({ transform: 'scale(0.94)', opacity: 0 })
      }
      animation = tile.animate(frames, { duration: target ? 420 : 150, easing: 'cubic-bezier(.2,.7,.3,1)' })
      animation.finished.then(done, () => {})
    }
    let frame = requestAnimationFrame(move)
    return () => {
      cancelAnimationFrame(frame)
      animation?.cancel()
    }
  })
</script>

<span bind:this={tile} class="critter" data-kind={kind} style:left={`${x - 17}px`} style:top={`${y - 17}px`} aria-hidden="true">
<svg viewBox="0 0 64 52">
  {#if cutout}
    <path d={cutout} fill-rule="evenodd" transform="translate(8 2) scale(2)" />
  {:else if kind === 'butterfly'}
    <path d="M32 26Q17 13 13 21Q9 30 30 33Q19 47 31 45Q40 43 38 32Z" />
    <path d="M37 32C-4 18 12 -4 27 7Q41 15 37 32C51 2 65 7 54 24Q49 31 37 32Z" />
    <path
      d="M30 39L45 24M44 25Q47 16 53 16M44 25Q42 16 47 12"
      fill="none"
      stroke="currentColor"
      stroke-width="2.5"
    />
    <circle cx="44" cy="25" r="4" />
  {:else if kind === 'snake' || kind === 'lizard'}
    <path d="M2 27C16 42 13 11 28 24S46 41 47 22L54 24C49 52 32 39 24 30S13 45 2 27Z" />
    {#if kind === 'lizard'}
      <path
        d="M21 27L16 18L21 14M26 29L21 39L14 40M37 33L37 20L31 18M40 34L48 40L54 35"
        stroke="currentColor"
        stroke-linecap="round"
        stroke-width="3.5"
        fill="none"
      />
      <ellipse cx="34" cy="30" rx="14" ry="6" transform="rotate(25 34 30)" />
    {/if}
    <path d="M44 23C44 11 59 13 61 22Q63 29 48 29Z" />
    <circle cx="54" cy="20" r="2" fill="white" />
  {:else if kind === 'frog'}
    <path
      d="M12 39Q7 22 25 24C30 7 57 8 57 24Q56 31 43 32L51 40H57Q61 46 47 44L34 36L24 38Q35 45 26 45H4Q2 41 12 39Z"
    />
    <circle cx="46" cy="15" r="8" /><circle cx="47" cy="14" r="3" fill="white" />
    <path d="M16 33Q19 25 28 32M48 25H56" stroke="white" stroke-width="2" fill="none" />
  {:else if bird}
    <path d="M23 31L2 26L11 36L24 38Q39 46 50 31Q55 25 53 19L62 21L53 25Q51 14 42 14Q34 14 31 24Z" />
    <circle cx="44" cy="22" r="10" />
    {#if kind === 'quail'}
      <path d="M42 17Q38 2 49 5Q57 10 50 12Q45 13 45 8Q42 9 45 16Z" />
    {:else if kind === 'owl'}
      <path d="M32 22L29 7L42 16L55 8L53 25Z" />
      <circle cx="40" cy="20" r="3.5" fill="white" /><circle cx="41" cy="20" r="1.6" />
    {:else}
      <path d="M34 20L24 7Q38 7 48 14L52 19L64 20L50 24Z" />
    {/if}
    <path d="M35 32Q13 38 5 5L16 12L13 4Q36 10 35 32Z" />
    <circle cx="48" cy="20" r="2.2" fill="white" />
  {:else}
    {#if kind === 'fox'}
      <path d="M22 31Q1 34 2 9Q9 16 16 15Q27 16 24 28Z" />
      <path d="M44 14L45 5L52 14L59 6L57 21L63 24L51 29L42 25Z" />
    {:else if kind === 'deer'}
      <path d="M35 30L44 15L39 8Q47 6 50 14L61 20Q62 25 49 24L44 34ZM23 26L12 18Q12 29 22 30Z" />
      <path
        d="M49 16L52 6L49 2M52 7L57 4M46 16L40 5L35 4"
        fill="none"
        stroke="currentColor"
        stroke-width="2.8"
        stroke-linecap="round"
      />
    {:else if kind === 'rabbit'}
      <path d="M44 23C17 1 33 -4 47 16C40 -4 56 -3 52 19Z" />
      <circle cx="15" cy="28" r="6" />
    {:else}
      <path d="M40 20L42 5L49 15L57 6L57 24ZM25 29L10 22Q6 24 9 29L21 35Z" />
    {/if}
    <path
      d="M17 30C18 16 38 25 43 19L51 25Q48 35 41 35L54 40Q57 45 50 44L35 36L26 35L11 44Q5 45 7 40L18 32Z"
    />
    <path
      d="M23 30L19 41L26 43M39 32L45 44L50 45"
      fill="none"
      stroke="currentColor"
      stroke-linecap="round"
      stroke-width="4"
    />
    <circle cx="49" cy="21" r="9" /><circle cx="53" cy="19" r="2" fill="white" />
  {/if}
</svg>
</span>

<style>
  .critter {
    position: fixed;
    width: 34px;
    height: 34px;
    display: grid;
    place-items: center;
    z-index: 12;
    pointer-events: none;
    color: #151515;
    background: white;
    border: 1px solid currentColor;
    border-radius: 8px;
    box-shadow: 0 2px 4px #0004;
  }
  svg {
    width: 26px;
    height: 26px;
    fill: currentColor;
  }
  @media (prefers-reduced-motion: reduce) {
    .critter {
      display: none;
    }
  }
</style>
