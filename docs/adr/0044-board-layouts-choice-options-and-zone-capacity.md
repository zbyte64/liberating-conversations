# 44. More board layouts, eight choice options and zone capacity

## Context

A study of workshop techniques (THEMES §9–§10) found three gaps in the data-driven model:

- Seven tactics need board forms the generators did not draw: concentric rings (why → how →
  what; control → influence → concern), two-sided balances (a goal with forces for and
  against), story arcs on time × fortune, and lanes across time (show/tell, a timeline with
  horizontal lanes).
- Six-lens sets and failure-attribution lists need more than five `choice` options (THEMES
  §9.4 "lens banks of six").
- A Kanban-style WIP limit needs a zone to declare a maximum number of cards.

ADR 0040 made every board SVG drawn as written and gave authors pure generators and the
`generate_board` authoring tool. Widening them is additive to that contract: boards stay
data, the engine never names a layout, and the room adds no new surface.

## Decision

### 1. More board generators (extending ADR 0040 §9)

`packages/structures` exports four more pure SVG generators, alongside the existing grid,
plane, spectrum and radial ones:

- `ringsBoard({ rings })` — two to four concentric zones, centre outwards. The centre is a
  disc and each outer ring is an even-odd annulus, so a point hit-tests exactly one ring.
- `balanceBoard({ goal, for, against })` — a goal spot in the middle, a `for` side and an
  `against` side (one to four zones each, top to bottom). The board bakes no words and draws
  **no weight totals**: cards carry no per-card score yet (THEMES rec 1 is a later schema
  change), so totals are skipped rather than invented. Once a scoring artifact exists, a
  surface can render per-side totals beside the board without changing the stored SVG.
- `storyArcBoard({ time, fortune, beats?, arc? })` — two axes (time horizontal, fortune
  vertical) with a dashed curve (`dip`, `climb`, `peak` or `wave`) and up to eight named beats.
  Beats are board **slot** ids (`data-text="slot.<id>"`), so their words are declared once in
  the board's `slots` and can be fixed text or a voted card's title; pair it with a `placement`
  artifact on the same two axes. It is a curve and dots, not an illustration.
- `lanesBoard({ lanes, time })` — two to five horizontal lane zones with one shared time axis.
  This is not a duplicate of `gridBoard`: grid columns are vertical zones with no axis, and
  grid cells are a row × column matrix. Lanes share one time axis and place cards by x within
  their lane, so a separate generator documents the intended use. `gridBoard` remains for
  columns and row × column cells.

All four follow the existing generator conventions: ids are lower-case kebab-case and checked
for count and uniqueness, output is deterministic, under the 48 KiB board limit, uses only
inline `<style>` and the `--libcon-*` custom properties plus `data-zone` / `data-zone-role` /
`data-axis` / `data-text` references with id fallbacks, and never bakes in words. The MCP
bridge's `generate_board` tool exposes them by shape (`rings`, `balance`, `story-arc`,
`lanes`) with the same argument names.

### 2. `choice.options` widens from 2–5 to 2–8

The schema allows two to eight unique options per `choice` card (consent still fixes the trio
`agree` / `not-yet` / `object`). The plan schema allows the same. Every consumer already maps
options rather than hard-coding five: the web choice panel wraps its buttons on narrow
screens, and the agent views and step contract pass the option list through. The existing
`choice` value shape is unchanged.

### 3. Per-zone capacity (a WIP limit)

`zoneSchema` gains an optional `capacity` (integer, 1–50). It is carried in definitions, plan
summaries, string files and agent views.

- **Capacity is per board as the mover sees it.** `moveNote` counts the cards in the zone that
  are visible to the mover on their board: every visible card on a `visibility: 'all'` step,
  otherwise only the mover's own cards and those of the mover's group (the same group the
  engine seats them in, or their open cohort node in a cohort span). Held cards count only for
  their author — and once released for others — because nobody else's board shows a held card.
  The engine refuses a move into a zone at that count's capacity with the rejection reason
  `zone-full` and a detail naming the zone and `n of cap cards on your board`. A card already
  in that zone is not a new occupant: a position-only move, a same-zone move, or a move out is
  allowed.
- **No eviction.** Capacity is a limit on incoming moves, not a retroactive rule. If a zone
  already holds more cards than its capacity (for example capacity was lowered in a later
  definition, or cards arrived by carry-over), those cards stay; only the next new
  `moveNote` into the zone is refused. Deleting or moving a card out frees its place.
- The surface shows capacity: `template-board` lists each capped zone as `n / cap` (and
  includes it in the zone menu), using the same visible cards the engine counts (so two groups
  on a group-visible step each see their own count, and held cards appear only to their
  author), refuses an obvious drop or zone pick locally with the zone's name and counts, rolls
  back an optimistic place if the engine still refuses a race, and the room's refusal line has
  a sentence for `zone-full`. The board markup itself stays an authored drawing; the count is
  surface chrome, not a new `data-text` reference.

## Consequences

- Agents can author the ring, balance, story-arc and lanes boards with `generate_board` and
  edit the returned SVG like any other board.
- The structure schema and plan schema widen additively (`choice.options` max 8, `Zone.capacity`
  optional); the generated JSON Schemas need regenerating. Existing definitions and files stay
  valid because both changes are additive and capacity is optional.
- `zone-full` is a new refusal reason string on the existing `flow-refusal` message; the
  message schema already carries arbitrary reason strings, and the browser maps it to a plain
  sentence.
- Tests cover generator validation/determinism, choice option bounds (8 accepted, 9
  refused), zone capacity bounds (1–50), a refused move into a full zone, moves within
  capacity, per-group capacity on a group-visible step (two groups fill the same capacity-1
  zone independently; a third card in a group is refused), held cards counting only for their
  author, freeing a place, and capacity surviving plan validation and a string-file
  round-trip.
- Follow-up (not in this decision): per-card scores and derived weight totals for the balance
  board (THEMES rec 1).
