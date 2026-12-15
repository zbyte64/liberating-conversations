<script lang="ts">
  // The drawing page's art (contract §6.3): every mark of a drawing as SVG paths in the
  // page's 1000×750 view box. A stroke is one perfect-freehand outline filled in its ink; a
  // stamp is one of the five symbols drawn by rough.js under a fixed seed per place, so the
  // same stamp wobbles the same way on every peer. Both libraries load on first mount, so
  // neither loads with the app or runs during SSR. The live stroke (a pen still down) renders
  // here too, until its mark comes back through the echo. The art takes no events; whatever
  // wraps it does.
  import type { Snippet } from 'svelte';
  import type { SVGAttributes } from 'svelte/elements';
  import type { getStroke as GetStroke } from 'perfect-freehand';
  import type { RoughGenerator } from 'roughjs/bin/generator';
  import type { Mark, Stamp, Stroke } from '@libcon/engine';

  import { INK, outlinePath, SHAPES, strokeOptions, type Size } from './drawing';

  interface Props extends SVGAttributes<SVGSVGElement> {
    readonly marks: readonly Mark[];
    /** A stroke still being drawn, shown until its mark is committed. */
    readonly live?: Stroke | null;
    readonly view?: string;
    readonly label: string;
    element?: SVGSVGElement | null;
    readonly children?: Snippet;
  }

  let {
    marks,
    live = null,
    view = '0 0 1000 750',
    label,
    element = $bindable(null),
    children,
    ...rest
  }: Props = $props();

  interface Path {
    readonly d: string;
    readonly fill: string;
    readonly stroke: string;
    readonly width: number;
  }

  let libs = $state<{ getStroke: typeof GetStroke; generator: RoughGenerator } | null>(null);
  $effect(() => {
    let active = true;
    void Promise.all([import('perfect-freehand'), import('roughjs')]).then(([freehand, rough]) => {
      if (active) libs = { getStroke: freehand.getStroke, generator: rough.default.generator() };
    });
    return () => {
      active = false;
    };
  });

  function inkOf(stroke: Stroke, getStroke: typeof GetStroke): Path {
    const outline = getStroke(
      [...stroke.points],
      strokeOptions(stroke.size as Size, stroke.pressure),
    );
    return {
      d: outlinePath(outline),
      fill: INK[stroke.colour] ?? INK[0],
      stroke: 'none',
      width: 0,
    };
  }

  // A stamp's outline is drawn in a box `size` wide, centred on the stamp's point. Each
  // primitive is one rough drawable; the seed comes from the stamp's place, so it is stable.
  function stampOf(stamp: Stamp, generator: RoughGenerator): Path[] {
    const side = stamp.size;
    const left = stamp.x - side / 2;
    const top = stamp.y - side / 2;
    const colour = INK[stamp.colour] ?? INK[0];
    const seed = 1 + ((Math.round(stamp.x) * 31 + Math.round(stamp.y) * 17 + stamp.size) % 99991);
    const options = { seed, roughness: 1.2, bowing: 1, strokeWidth: 2.5 };
    return SHAPES[stamp.symbol].flatMap((shape) => {
      const drawable =
        shape.kind === 'ellipse'
          ? generator.ellipse(
              left + shape.cx * side,
              top + shape.cy * side,
              shape.rx * 2 * side,
              shape.ry * 2 * side,
              options,
            )
          : shape.kind === 'polygon'
            ? generator.polygon(
                shape.points.map(([x, y]): [number, number] => [left + x * side, top + y * side]),
                options,
              )
            : generator.curve(
                shape.points.map(([x, y]): [number, number] => [left + x * side, top + y * side]),
                options,
              );
      return generator
        .toPaths(drawable)
        .map((path) => ({ d: path.d, fill: 'none', stroke: colour, width: path.strokeWidth }));
    });
  }

  const drawn = $derived.by((): Path[] => {
    if (libs === null) return [];
    const { getStroke, generator } = libs;
    return marks.flatMap((mark) =>
      mark.kind === 'stroke' ? [inkOf(mark, getStroke)] : stampOf(mark, generator),
    );
  });

  const livePath = $derived(live !== null && libs !== null ? inkOf(live, libs.getStroke) : null);
</script>

<svg bind:this={element} viewBox={view} role="img" aria-label={label} class="drawing-art" {...rest}>
  {#each drawn as path, index (index)}
    <path
      d={path.d}
      style:fill={path.fill}
      style:stroke={path.stroke}
      stroke-width={path.width}
      vector-effect="non-scaling-stroke"
    />
  {/each}
  {#if livePath !== null}
    <path d={livePath.d} style:fill={livePath.fill} />
  {/if}
  {@render children?.()}
</svg>
