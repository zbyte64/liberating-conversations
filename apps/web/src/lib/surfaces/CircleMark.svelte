<script lang="ts">
  // The hand-drawn circle round a circled card (Spiral Journal, catalog §2.2). rough.js draws
  // an ellipse under a seed taken from the note id, so the card's circle is the same wobble on
  // every peer. It draws itself in once (0.4 s); under reduced motion it is simply there.
  import { reducedMotion } from './motion';

  interface Props {
    readonly noteId: string;
  }

  let { noteId }: Props = $props();

  const seed = $derived(
    [...noteId].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 7) || 1,
  );

  let paths = $state<{ d: string; width: number }[]>([]);
  $effect(() => {
    let live = true;
    void import('roughjs').then(({ default: rough }) => {
      if (!live) return;
      const generator = rough.generator();
      const drawable = generator.ellipse(50, 50, 94, 90, {
        seed,
        roughness: 1.4,
        bowing: 1.5,
        strokeWidth: 2.5,
      });
      paths = generator.toPaths(drawable).map((path) => ({ d: path.d, width: path.strokeWidth }));
    });
    return () => {
      live = false;
    };
  });
</script>

<svg
  class="circle-mark"
  viewBox="0 0 100 100"
  preserveAspectRatio="none"
  aria-hidden="true"
  data-testid="circle-mark"
>
  {#each paths as path, index (index)}
    <path d={path.d} stroke-width={path.width} pathLength="1" class:draw={!reducedMotion()} />
  {/each}
</svg>
