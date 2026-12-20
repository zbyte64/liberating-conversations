/**
 * The Critical Uncertainties scenario matrix board (ADR 0040 §4): a two-by-two plane whose
 * quadrants are the four futures and whose meeting point is the robust spot. The two axis
 * titles are slots filled from the room's dots (ADR 0040 §6), so the board never bakes in a
 * word the definition or the run supplies.
 *
 * `data-axis` marks the two lines for geometry; the zone rectangles tile the plane so a drop
 * records which future a card belongs to, and the centre spot overlays them.
 */
export const CRITICAL_UNCERTAINTIES_BOARD_SVG = `<svg xmlns="http://www.w3.org/2000/svg" class="matrix-board" viewBox="0 0 800 500" role="img" aria-label="The scenario matrix: four quadrants around a robust centre">
  <style>
    .matrix-board { --ink: var(--libcon-ink, #12141c); --paper: var(--libcon-paper, #eef0f5); --accent: var(--libcon-accent, #ffc21a); font-family: var(--libcon-font, 'Archivo', ui-sans-serif, system-ui, sans-serif); }
    .paper { fill: var(--paper); fill-opacity: 0.5; stroke: var(--ink); stroke-opacity: 0.14; stroke-width: 1.5; }
    .quadrant { fill: var(--ink); fill-opacity: 0.015; stroke: none; pointer-events: all; transition: fill-opacity 180ms ease; }
    [data-zone][data-occupied] .quadrant { fill-opacity: 0.06; }
    [data-zone][data-active] .quadrant { fill: var(--accent); fill-opacity: 0.18; }
    [data-zone][data-lit] .quadrant { fill: var(--accent); fill-opacity: 0.1; }
    .spot { fill: var(--accent); fill-opacity: 0.09; stroke: var(--ink); stroke-opacity: 0.42; stroke-width: 2; stroke-dasharray: 7 6; stroke-linecap: round; pointer-events: all; transition: fill-opacity 180ms ease, stroke-opacity 180ms ease, stroke-width 180ms ease; }
    [data-zone][data-occupied] .spot { fill-opacity: 0.16; stroke-opacity: 0.58; }
    [data-zone][data-active] .spot { fill: var(--accent); fill-opacity: 0.26; stroke: var(--ink); stroke-opacity: 0.8; stroke-width: 3; stroke-dasharray: none; }
    [data-zone][data-lit] .spot { fill: var(--accent); fill-opacity: 0.24; stroke: var(--ink); stroke-opacity: 1; stroke-width: 3; stroke-dasharray: none; }
    [data-zone][data-lit][data-occupied] .spot, [data-zone][data-active][data-occupied] .spot { fill-opacity: 0.4; stroke-width: 4; }
    .axes { fill: none; stroke: var(--ink); stroke-opacity: 0.58; stroke-width: 3; stroke-linecap: round; }
    .axis-sketch { fill: none; stroke: var(--ink); stroke-opacity: 0.16; stroke-width: 1.5; stroke-linecap: round; }
    .doodle { fill: none; stroke: var(--ink); stroke-opacity: 0.36; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .zone-label { fill: var(--ink); fill-opacity: 0.74; font-size: 18px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; paint-order: stroke; stroke: var(--paper); stroke-width: 5px; stroke-opacity: 0.85; stroke-linejoin: round; }
    .spot-label { fill: var(--ink); fill-opacity: 0.64; font-size: 15px; font-weight: 600; letter-spacing: 0.09em; text-transform: uppercase; paint-order: stroke; stroke: var(--paper); stroke-width: 4px; stroke-opacity: 0.85; stroke-linejoin: round; }
    .axis-title { fill: var(--ink); fill-opacity: 0.82; font-size: 19px; font-weight: 700; letter-spacing: 0.03em; paint-order: stroke; stroke: var(--paper); stroke-width: 5px; stroke-opacity: 0.85; stroke-linejoin: round; }
  </style>
  <rect class="paper" x="4" y="4" width="792" height="492" rx="26" />
  <g data-zone="top-left"><rect class="quadrant" x="0" y="0" width="400" height="250" /></g>
  <g data-zone="top-right"><rect class="quadrant" x="400" y="0" width="400" height="250" /></g>
  <g data-zone="bottom-left"><rect class="quadrant" x="0" y="250" width="400" height="250" /></g>
  <g data-zone="bottom-right"><rect class="quadrant" x="400" y="250" width="400" height="250" /></g>
  <g data-zone="robust" data-zone-role="spot"><circle class="spot" cx="400" cy="250" r="88" /></g>
  <path class="axes" data-axis="x" d="M 24 250 C 250 247 550 253 776 250" />
  <path class="axes" data-axis="y" d="M 400 26 C 397 170 403 330 400 476" />
  <path class="axis-sketch" d="M 24 255 C 250 252 550 258 776 255 M 405 26 C 402 170 408 330 405 476" />
  <path class="doodle" d="M 64 292 l 8 10 l 14 -18 M 86 302 l 10 -8" />
  <path class="doodle" d="M 716 296 q 12 -16 24 0 q -12 16 -24 0 Z" />
  <path class="doodle" d="M 62 208 q 12 -16 24 0 q 8 12 -6 18" />
  <path class="doodle" d="M 718 198 l 8 10 l 14 -18" />
  <text class="zone-label" data-text="zone.top-left" x="28" y="44" text-anchor="start">Quadrant A</text>
  <text class="zone-label" data-text="zone.top-right" x="772" y="44" text-anchor="end">Quadrant B</text>
  <text class="zone-label" data-text="zone.bottom-left" x="28" y="474" text-anchor="start">Quadrant C</text>
  <text class="zone-label" data-text="zone.bottom-right" x="772" y="474" text-anchor="end">Quadrant D</text>
  <text class="spot-label" data-text="zone.robust" x="400" y="152" text-anchor="middle">Robust</text>
  <text class="axis-title" data-text="slot.x-title" x="776" y="282" text-anchor="end">First axis</text>
  <text class="axis-title" data-text="slot.y-title" x="414" y="42" text-anchor="start">Second axis</text>
</svg>`;
