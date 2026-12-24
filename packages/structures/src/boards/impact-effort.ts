/**
 * The Impact & Effort board (ADR 0040 §4–§6). A two-axis plane: effort runs left to right and
 * impact runs bottom to top, with the four named quadrants as zones. The markup carries only
 * references (`data-text`) for the words the definition declares; the axes are paths so the
 * placement surface can read a drop from each axis and place a dot back on the board.
 */
export const IMPACT_EFFORT_BOARD_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 625" role="img" aria-label="The impact and effort map">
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
    <rect class="paper" x="4" y="4" width="992" height="617" rx="26" />
    <g data-zone="quick-wins"><rect class="quad" x="36" y="32" width="464" height="280.5" /></g>
    <g data-zone="big-bets"><rect class="quad" x="500" y="32" width="464" height="280.5" /></g>
    <g data-zone="fill-ins"><rect class="quad" x="36" y="312.5" width="464" height="280.5" /></g>
    <g data-zone="thankless"><rect class="quad" x="500" y="312.5" width="464" height="280.5" /></g>
    <path class="axis-line" data-axis="effort" d="M 36 312.5 L 964 312.5" />
    <path class="axis-line" data-axis="impact" d="M 500 593 L 500 32" />
    <text class="zone-label" data-text="zone.quick-wins" x="56" y="68">Quick wins</text>
    <text class="zone-label" data-text="zone.big-bets" x="944" y="68" text-anchor="end">Big bets</text>
    <text class="zone-label" data-text="zone.fill-ins" x="56" y="580">Fill-ins</text>
    <text class="zone-label" data-text="zone.thankless" x="944" y="580" text-anchor="end">Thankless</text>
  <text class="axis-word" data-text="axis.effort.low" x="44" y="348" text-anchor="start">Low effort</text>
  <text class="axis-word" data-text="axis.effort.high" x="956" y="348" text-anchor="end">High effort</text>
  <text class="axis-word" data-text="axis.impact.low" x="500" y="614" text-anchor="middle">Low impact</text>
  <text class="axis-word" data-text="axis.impact.high" x="500" y="38" text-anchor="middle">High impact</text>
  <text class="axis-name" data-text="axis.effort.label" x="520" y="386" text-anchor="start">Effort</text>
  <text class="axis-name" data-text="axis.impact.label" x="20" y="312.5" text-anchor="middle" transform="rotate(-90 20 312.5)">Impact</text>
    <path class="doodle" d="M 80 102 l 14 18 M 94 102 l -14 18" />
    <path class="doodle-fill" transform="translate(-60 70)" d="M 848 56 l 10 20 l 22 3 l -16 15 l 4 22 l -20 -11 l -20 11 l 4 -22 l -16 -15 l 22 -3 z" />
    <path class="doodle" d="M 78 538 q 18 -18 36 0 q -18 18 -36 0 M 96 530 v 16" />
    <path class="doodle-fill" transform="translate(-70 -60)" d="M 846 548 q 16 -20 34 -4 q 16 18 -10 26 q 22 8 34 -6" />
  </g>
</svg>`;
