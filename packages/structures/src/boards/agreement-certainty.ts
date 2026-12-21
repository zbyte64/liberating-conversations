/**
 * The Agreement & Certainty board (ADR 0040 §4). Four nested L-shaped bands run out from the
 * bottom-left corner (close to certainty and close to agreement): simple, complicated, complex
 * and chaotic. Each band is its own filled path so a drop lands in exactly one region.
 *
 * The SVG lives in a `.ts` module as a template string so Node tests, the agent peer and Vite
 * all receive the same verbatim markup. Labels reference the definition with `data-text`;
 * state styling reads the `--libcon-*` theme properties and the zone state attributes.
 */
export const AGREEMENT_CERTAINTY_BOARD_SVG = `<svg xmlns="http://www.w3.org/2000/svg" class="agreement-board" viewBox="0 0 800 500" role="img" aria-label="The Agreement &amp; Certainty matrix: simple, complicated, complex and chaotic">
  <style>
    .agreement-board { --ink: var(--libcon-ink, #12141c); --paper: var(--libcon-paper, #eef0f5); --accent: var(--libcon-accent, #ffc21a); font-family: var(--libcon-font, 'Archivo', ui-sans-serif, system-ui, sans-serif); }
    .paper { fill: var(--paper); fill-opacity: 0.5; stroke: var(--ink); stroke-opacity: 0.14; stroke-width: 1.5; }
    .band { fill: var(--ink); fill-opacity: 0.025; stroke: var(--ink); stroke-opacity: 0.24; stroke-width: 2; stroke-linejoin: round; pointer-events: all; transition: fill-opacity 180ms ease, stroke-opacity 180ms ease; }
    [data-zone][data-occupied] .band { fill-opacity: 0.07; stroke-opacity: 0.4; }
    [data-zone][data-active] .band { fill: var(--accent); fill-opacity: 0.2; stroke: var(--accent); stroke-opacity: 0.85; }
    [data-zone][data-lit] .band { fill: var(--accent); fill-opacity: 0.12; stroke: var(--accent); stroke-opacity: 0.8; }
    .sketch { fill: none; stroke: var(--ink); stroke-opacity: 0.16; stroke-width: 1.5; stroke-linecap: round; }
    .axis-line { fill: none; stroke: var(--ink); stroke-opacity: 0.42; stroke-width: 2; stroke-linecap: round; }
    .doodle { fill: none; stroke: var(--ink); stroke-opacity: 0.38; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .zone-label { fill: var(--ink); fill-opacity: 0.78; font-size: 22px; font-weight: 700; letter-spacing: 0.13em; text-transform: uppercase; paint-order: stroke; stroke: var(--paper); stroke-width: 5px; stroke-opacity: 0.85; stroke-linejoin: round; }
    .axis-label { fill: var(--ink); fill-opacity: 0.6; font-size: 14px; font-weight: 600; letter-spacing: 0.1em; text-transform: uppercase; paint-order: stroke; stroke: var(--paper); stroke-width: 4px; stroke-opacity: 0.85; stroke-linejoin: round; }
    .axis-end { fill: var(--ink); fill-opacity: 0.7; font-size: 14px; font-weight: 500; paint-order: stroke; stroke: var(--paper); stroke-width: 4px; stroke-opacity: 0.85; stroke-linejoin: round; }
  </style>
  <rect class="paper" x="4" y="4" width="792" height="492" rx="26" />
  <g data-zone="chaotic">
    <path class="band" fill-rule="evenodd" d="M 0 0 H 800 V 500 H 0 Z M 0 100 H 640 V 500 H 0 Z" />
  </g>
  <g data-zone="complex">
    <path class="band" fill-rule="evenodd" d="M 0 100 H 640 V 500 H 0 Z M 0 225 H 440 V 500 H 0 Z" />
  </g>
  <g data-zone="complicated">
    <path class="band" fill-rule="evenodd" d="M 0 225 H 440 V 500 H 0 Z M 0 350 H 240 V 500 H 0 Z" />
  </g>
  <g data-zone="simple">
    <rect class="band" x="0" y="350" width="240" height="150" />
  </g>
  <path class="sketch" d="M 4 344 C 80 342 160 347 236 344 M 244 348 C 242 400 243 450 240 496" />
  <path class="sketch" d="M 4 220 C 150 223 300 218 436 222 M 444 226 C 441 320 443 410 440 496" />
  <path class="sketch" d="M 4 96 C 210 99 430 94 636 98 M 644 102 C 641 240 643 370 640 496" />
  <path class="axis-line" data-axis="x" d="M 10 496 L 790 496" />
  <path class="axis-line" data-axis="y" d="M 6 490 L 6 10" />
  <path class="doodle" d="M 790 496 l -14 -6 l 0 12 Z M 6 10 l -6 14 l 12 0 Z" />
  <path class="doodle" d="M 204 460 l 8 8 M 212 460 l -8 8 M 208 452 v 24 M 196 464 h 24" />
  <path class="doodle" d="M 748 130 q 10 -14 20 0 q -10 14 -20 0 Z M 754 130 l 8 0" />
  <path class="doodle" d="M 660 170 q 12 -16 24 0 q 8 12 -6 18 q -12 4 -14 -8" />
  <path class="doodle" d="M 336 410 l 6 12 l 12 -8 l -10 12 l 12 6" />
  <text class="zone-label" data-text="zone.simple" x="132" y="418" text-anchor="middle">Simple</text>
  <text class="zone-label" data-text="zone.complicated" x="330" y="304" text-anchor="middle">Complicated</text>
  <text class="zone-label" data-text="zone.complex" x="530" y="178" text-anchor="middle">Complex</text>
  <text class="zone-label" data-text="zone.chaotic" x="704" y="58" text-anchor="middle">Chaotic</text>
  <text class="axis-end" data-text="axis.y.high" x="18" y="32" text-anchor="start">↑ Far from agreement</text>
  <text class="axis-label" data-text="axis.y.label" x="30" y="286" text-anchor="middle" transform="rotate(-90 30 286)">Agreement</text>
  <text class="axis-end" data-text="axis.y.low" x="18" y="454" text-anchor="start">Close to agreement</text>
  <text class="axis-end" data-text="axis.x.low" x="18" y="480" text-anchor="start">Close to certainty</text>
  <text class="axis-label" data-text="axis.x.label" x="380" y="480" text-anchor="middle">Certainty</text>
  <text class="axis-end" data-text="axis.x.high" x="654" y="480" text-anchor="start">Far from certainty →</text>
</svg>`;
