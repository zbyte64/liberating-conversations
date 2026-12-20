/**
 * The Generative Relationships STAR board (ADR 0040 §4): a four-armed compass where 0 is the
 * centre and 1 is the rim. The four `data-axis` lines run out from the centre; the arm labels and
 * the scale words come from the definition through `data-text` (`axis.<id>.label`, `.low`, `.high`).
 */
export const GENERATIVE_RELATIONSHIPS_STAR_BOARD_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600" role="img" aria-label="A four-pointed STAR compass: separateness, tuning, action and reason to work together" class="star-board">
  <style>
    .star-board { --ink: var(--libcon-ink, #12141c); --paper: var(--libcon-paper, #eef0f5); --accent: var(--libcon-accent, #ffc21a); font-family: var(--libcon-font, 'Archivo', ui-sans-serif, system-ui, sans-serif); }
    .paper { fill: var(--paper); fill-opacity: 0.38; stroke: var(--ink); stroke-opacity: 0.14; stroke-width: 1.5; }
    .rim { fill: none; stroke: var(--ink); stroke-opacity: 0.34; stroke-width: 2.5; stroke-dasharray: 8 8; stroke-linecap: round; }
    .sketch { fill: none; stroke: var(--ink); stroke-opacity: 0.12; stroke-width: 1.5; stroke-linecap: round; }
    .axis { fill: none; stroke: var(--ink); stroke-opacity: 0.78; stroke-width: 4; stroke-linecap: round; }
    .mark { fill: none; stroke: var(--accent); stroke-opacity: 0.82; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
    .doodle { fill: none; stroke: var(--ink); stroke-opacity: 0.32; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .compass-label { fill: var(--ink); fill-opacity: 0.86; font-size: 20px; font-weight: 700; letter-spacing: 0.04em; }
    .compass-label.long { font-size: 16px; }
    .scale-word { fill: var(--ink); fill-opacity: 0.4; font-size: 11px; font-weight: 600; letter-spacing: 0.04em; }
  </style>
  <rect class="paper" x="4" y="4" width="592" height="592" rx="42" />
  <circle class="rim" cx="300" cy="300" r="195" />
  <circle class="rim" cx="300" cy="300" r="98" stroke-dasharray="4 10" />
  <path class="sketch" d="M 302 302 C 496 300 498 304 302 498 C 100 500 102 496 302 302 Z" />
  <circle class="mark" cx="300" cy="300" r="8" />
  <path class="doodle" d="M 526 72 l 12 12 M 538 72 l -12 12 M 532 64 v 28 M 518 78 h 28" />
  <path class="doodle" d="M 72 520 q 12 -14 24 0 q 8 12 -6 18 q -12 4 -14 -8" />
  <line class="axis" data-axis="separateness" x1="300" y1="300" x2="300" y2="105" />
  <line class="axis" data-axis="tuning" x1="300" y1="300" x2="495" y2="300" />
  <line class="axis" data-axis="action" x1="300" y1="300" x2="300" y2="495" />
  <line class="axis" data-axis="reason" x1="300" y1="300" x2="105" y2="300" />
  <path class="mark" d="M 292 122 l 8 -14 l 8 14 M 478 292 l 14 8 l -14 8 M 308 478 l -8 14 l -8 -14 M 122 308 l -14 -8 l 14 -8" />
  <text class="scale-word" data-text="axis.separateness.low" x="310" y="242" text-anchor="start">Not at all</text>
  <text class="scale-word" data-text="axis.separateness.high" x="310" y="152" text-anchor="start">Fully</text>
  <text class="scale-word" data-text="axis.tuning.low" x="362" y="294" text-anchor="middle">Not at all</text>
  <text class="scale-word" data-text="axis.tuning.high" x="452" y="294" text-anchor="middle">Fully</text>
  <text class="scale-word" data-text="axis.action.low" x="290" y="362" text-anchor="end">Not at all</text>
  <text class="scale-word" data-text="axis.action.high" x="290" y="452" text-anchor="end">Fully</text>
  <text class="scale-word" data-text="axis.reason.low" x="238" y="294" text-anchor="middle">Not at all</text>
  <text class="scale-word" data-text="axis.reason.high" x="148" y="294" text-anchor="middle">Fully</text>
  <text class="compass-label" data-text="axis.separateness.label" x="300" y="68" text-anchor="middle">Separateness</text>
  <text class="compass-label" data-text="axis.tuning.label" x="526" y="307" text-anchor="start">Tuning</text>
  <text class="compass-label" data-text="axis.action.label" x="300" y="566" text-anchor="middle">Action</text>
  <text class="compass-label long" data-text="axis.reason.label" x="24" y="566" text-anchor="start">Reason to work together</text>
</svg>`;
