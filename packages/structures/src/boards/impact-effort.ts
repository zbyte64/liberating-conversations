/**
 * The Impact & Effort board (ADR 0040 §4–§6). A two-axis plane: effort runs left to right and
 * impact runs bottom to top, with the four named quadrants as zones. The markup carries only
 * references (`data-text`) for the words the definition declares; the axes are paths so the
 * placement surface can read a drop from each axis and place a dot back on the board. Every word
 * stands outside the plane, where no dot can cover it.
 */
export const IMPACT_EFFORT_BOARD_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 690" role="img" aria-label="The impact and effort map">
  <style>
    .ie-board { --ink: var(--libcon-ink, #12141c); --paper: var(--libcon-paper, #eef0f5); --accent: var(--libcon-accent, #ffc21a); font-family: var(--libcon-font, 'Archivo', ui-sans-serif, system-ui, sans-serif); }
    .paper { fill: var(--paper); fill-opacity: 0.5; stroke: var(--ink); stroke-opacity: 0.15; stroke-width: 1.5; }
    .quad { fill: var(--ink); fill-opacity: 0.025; stroke: var(--ink); stroke-opacity: 0.14; stroke-width: 1.5; transition: fill-opacity 180ms ease, stroke-opacity 180ms ease; }
    [data-zone][data-occupied] .quad { fill-opacity: 0.08; stroke-opacity: 0.32; }
    [data-zone][data-lit] .quad { fill: var(--accent); fill-opacity: 0.14; stroke: var(--accent); stroke-opacity: 0.72; }
    [data-zone][data-active] .quad { fill: var(--accent); fill-opacity: 0.24; stroke: var(--accent); stroke-opacity: 0.9; }
    .axis-line { fill: none; stroke: var(--ink); stroke-opacity: 0.58; stroke-width: 2.6; stroke-linecap: round; }
    .zone-label { fill: var(--ink); fill-opacity: 0.86; font-size: 26px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; }
    .axis-word { fill: var(--ink); fill-opacity: 0.78; font-size: 21px; font-weight: 600; letter-spacing: 0.05em; paint-order: stroke; stroke: var(--paper); stroke-width: 5px; stroke-opacity: 0.9; stroke-linejoin: round; }
    .axis-name { fill: var(--ink); fill-opacity: 0.74; font-size: 21px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; }
    .doodle { fill: none; stroke: var(--ink); stroke-opacity: 0.32; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .doodle-fill { fill: var(--ink); fill-opacity: 0.08; stroke: var(--ink); stroke-opacity: 0.32; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  </style>
  <g class="ie-board">
    <rect class="paper" x="4" y="4" width="992" height="682" rx="26" />
    <g data-zone="quick-wins"><rect class="quad" x="56" y="56" width="456" height="280" /></g>
    <g data-zone="big-bets"><rect class="quad" x="512" y="56" width="456" height="280" /></g>
    <g data-zone="fill-ins"><rect class="quad" x="56" y="336" width="456" height="280" /></g>
    <g data-zone="thankless"><rect class="quad" x="512" y="336" width="456" height="280" /></g>
    <path class="axis-line" data-axis="effort" d="M 56 336 L 968 336" />
    <path class="axis-line" data-axis="impact" d="M 512 616 L 512 56" />
    <text class="zone-label" data-text="zone.quick-wins" x="58" y="36">Quick wins</text>
    <text class="zone-label" data-text="zone.big-bets" x="966" y="36" text-anchor="end">Big bets</text>
    <text class="zone-label" data-text="zone.fill-ins" x="58" y="652">Fill-ins</text>
    <text class="zone-label" data-text="zone.thankless" x="966" y="652" text-anchor="end">Thankless</text>
    <text class="axis-word" data-text="axis.effort.low" x="58" y="676" text-anchor="start">Low effort</text>
    <text class="axis-word" data-text="axis.effort.high" x="966" y="676" text-anchor="end">High effort</text>
    <text class="axis-name" data-text="axis.effort.label" x="512" y="676" text-anchor="middle">Effort</text>
    <text class="axis-word" data-text="axis.impact.low" x="30" y="616" text-anchor="start" transform="rotate(-90 30 616)">Low impact</text>
    <text class="axis-word" data-text="axis.impact.high" x="30" y="56" text-anchor="end" transform="rotate(-90 30 56)">High impact</text>
    <text class="axis-name" data-text="axis.impact.label" x="30" y="336" text-anchor="middle" transform="rotate(-90 30 336)">Impact</text>
    <path class="doodle" transform="translate(8 -8)" d="M 80 102 l 14 18 M 94 102 l -14 18" />
    <path class="doodle-fill" transform="translate(-20 40)" d="M 848 56 l 10 20 l 22 3 l -16 15 l 4 22 l -20 -11 l -20 11 l 4 -22 l -16 -15 l 22 -3 z" />
    <path class="doodle" transform="translate(8 36)" d="M 78 538 q 18 -18 36 0 q -18 18 -36 0 M 96 530 v 16" />
    <path class="doodle-fill" transform="translate(-20 20)" d="M 846 548 q 16 -20 34 -4 q 16 18 -10 26 q 22 8 34 -6" />
  </g>
</svg>`;
