/**
 * The Lean Coffee lanes board (ADR 0040 §4, §8). Three hand-drawn lanes the topic queue
 * stacks its cards over; the lane words come from the `topics` notes artifact's declared
 * zones through `data-text`, and the board's own CSS reads the `--libcon-*` theme properties
 * and the `data-active`/`data-occupied` state attributes.
 */
export const LEAN_COFFEE_BOARD_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 520" role="img" aria-label="Lean Coffee lanes: to discuss, discussing and discussed">
  <style>
    .paper { fill: var(--libcon-paper, #eef0f5); fill-opacity: 0.4; stroke: var(--libcon-ink, #12141c); stroke-opacity: 0.14; stroke-width: 1.5; }
    .lane { fill: var(--libcon-ink, #12141c); fill-opacity: 0.03; stroke: var(--libcon-ink, #12141c); stroke-opacity: 0.18; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; stroke-dasharray: 2 9; transition: fill-opacity 180ms ease, stroke-opacity 180ms ease, stroke-width 180ms ease; }
    .sketch { fill: none; stroke: var(--libcon-ink, #12141c); stroke-opacity: 0.28; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .lane-title { fill: var(--libcon-ink, #12141c); fill-opacity: 0.82; font-family: var(--libcon-font, 'Archivo', ui-sans-serif, system-ui, sans-serif); font-size: 20px; font-weight: 800; letter-spacing: 0.14em; text-transform: uppercase; }
    .lane-prompt { fill: var(--libcon-ink, #12141c); fill-opacity: 0.62; font-family: var(--libcon-font, 'Archivo', ui-sans-serif, system-ui, sans-serif); font-size: 12.5px; font-weight: 500; }
    .doodle { fill: none; stroke: var(--libcon-ink, #12141c); stroke-opacity: 0.2; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .arrow { fill: none; stroke: var(--libcon-ink, #12141c); stroke-opacity: 0.5; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; }
    [data-zone][data-occupied] .lane { fill-opacity: 0.07; stroke-opacity: 0.36; stroke-dasharray: none; }
    [data-zone][data-occupied] .sketch { stroke-opacity: 0.42; }
    [data-zone][data-active] .lane { fill: var(--libcon-accent, #ffc21a); fill-opacity: 0.16; stroke: var(--libcon-accent, #ffc21a); stroke-opacity: 0.9; stroke-width: 3.4; stroke-dasharray: none; }
    [data-zone][data-active] .sketch { stroke: var(--libcon-accent, #ffc21a); stroke-opacity: 0.7; }
    [data-zone][data-active] .lane-title { fill-opacity: 1; }
  </style>
  <rect class="paper" x="4" y="4" width="952" height="512" rx="30" />

  <g data-zone="to-discuss">
    <rect class="lane" x="24" y="88" width="284" height="404" rx="18" />
    <rect class="sketch" x="31" y="95" width="270" height="390" rx="13" />
    <g class="doodle">
      <circle cx="252" cy="458" r="5" />
      <circle cx="270" cy="452" r="5" />
      <circle cx="284" cy="464" r="5" />
      <path d="M 42 430 q 12 -12 24 0 M 42 448 q 12 -12 24 0 M 42 466 q 12 -12 24 0" />
    </g>
  </g>
  <g data-zone="discussing">
    <rect class="lane" x="338" y="88" width="284" height="404" rx="18" />
    <rect class="sketch" x="345" y="95" width="270" height="390" rx="13" />
    <g class="doodle">
      <path d="M 590 466 q 4 -14 16 -10 q 10 4 12 10 z M 598 456 q -4 -10 4 -12 M 608 456 q 2 -12 10 -10" />
      <path d="M 372 454 h 34 q 8 0 8 8 v 8 q 0 8 -8 8 h -16 l -10 8 v -8 q -8 0 -8 -8 v -8 q 0 -8 8 -8 z" />
    </g>
  </g>
  <g data-zone="discussed">
    <rect class="lane" x="652" y="88" width="284" height="404" rx="18" />
    <rect class="sketch" x="659" y="95" width="270" height="390" rx="13" />
    <g class="doodle">
      <path d="M 872 448 l 8 8 l 16 -18 M 896 448 l 8 8 l 16 -18" />
      <path d="M 676 452 q 10 -10 20 0 q -10 10 -20 0 q -10 -10 20 -14 q 10 0 14 8" />
    </g>
  </g>

  <text class="lane-title" data-text="zone.to-discuss" x="166" y="42" text-anchor="middle">To discuss</text>
  <text class="lane-prompt" data-text="zone.to-discuss.prompt" x="166" y="67" text-anchor="middle">Topics waiting their turn, in vote order.</text>
  <text class="lane-title" data-text="zone.discussing" x="480" y="42" text-anchor="middle">Discussing</text>
  <text class="lane-prompt" data-text="zone.discussing.prompt" x="480" y="67" text-anchor="middle">The topic on the table now.</text>
  <text class="lane-title" data-text="zone.discussed" x="794" y="42" text-anchor="middle">Discussed</text>
  <text class="lane-prompt" data-text="zone.discussed.prompt" x="794" y="67" text-anchor="middle">Topics the room has finished with.</text>
  <path class="arrow" d="M 312 50 h 16 m -6 -5 l 6 5 l -6 5" />
  <path class="arrow" d="M 626 50 h 16 m -6 -5 l 6 5 l -6 5" />

  <path class="doodle" d="M 46 26 q 10 -14 20 0 q 6 10 -10 12 q -16 2 -10 -12 M 70 20 v 8 M 76 20 v 10" />
  <path class="doodle" d="M 892 22 q 8 -10 16 0 M 880 30 h 40 M 896 34 h 8" />
</svg>`;
