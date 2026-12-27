/**
 * The Generative Relationships STAR board (ADR 0040 §4): a four-armed compass where 0 is the
 * centre and 1 is the rim. The four `data-axis` lines run out from the centre; the arm labels and
 * the scale words come from the definition through `data-text` (`axis.<id>.label`, `.low`, `.high`).
 *
 * The compass centre sits a little right of the sheet's centre (330 of 600) so the long left
 * label ("Reason to work together", wrapped at its newline by `applyBoardText`) has room to
 * mirror the right label "Tuning" without touching the rim or the sheet edge. Each arm's scale
 * words sit on their own side of the axis, clear of the lines, the arrows and each other.
 */
export const GENERATIVE_RELATIONSHIPS_STAR_BOARD_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600" role="img" aria-label="A four-pointed STAR compass: separateness, tuning, action and reason to work together" class="star-board">
  <style>
    .star-board { --ink: var(--libcon-ink, #12141c); --paper: var(--libcon-paper, #eef0f5); font-family: var(--libcon-font, 'Archivo', ui-sans-serif, system-ui, sans-serif); }
    .paper { fill: var(--paper); fill-opacity: 0.38; stroke: var(--ink); stroke-opacity: 0.14; stroke-width: 1.5; }
    .rim { fill: none; stroke: var(--ink); stroke-opacity: 0.34; stroke-width: 2.5; stroke-dasharray: 8 8; stroke-linecap: round; }
    .sketch { fill: none; stroke: var(--ink); stroke-opacity: 0.12; stroke-width: 1.5; stroke-linecap: round; }
    .axis { fill: none; stroke: var(--ink); stroke-opacity: 0.78; stroke-width: 4; stroke-linecap: round; }
    .mark { fill: none; stroke: var(--ink); stroke-opacity: 0.6; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
    .doodle { fill: none; stroke: var(--ink); stroke-opacity: 0.32; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .compass-label { fill: var(--ink); fill-opacity: 0.86; font-size: 22px; font-weight: 700; letter-spacing: 0.04em; }
    .compass-label.long { font-size: 21px; }
    .scale-word { fill: var(--ink); fill-opacity: 0.72; font-size: 21px; font-weight: 600; letter-spacing: 0.02em; }
  </style>
  <rect class="paper" x="4" y="4" width="592" height="592" rx="42" />
  <circle class="rim" cx="330" cy="300" r="152" />
  <circle class="rim" cx="330" cy="300" r="76" stroke-dasharray="4 10" />
  <circle cx="330" cy="300" r="7" fill="var(--ink)" fill-opacity="0.72" />
  <path class="doodle" d="M 526 72 l 12 12 M 538 72 l -12 12 M 532 64 v 28 M 518 78 h 28" />
  <path class="doodle" d="M 72 520 q 12 -14 24 0 q 8 12 -6 18 q -12 4 -14 -8" />
  <line class="axis" data-axis="separateness" x1="330" y1="300" x2="330" y2="148" />
  <line class="axis" data-axis="tuning" x1="330" y1="300" x2="482" y2="300" />
  <line class="axis" data-axis="action" x1="330" y1="300" x2="330" y2="452" />
  <line class="axis" data-axis="reason" x1="330" y1="300" x2="178" y2="300" />
  <path class="mark" d="M 322 162 l 8 -14 l 8 14 M 468 292 l 14 8 l -14 8 M 338 438 l -8 14 l -8 -14 M 192 308 l -14 -8 l 14 -8" />
  <text class="scale-word" data-text="axis.separateness.low" x="310" y="241" text-anchor="end">Not at all</text>
  <text class="scale-word" data-text="axis.separateness.high" x="310" y="189" text-anchor="end">Fully</text>
  <text class="scale-word" data-text="axis.tuning.low" x="392" y="270" text-anchor="middle">Not at all</text>
  <text class="scale-word" data-text="axis.tuning.high" x="448" y="342" text-anchor="middle">Fully</text>
  <text class="scale-word" data-text="axis.action.low" x="348" y="378" text-anchor="start">Not at all</text>
  <text class="scale-word" data-text="axis.action.high" x="348" y="424" text-anchor="start">Fully</text>
  <text class="scale-word" data-text="axis.reason.low" x="274" y="340" text-anchor="middle">Not at all</text>
  <text class="scale-word" data-text="axis.reason.high" x="214" y="274" text-anchor="middle">Fully</text>
  <text class="compass-label" data-text="axis.separateness.label" x="330" y="96" text-anchor="middle">Separateness</text>
  <text class="compass-label" data-text="axis.tuning.label" x="508" y="307" text-anchor="start">Tuning</text>
  <text class="compass-label" data-text="axis.action.label" x="330" y="524" text-anchor="middle">Action</text>
  <text class="compass-label long" data-text="axis.reason.label" x="156" y="294" text-anchor="end">Reason to <tspan x="156" dy="1.15em">work together</tspan></text>
</svg>`;
