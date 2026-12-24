<script lang="ts">
  import { onMount } from 'svelte'
  import type { Journey } from './critter'
  import CritterShape from './CritterShape.svelte'

  export let journey: Journey
  export let destination: () => { x: number; y: number } | undefined
  export let done: () => void
  export let waitMs: number

  const { x, y, kind } = journey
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
<CritterShape {kind} />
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
  .critter :global(svg) {
    width: 26px;
    height: 26px;
  }
  @media (prefers-reduced-motion: reduce) {
    .critter {
      display: none;
    }
  }
</style>
