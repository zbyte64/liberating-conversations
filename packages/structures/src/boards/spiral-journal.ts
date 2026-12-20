/**
 * The Spiral Journal board (ADR 0040 §4): a sheet folded into four quarters with a tight
 * outward spiral drawn from the centre. The four quarters are zones in the declaration order
 * the prompts fill them: protect, resist, invent and let go.
 *
 * The spiral is generated once here from an Archimedean curve and baked into the markup, so the
 * board is ordinary SVG stored in the definition. Labels reference `zone.<id>` via `data-text`.
 */
const SPIRAL_PATH = ((): string => {
  const turns = 4;
  const steps = 120;
  const points: string[] = [];
  for (let index = 0; index <= steps; index += 1) {
    const t = (index / steps) * turns * Math.PI * 2;
    const radius = 14 + (211 * index) / steps;
    const x = 400 + radius * Math.cos(t);
    const y = 250 + radius * Math.sin(t);
    points.push(`${index === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return points.join(' ');
})();

function spiralBoard(labelled: boolean): string {
  const zone = (id: string): string => (labelled ? ` data-zone="${id}"` : '');
  const ref = (id: string): string => (labelled ? ` data-text="zone.${id}"` : '');
  return `<svg xmlns="http://www.w3.org/2000/svg" class="spiral-board" viewBox="0 0 800 500" role="img" aria-label="The Spiral Journal: four quarters around a spiral of what you keep">
  <style>
    .spiral-board { --ink: var(--libcon-ink, #12141c); --paper: var(--libcon-paper, #eef0f5); --accent: var(--libcon-accent, #ffc21a); font-family: var(--libcon-font, 'Archivo', ui-sans-serif, system-ui, sans-serif); }
    .paper { fill: var(--paper); fill-opacity: 0.55; stroke: var(--ink); stroke-opacity: 0.16; stroke-width: 1.5; }
    .quarter { fill: var(--ink); fill-opacity: 0.012; stroke: var(--ink); stroke-opacity: 0.18; stroke-width: 1.5; stroke-dasharray: 2 7; stroke-linecap: round; pointer-events: all; transition: fill-opacity 180ms ease, stroke-opacity 180ms ease; }
    [data-zone][data-occupied] .quarter { fill-opacity: 0.06; stroke-opacity: 0.34; }
    [data-zone][data-active] .quarter { fill: var(--accent); fill-opacity: 0.18; stroke: var(--accent); stroke-opacity: 0.8; stroke-dasharray: none; }
    [data-zone][data-lit] .quarter { fill: var(--accent); fill-opacity: 0.12; stroke: var(--accent); stroke-opacity: 1; stroke-width: 2.5; }
    .fold { fill: none; stroke: var(--ink); stroke-opacity: 0.34; stroke-width: 2; stroke-linecap: round; }
    .fold-sketch { fill: none; stroke: var(--ink); stroke-opacity: 0.12; stroke-width: 1.5; stroke-linecap: round; }
    .spiral-echo { fill: none; stroke: var(--ink); stroke-opacity: 0.16; stroke-width: 1.5; stroke-linecap: round; }
    .spiral { fill: none; stroke: var(--ink); stroke-opacity: 0.64; stroke-width: 4; stroke-linecap: round; stroke-linejoin: round; stroke-dasharray: 1; stroke-dashoffset: 1; animation: spiral-draw 1200ms cubic-bezier(0.22, 1, 0.36, 1) forwards; }
    @keyframes spiral-draw { to { stroke-dashoffset: 0; } }
    @media (prefers-reduced-motion: reduce) { .spiral { animation: none; stroke-dashoffset: 0; } }
    .centre { fill: var(--ink); fill-opacity: 0.62; }
    .doodle { fill: none; stroke: var(--ink); stroke-opacity: 0.36; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .zone-label { fill: var(--ink); fill-opacity: 0.78; font-size: 22px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; paint-order: stroke; stroke: var(--paper); stroke-width: 5px; stroke-opacity: 0.85; stroke-linejoin: round; }
  </style>
  <rect class="paper" x="4" y="4" width="792" height="492" rx="26" />
  <g${zone('top-left')}><rect class="quarter" x="0" y="0" width="400" height="250" /></g>
  <g${zone('top-right')}><rect class="quarter" x="400" y="0" width="400" height="250" /></g>
  <g${zone('bottom-right')}><rect class="quarter" x="400" y="250" width="400" height="250" /></g>
  <g${zone('bottom-left')}><rect class="quarter" x="0" y="250" width="400" height="250" /></g>
  <path class="fold" d="M 400 18 C 403 160 397 340 400 482" />
  <path class="fold" d="M 18 250 C 160 247 340 253 782 250" />
  <path class="fold-sketch" d="M 396 22 C 391 180 399 320 394 478 M 22 246 C 180 251 330 245 778 248" />
  <path class="spiral-echo" d="${SPIRAL_PATH}" transform="rotate(3 400 250)" />
  <path class="spiral" pathLength="1" d="${SPIRAL_PATH}" />
  <circle class="centre" cx="400" cy="250" r="4" />
  <path class="doodle" d="M 66 42 q 12 -16 24 0 q -12 16 -24 0 Z M 78 34 v 16" />
  <path class="doodle" d="M 710 44 l 8 10 l 14 -18 M 736 54 l 12 -8" />
  <path class="doodle" d="M 62 458 q 14 -12 22 2 q -6 12 -18 8" />
  <path class="doodle" d="M 716 452 l 10 14 l 10 -14 M 726 466 v -14" />
  <text class="zone-label"${ref('top-left')} x="200" y="48" text-anchor="middle">Protect</text>
  <text class="zone-label"${ref('top-right')} x="600" y="48" text-anchor="middle">Resist</text>
  <text class="zone-label"${ref('bottom-right')} x="600" y="470" text-anchor="middle">Invent</text>
  <text class="zone-label"${ref('bottom-left')} x="200" y="470" text-anchor="middle">Let go</text>
</svg>`;
}

/** The journal board whose labels resolve from the step's notes zones. */
export const SPIRAL_JOURNAL_BOARD_SVG = spiralBoard(true);

/** The drawing page: the same spiral and quarters, with plain decorative labels and no zones. */
export const SPIRAL_PAGE_BOARD_SVG = spiralBoard(false);
