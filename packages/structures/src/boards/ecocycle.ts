/**
 * The Ecocycle board (ADR 0040 §4). The structures package is imported by Node tests and the
 * agent peer as well as by Vite, so the SVG lives in a `.ts` module as a template string rather
 * than an `?raw` import: every consumer gets the same verbatim markup.
 *
 * Zones and labels follow the ADR's markup contract: `data-zone` marks the four phases and the
 * two trap spots, labels reference their words with `data-text="zone.<id>"`, and the board's
 * own CSS reads the `--libcon-*` theme properties and the `data-active`/`data-lit`/
 * `data-occupied` state attributes.
 */
export const ECOCYCLE_BOARD_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" role="img" aria-label="The Ecocycle: birth, maturity, creative destruction and renewal">
  <style>
    svg { --ink: var(--libcon-ink, #12141c); --paper: var(--libcon-paper, #eef0f5); --accent: var(--libcon-accent, #ffc21a); font-family: var(--libcon-font, 'Archivo', ui-sans-serif, system-ui, sans-serif); }
    .paper { fill: var(--paper); fill-opacity: 0.45; stroke: var(--ink); stroke-opacity: 0.14; stroke-width: 1.5; }
    .phase { fill: var(--ink); fill-opacity: 0.025; stroke: var(--ink); stroke-opacity: 0.16; stroke-width: 1.5; stroke-dasharray: 2 8; stroke-linecap: round; transition: fill-opacity 180ms ease, stroke-opacity 180ms ease; }
    [data-zone][data-occupied] .phase { fill-opacity: 0.07; stroke-opacity: 0.32; }
    [data-zone][data-active] .phase { fill: var(--accent); fill-opacity: 0.22; stroke: var(--accent); stroke-opacity: 0.8; stroke-dasharray: none; }
    .trap { fill: var(--ink); fill-opacity: 0.035; stroke: var(--ink); stroke-opacity: 0.38; stroke-width: 2; stroke-dasharray: 7 6; stroke-linecap: round; transition: fill-opacity 180ms ease, stroke-opacity 180ms ease, stroke-width 180ms ease; }
    [data-zone][data-occupied] .trap { fill-opacity: 0.12; stroke-opacity: 0.6; }
    [data-zone][data-lit] .trap { fill: var(--accent); fill-opacity: 0.14; stroke: var(--accent); stroke-opacity: 1; stroke-width: 3; }
    [data-zone][data-lit][data-occupied] .trap { fill-opacity: 0.3; stroke-width: 4; stroke-dasharray: none; }
    .orbit { fill: none; stroke: var(--ink); stroke-opacity: 0.62; stroke-width: 4; stroke-linecap: round; stroke-linejoin: round; }
    .sketch { fill: none; stroke: var(--ink); stroke-opacity: 0.18; stroke-width: 1.5; stroke-linecap: round; }
    .doodle { fill: none; stroke: var(--ink); stroke-opacity: 0.36; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .label { fill: var(--ink); fill-opacity: 0.86; font-size: 26px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; paint-order: stroke; stroke: var(--paper); stroke-width: 5px; stroke-opacity: 0.85; stroke-linejoin: round; }
    .trap-label { fill: var(--ink); fill-opacity: 0.78; font-size: 24px; font-weight: 600; letter-spacing: 0.05em; text-transform: uppercase; paint-order: stroke; stroke: var(--paper); stroke-width: 5px; stroke-opacity: 0.85; stroke-linejoin: round; }
  </style>
  <rect class="paper" x="4" y="4" width="792" height="492" rx="28" />
  <g data-zone="renewal"><rect class="phase" x="0" y="0" width="400" height="250" /></g>
  <g data-zone="maturity"><rect class="phase" x="400" y="0" width="400" height="250" /></g>
  <g data-zone="creative-destruction"><rect class="phase" x="400" y="250" width="400" height="250" /></g>
  <g data-zone="birth"><rect class="phase" x="0" y="250" width="400" height="250" /></g>
  <g data-zone="rigidity-trap" data-zone-role="spot"><ellipse class="trap" cx="732" cy="250" rx="60" ry="100" /></g>
  <g data-zone="scarcity-trap" data-zone-role="spot"><ellipse class="trap" cx="68" cy="250" rx="60" ry="100" /></g>
  <path class="orbit" d="M 400 250 C 492 46 654 42 748 250 C 654 458 492 454 400 250 C 308 46 146 42 52 250 C 146 454 308 458 400 250" />
  <path class="sketch" d="M 405 255 C 496 52 658 48 752 255 C 658 464 496 460 405 255 C 312 52 150 48 56 255 C 150 464 312 460 405 255" />
  <path class="doodle" d="M 64 54 l 12 12 M 76 54 l -12 12 M 70 46 v 28 M 56 60 h 28" />
  <path class="doodle" d="M 720 54 h 30 M 720 66 h 30 M 720 78 h 22" />
  <path class="doodle" d="M 60 448 v -26 M 60 432 q -14 -6 -18 -20 q 14 2 18 20 M 60 438 q 14 -8 20 -22 q -16 2 -20 22" />
  <path class="doodle" d="M 720 414 q 12 -14 24 0 q 8 12 -6 18 q -12 4 -14 -8" />
  <text class="label" data-text="zone.renewal" x="200" y="48" text-anchor="middle">Renewal</text>
  <text class="label" data-text="zone.maturity" x="600" y="48" text-anchor="middle">Maturity</text>
  <text class="label" data-text="zone.creative-destruction" x="600" y="472" text-anchor="middle">Creative destruction</text>
  <text class="label" data-text="zone.birth" x="200" y="472" text-anchor="middle">Birth</text>
  <text class="trap-label" data-text="zone.rigidity-trap" x="652" y="132" text-anchor="end">Rigidity trap</text>
  <text class="trap-label" data-text="zone.scarcity-trap" x="148" y="132" text-anchor="start">Scarcity trap</text>
</svg>`;
