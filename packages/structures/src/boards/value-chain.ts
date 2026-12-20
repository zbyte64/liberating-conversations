/**
 * The Value Chain Map board (ADR 0040 §4–§6). Evolution runs left to right along the bottom of
 * the plotting area with four stages (the two end words on the axis, two fixed slots for the
 * middle stages); visibility runs up the left. The placement and network map surfaces read and
 * draw component positions through the two `data-axis` paths.
 */
export const VALUE_CHAIN_BOARD_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 625" role="img" aria-label="The value chain map: evolution against visibility">
  <style>
    .vc-board { --ink: var(--libcon-ink, #12141c); --paper: var(--libcon-paper, #eef0f5); --accent: var(--libcon-accent, #ffc21a); font-family: var(--libcon-font, 'Archivo', ui-sans-serif, system-ui, sans-serif); }
    .paper { fill: var(--paper); fill-opacity: 0.5; stroke: var(--ink); stroke-opacity: 0.15; stroke-width: 1.5; }
    .stage { fill: none; stroke: var(--ink); stroke-opacity: 0.24; stroke-width: 1.5; stroke-dasharray: 2 8; stroke-linecap: round; }
    .axis-line { fill: none; stroke: var(--ink); stroke-opacity: 0.62; stroke-width: 3; stroke-linecap: round; }
    .stage-word { fill: var(--ink); fill-opacity: 0.76; font-size: 17px; font-weight: 600; letter-spacing: 0.04em; }
    .axis-word { fill: var(--ink); fill-opacity: 0.64; font-size: 16px; font-weight: 600; letter-spacing: 0.04em; }
    .axis-name { fill: var(--ink); fill-opacity: 0.56; font-size: 15px; font-weight: 700; letter-spacing: 0.13em; text-transform: uppercase; }
    .tick { fill: none; stroke: var(--ink); stroke-opacity: 0.4; stroke-width: 2; stroke-linecap: round; }
    .doodle { fill: none; stroke: var(--ink); stroke-opacity: 0.3; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .doodle-fill { fill: var(--accent); fill-opacity: 0.45; stroke: var(--ink); stroke-opacity: 0.32; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  </style>
  <g class="vc-board">
    <rect class="paper" x="4" y="4" width="992" height="617" rx="26" />
    <path class="stage" d="M 287.5 53 V 400 M 520 53 V 400 M 752.5 53 V 400" />
    <path class="axis-line" data-axis="evolution" d="M 55 400 H 985" />
    <path class="axis-line" data-axis="visibility" d="M 55 400 V 53" />
    <path class="tick" d="M 287.5 391 V 400 M 520 391 V 400 M 752.5 391 V 400" />
    <text class="stage-word" data-text="axis.evolution.low" x="171.25" y="586" text-anchor="middle">Genesis</text>
    <text class="stage-word" data-text="slot.stop-custom" x="403.75" y="586" text-anchor="middle">Custom-built</text>
    <text class="stage-word" data-text="slot.stop-product" x="636.25" y="586" text-anchor="middle">Product</text>
    <text class="stage-word" data-text="axis.evolution.high" x="868.75" y="586" text-anchor="middle">Commodity</text>
    <text class="axis-name" data-text="axis.evolution.label" x="520" y="509" text-anchor="middle">Evolution</text>
    <text class="axis-name" data-text="axis.visibility.label" x="24" y="226.5" text-anchor="middle" transform="rotate(-90 24 226.5)">Visibility to the user</text>
    <text class="axis-word" data-text="axis.visibility.high" x="55" y="42" text-anchor="start">Visible to the user</text>
    <text class="axis-word" data-text="axis.visibility.low" x="55" y="432" text-anchor="start">Invisible to the user</text>
    <path class="doodle" d="M 72 548 l 18 -18 l 18 18 l -18 18 z M 90 530 v 36 M 72 548 h 36" />
    <path class="doodle-fill" d="M 872 520 q 14 -20 34 -8 q 18 10 8 30 q -12 20 -32 10 q -18 -10 -10 -32 z" />
    <path class="doodle" d="M 300 90 q 18 -18 36 0 M 306 80 l 10 10 M 330 80 l -10 10" />
    <path class="doodle-fill" d="M 760 108 l 12 18 l 22 2 l -17 13 l 6 21 l -19 -12 l -19 12 l 5 -21 l -16 -13 l 22 -2 z" />
  </g>
</svg>`;
