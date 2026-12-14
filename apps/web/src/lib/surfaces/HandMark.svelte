<script lang="ts">
  // A hand-drawn mark for the spec sieve (Min Specs, catalog §2.1): a tick for a kept spec, or a
  // strike through a struck one. rough.js draws it under a seed taken from the note id, so the
  // same card wobbles the same way on every peer. It draws itself in (at most 0.4 s); under
  // reduced motion it is simply there.
  import { reducedMotion } from './motion';

  interface Props {
    readonly kind: 'tick' | 'strike';
    readonly noteId: string;
  }

  let { kind, noteId }: Props = $props();

  const seed = $derived(
    [...noteId].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 7) || 1,
  );

  const STROKES = {
    tick: [
      [8, 56, 36, 86],
      [36, 86, 94, 10],
    ],
    strike: [[2, 52, 98, 48]],
  } as const;

  let paths = $state<{ d: string; width: number }[]>([]);
  $effect(() => {
    let live = true;
    void import('roughjs').then(({ default: rough }) => {
      if (!live) return;
      const generator = rough.generator();
      paths = STROKES[kind]
        .flatMap(([x1, y1, x2, y2]) =>
          generator.toPaths(
            generator.line(x1, y1, x2, y2, { seed, roughness: 1.2, bowing: 1, strokeWidth: 2.5 }),
          ),
        )
        .map((path) => ({ d: path.d, width: path.strokeWidth }));
    });
    return () => {
      live = false;
    };
  });
</script>

<svg
  class="hand-mark hand-mark-{kind}"
  viewBox="0 0 100 100"
  preserveAspectRatio="none"
  aria-hidden="true"
  data-testid="hand-mark"
  data-kind={kind}
>
  {#each paths as path, index (index)}
    <path d={path.d} stroke-width={path.width} pathLength="1" class:draw={!reducedMotion()} />
  {/each}
</svg>
