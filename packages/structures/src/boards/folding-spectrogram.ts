/**
 * The Folding Spectrogram board (ADR 0040 §4): one hand-drawn line for a room to take its place
 * on, with a fold marked at the middle. The words come from the definition through `data-text`
 * (`axis.stance.low`, `axis.stance.label`, `axis.stance.high`), and the path is the `data-axis`
 * whose start is 0 (strongly disagree) and end is 1 (strongly agree).
 */
export const FOLDING_SPECTROGRAM_BOARD_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 300" role="img" aria-label="A line from strongly disagree to strongly agree, folding at the middle" class="spectrum-board">
  <style>
    .spectrum-board { --ink: var(--libcon-ink, #12141c); --paper: var(--libcon-paper, #eef0f5); --accent: var(--libcon-accent, #ffc21a); font-family: var(--libcon-font, 'Archivo', ui-sans-serif, system-ui, sans-serif); }
    .paper { fill: var(--paper); fill-opacity: 0.42; stroke: var(--ink); stroke-opacity: 0.14; stroke-width: 1.5; }
    .line { fill: none; stroke: var(--ink); stroke-opacity: 0.82; stroke-width: 5; stroke-linecap: round; }
    .tick { fill: none; stroke: var(--ink); stroke-opacity: 0.34; stroke-width: 2; stroke-linecap: round; }
    .fold { fill: none; stroke: var(--ink); stroke-opacity: 0.28; stroke-width: 2; stroke-dasharray: 5 7; stroke-linecap: round; }
    .arc { fill: none; stroke: var(--accent); stroke-opacity: 0.82; stroke-width: 3; stroke-linecap: round; stroke-dasharray: 2 9; }
    .doodle { fill: none; stroke: var(--ink); stroke-opacity: 0.32; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .end-word { fill: var(--ink); fill-opacity: 0.86; font-size: 22px; font-weight: 700; }
    .axis-title { fill: var(--ink); fill-opacity: 0.52; font-size: 13px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; }
    .fold-label { fill: var(--ink); fill-opacity: 0.42; font-size: 12px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; }
  </style>
  <rect class="paper" x="4" y="4" width="792" height="292" rx="26" />
  <path class="arc" d="M 58 206 C 160 238 320 244 400 236 C 500 226 642 228 744 200" />
  <path class="line" data-axis="stance" d="M 40 186 L 760 186" />
  <path class="tick" d="M 40 170 v 32 M 220 174 v 24 M 400 166 v 40 M 580 174 v 24 M 760 170 v 32" />
  <path class="fold" d="M 400 134 v 98" />
  <path class="doodle" d="M 392 126 l 8 -10 l 8 10 M 400 116 v 18" />
  <path class="doodle" d="M 70 244 q 14 -8 28 0 t 28 0 M 674 244 q 14 -8 28 0 t 28 0" />
  <text class="end-word" data-text="axis.stance.low" x="40" y="66" text-anchor="start">Strongly disagree</text>
  <text class="axis-title" data-text="axis.stance.label" x="400" y="66" text-anchor="middle">Where I stand</text>
  <text class="end-word" data-text="axis.stance.high" x="760" y="66" text-anchor="end">Strongly agree</text>
  <text class="fold-label" x="400" y="120" text-anchor="middle">the fold</text>
  <circle cx="40" cy="186" r="7" fill="var(--ink)" fill-opacity="0.72" />
  <circle cx="760" cy="186" r="7" fill="var(--ink)" fill-opacity="0.72" />
  <circle cx="400" cy="186" r="5" fill="var(--accent)" />
</svg>`;
