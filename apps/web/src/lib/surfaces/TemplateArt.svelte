<script lang="ts">
  // The hand-drawn layer of a fixed template (VISUAL_LIBRARIES.md §4.6), shared by the card
  // boards (`TemplateBoard`) and the axis boards (`AxisBoard`). rough.js draws the strokes
  // under the template's fixed seed, so every peer sees the same wobble; it is imported here,
  // on first draw, so it never loads with the app or runs during SSR. Only its generator is
  // used: `toPaths` hands back path data and Svelte renders it. The drawing never takes
  // events; whatever sits over it does.
  import type { Snippet } from 'svelte';

  import type { Drawing } from './template';

  interface Props {
    readonly drawing: Drawing;
    /** Draw the curve strokes on, once (the Spiral Journal's spiral). */
    readonly drawOn?: boolean;
    /** Run-time text for the drawing's `slot`s (the scenario matrix's axes). */
    readonly slots?: Readonly<Record<string, string>>;
    /** More SVG drawn over the strokes, in the same 1000-wide view box. */
    readonly children?: Snippet;
  }

  let { drawing, drawOn = false, slots = {}, children }: Props = $props();

  const height = $derived(1000 / drawing.aspect);

  /**
   * Labels are drawn in the 1000-wide view box, so on a narrow screen they shrink with the
   * drawing. A label never goes under 12px: where the drawing is narrower than that, the view
   * box's unit is what a 12px label needs (12000 / width).
   */
  let svg = $state<SVGSVGElement>();
  let minLabel = $state(0);
  $effect(() => {
    if (svg === undefined) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? 0;
      minLabel = width > 0 ? 12000 / width : 0;
    });
    observer.observe(svg);
    return () => observer.disconnect();
  });

  let strokes = $state<{ d: string; width: number; dashed: boolean; curve: boolean }[]>([]);
  $effect(() => {
    const current = drawing;
    let live = true;
    void import('roughjs').then(({ default: rough }) => {
      if (!live) return;
      const generator = rough.generator();
      const tall = 1000 / current.aspect;
      const options = { seed: current.seed, roughness: 1.1, bowing: 1.2, strokeWidth: 2.5 };
      strokes = current.strokes.flatMap((stroke) => {
        const drawable =
          stroke.kind === 'curve'
            ? generator.curve(
                stroke.points.map((point): [number, number] => [point.x * 1000, point.y * tall]),
                options,
              )
            : stroke.kind === 'line'
              ? generator.line(
                  stroke.from.x * 1000,
                  stroke.from.y * tall,
                  stroke.to.x * 1000,
                  stroke.to.y * tall,
                  options,
                )
              : generator.ellipse(
                  stroke.cx * 1000,
                  stroke.cy * tall,
                  stroke.rx * 2000,
                  stroke.ry * 2 * tall,
                  options,
                );
        const dashed = stroke.kind !== 'curve' && stroke.dashed === true;
        const curve = stroke.kind === 'curve';
        return generator
          .toPaths(drawable)
          .map((path) => ({ d: path.d, width: path.strokeWidth, dashed, curve }));
      });
    });
    return () => {
      live = false;
    };
  });
</script>

<svg
  bind:this={svg}
  class="template-art"
  style:--label-min="{minLabel}px"
  viewBox="0 0 1000 {height}"
  preserveAspectRatio="none"
  aria-hidden="true"
  data-testid="template-art"
  data-drawn={strokes.length > 0}
>
  {#each strokes as stroke, index (index)}
    <path
      d={stroke.d}
      stroke-width={stroke.width}
      stroke-dasharray={stroke.dashed ? '10 8' : undefined}
      pathLength={stroke.curve && drawOn ? 1 : undefined}
      class:draw-on={stroke.curve && drawOn}
    />
  {/each}
  {#each drawing.texts ?? [] as text, index (index)}
    {@const x = text.at.x * 1000}
    {@const y = text.at.y * height}
    <text
      class="template-label"
      class:spot={text.size === 'small'}
      class:large={text.size === 'large'}
      data-slot={text.slot}
      {x}
      {y}
      text-anchor={text.anchor ?? 'middle'}
      transform={text.rotate ? `rotate(${text.rotate} ${x} ${y})` : undefined}
    >
      {text.slot !== undefined ? (slots[text.slot] ?? text.text) : text.text}
    </text>
  {/each}
  {@render children?.()}
</svg>
