# 40. Custom structures and SVG boards

## Context

Facilitators and agents want to run things the library does not have: a variation on a
structure, or a structure of their own. Structures are data (ROADMAP principle 6), and the
engine already runs whatever plan it is handed — `start` and `proposeString` carry an
`LsStringPlan` with its structures inline, and string files carry a plan per structure. What
stops a custom structure is that every way in resolves ids through the bundled library
(`findStructure`): the builder refuses unknown ids, `importDraft` drops the plans in a file and
rebuilds from the string, `planForString` (used by the web start, MCP `propose_string` and
`start`) resolves from the library only, and the room page reads facilitator notes from the
library rather than from the plan.

The engine also trusts the plans it receives: `proposeString` checks only that every entry
names a plan, and no schema checks a plan on the wire. That is safe today only because the app
builds every plan from the library; a peer granted `design` can already send a hand-made one.

Boards are the other limit. ADR 0035 §1 made them six parameterised layout kinds (`grid`,
`plane`, `spectrum`, `radial`, `chain`, `scene`) that `apps/web/src/lib/surfaces/layout.ts`
turns into rough.js drawings, with zone membership worked out from geometry in the browser
(`template.ts`). Every board looks alike, a new board shape is new code, and nothing outside
the browser knows which zone a card is in: the agent view exposes only `pos`, and the export
re-runs the browser's geometry.

Two alternatives were considered and rejected:

- **Compile uploaded SVG into the existing drawing model.** Translating one presentation
  domain into another loses what the author drew, flattens every board into the same look
  (the boards already need more whimsy, not less), and adds a converter to maintain.
- **Add SVG boards beside the generated layouts.** Two board implementations double the
  surface to test and maintain, and built-in boards would not benefit.

## Decision

Custom structure definitions travel inside the LS string, and the state host validates every
plan it is handed. Every board — built-in and custom — is an SVG drawn exactly as written, in a
sandboxed frame, with zones and axes marked in the markup and their meaning declared in the
definition. No in-app editor: agents send definitions, facilitators upload them.

### 1. Custom definitions travel inside the string

- `LsString` gains an optional `structures` list of full definitions (`StructureInput`, at most
  six). The expanded string and the string file carry them as well.
- A custom definition's id starts with `x-`; library ids never do. An `x-` entry resolves to the
  definition inline in its string and nowhere else; any other id resolves to the library. A
  custom structure therefore cannot shadow a library structure, and a future library addition
  cannot collide with a saved custom one.
- Every place that accepts a definition validates it with `structureDefinitionSchema`: builder
  import, string file read, MCP `propose_string` and `start`.
- **Attribution.** For an `x-` id, `attribution.authors` is free text (a person's or an
  agent's name) and `attribution.url` is optional. The app labels these structures **Custom**
  and never presents them as Liberating Structures. A variation of a library structure is a
  custom structure: it keeps the original authors and URL and says what changed in `note`.
- **Plans carry what a client renders.** `facilitatorNote` and the step's board move into the
  plan, so the room page, the agent peer and the export read the plan, never the library.

### 2. The state host validates every plan

- `structurePlanSchema` (in `packages/structures`, published in the spec) checks the plans in
  `start`, `proposeString` and `changeNext`. The host runtimes (the web room and the bridge's
  `--host`/`--headless` host) run it before `validateCommand`; the engine still imports no
  structure package, and `packages/engine/test/agnostic.test.ts` stays as it is.
- A plan that uses a library id must equal that library structure up to its per-use overrides
  (duration scale, tempo overrides, invitation). Anything else is refused: a changed structure
  must take an `x-` id, so it is labelled as custom and shown in full.

### 3. The proposal diff shows what a custom structure does

For an `x-` entry, the diff a human reads before accepting lists every step: grouping, rounds,
tempo, roles, routing, each artifact with its scope, carry, hold and reveal, the step's
`visibility`, and a preview of its board. Visibility and holding are privacy controls; a
proposal must not change who sees what without the accepting human seeing it.

### 4. Every board is an SVG drawn as written

- `surface.layout` and its six kinds are removed. A definition declares its boards once —
  `boards: [{ id, title, svg, axes?, slots? }]` — and a step names one with
  `surface.board: <id>`. One board serves many steps (Ecocycle uses one board for five).
- The board renders in `<iframe sandbox="allow-same-origin" srcdoc="…">` — no `allow-scripts`
  — whose document carries
  `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:`.
  The app never parses, sanitises or rewrites the markup. Authors get the whole of SVG: `<style>`,
  CSS and SMIL animation, filters, gradients, `data:` images and fonts. Scripts do not run,
  nothing is fetched (no tracking pixel can reveal a participant's address), and the author's
  CSS cannot reach the room's own controls.
- The room page draws cards in a layer above the frame; the frame takes no pointer events. The
  page reads the frame's document (same origin, no scripts in it) to hit-test and to set state.
- **Acceptance before anything builds on it:** a Playwright test in Chromium, Firefox and WebKit
  shows that a script, an event handler, an external `href`, an external `url()` in CSS and an
  external font in a board all fail to run or load, and that the page can still hit-test the
  frame.

### 5. The markup contract

| In the markup                  | On                               | Meaning                                                                                                                                            |
| ------------------------------ | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data-zone="id"`               | any element                      | A zone. A point is in it when the element or a descendant is under the point (`elementsFromPoint`).                                                |
| `data-zone-role="spot"`        | a zone element                   | An area laid over the regions (a trap): a card is in it only when its centre is. Absent: a region; a card on a shared edge is in both.             |
| `data-axis="id"`               | `line`, `polyline`, `path`       | An axis: 0 at the start of the path, 1 at its end. A point's value is the nearest point on the path (`getTotalLength` / `getPointAtLength`).       |
| `data-text="ref"`              | `text`, `tspan`                  | Text the room fills in from the definition or the run (§6): `zone.<id>`, `zone.<id>.prompt`, `axis.<id>.label`, `axis.<id>.low`, `axis.<id>.high`, `slot.<id>`. Whatever the element already holds is shown until the text arrives, and stays if the reference resolves to nothing. |
| **Set by the room**            |                                  |                                                                                                                                                    |
| `data-active`, `data-lit`, `data-occupied` | zone elements        | The step's active zone, its highlighted zones, and zones holding a card. The board's own CSS decides what they look like.                        |
| `--libcon-*` custom properties | the frame's root                 | The current theme's colours and fonts, updated when the theme changes.                                                                             |

The contract is published in `spec/` beside the structure schema. The page lays cards out in
the board's `viewBox`, whatever its aspect ratio.

### 6. Meaning lives in the definition, not the markup

- **Zones** are declared on the notes artifact whose cards go in them, like `statuses`:
  `zones: [{ id, label, prompt? }]` (1–12). `highlight` and `activeZone` name these ids.
- **Axes** keep their ids on `position` and `placement` artifacts; the board declares their
  words: `axes: [{ id, label, low, high }]`. The schema checks that every axis a step's artifacts
  use is declared on the board the step shows.
- **Slots** are declared on the board with where their text comes from: either fixed text,
  `{ id, text }`, or `{ id, from: { artifact, rank } }`, the `rank`-th most-dotted card of an
  earlier votes artifact. The vote form replaces `axesFrom` (Critical Uncertainties).
- **Each word is written once.** Markup that shows a declared label references it with
  `data-text` instead of repeating it, so the definition is the single source of every label a
  board shows. One board can then serve several structures whose definitions use the same zone
  and axis ids and different words. Ids are not words: they are stored on cards (`zone`) and in
  placement values, and agents and the export read them, so built-in structures keep ids that
  say what they mean (`quick-wins`, `effort`) and each draws its own board rather than renaming
  them to fit a shared one. There is no layer that maps one board's ids onto another's. A board
  may still draw words of its own as plain text; those are decoration.
- Only declared zones count: a `data-zone` in the markup that the step does not declare is
  drawing, and the board component never reports a card as being in it.
- These labels are what keyboard and screen-reader users, agents and the export get. Keyboard
  users place cards and set values through menus and sliders built from them.
- The app does not parse the markup, so nothing checks it against the definition at load. The
  board component reports declared ids missing from the markup, and `data-text` references that
  resolve to nothing, when it renders; the Playwright suite checks every built-in board.

### 7. A card's zone is stored

- `moveNote` becomes `{ artifactId, noteId, x?, y?, zone? }` with at least a position or a
  zone. The engine refuses a zone the artifact does not declare. A card keeps `pos` (where it is
  drawn) and `zone` (what it means).
- A browser that places a card hit-tests the frame and sends both. An agent or a headless host
  sends only `zone`; each browser draws a zone-only card at a spot inside the zone chosen
  deterministically from the note id.
- Agents see each card's zone and the declared zones. The MCP bridge offers the board's markup
  as a resource and a tool to place a card in a zone.
- The export reads the stored zone instead of recomputing geometry.
- Axis values are unchanged: `position` and `placement` keep a fraction from 0 to 1 per axis id,
  and `fold` grouping still reads them.

### 8. Built-in boards move to SVG; arrangement stays code

- Built-in boards become `.svg` files in `packages/structures`, imported as strings. Their
  first versions are captured once from today's rough.js rendering and committed; from then on
  the file is the source and can be redrawn freely.
- Surfaces keep the behaviour that arranges cards and lose their drawing code:
  `template-board` places freely, `placement-board` and `axis-board` map values onto axes,
  `topic-queue` stacks cards in zones used as lanes, `network-map` draws links over its board,
  and `chain-ladder` needs no board (its `direction` becomes a surface option).
- Removed: `layoutSchema`, `layoutZoneIds`, `SCENE_ZONES`, `axesFrom`, `layout.ts`,
  `TemplateArt.svelte`, the zone geometry in `template.ts`, and the layout copying in
  `summarizeStructure`.
- **Size.** A board is at most 48 KiB; the boards of a whole string at most 192 KiB. Sealed
  and encoded, that leaves at least half of the 512 KiB envelope (`parseEnvelopeJson`) for the
  rest of a snapshot. A test seals the snapshot of the largest allowed string.

### 9. Board generators are authoring helpers

- `packages/structures` exports pure functions that return SVG text for the common shapes:
  `gridBoard({ columns, rows? })`, `planeBoard({ quadrants?, centre? })`,
  `spectrumBoard({ stops? })` and `radialBoard({ arms })`. Their output uses `data-zone`,
  `data-axis` and `data-text` references, never baked-in words, so labels stay in the
  definition (§6).
- The MCP bridge offers them as a `generate_board` tool, so an agent can get a board for "three
  columns" or "a STAR with eight arms" and then edit the SVG it gets back.
- They run only while a definition is being written. The output is stored in the definition as
  ordinary SVG and is never regenerated: the room, the engine and the board component never call
  them, so there is still one board implementation. Built-in boards may start from a generator's
  output and be redrawn freely afterwards.
- Shape parameters (how many columns, how many arms) and ids therefore pick a board when it is
  written; only words change per structure or per run. Two definitions share a board by
  generating it with the same ids, or by one reusing the other's markup.

### 10. Older files and sessions

- On import, a string file or saved draft whose plans use the old `layout` kinds takes the
  current library's plan for each library id; custom plans could not have had boards.
- Local histories keep their cards. Their exports show no zone labels, because zones were never
  stored.
- Removing `layout` is a breaking change: the spec moves to its next 0.x version and the string
  file to version 0.2.

### Rollout

1. The board component, the markup contract (with `data-text`) and the acceptance test of §4;
   Ecocycle (zones), Impact/Effort Map (cards on two axes) and Folding Spectrogram (people on an
   axis) move to it;
   a Playwright spec over every built-in board.
2. The remaining boards (Agreement & Certainty, Spiral Journal, Critical Uncertainties, the
   STAR, Lean Coffee, Value Chain Map); the layout kinds and `layout.ts` are removed.
3. Custom definitions in the string, host validation, the proposal diff, the MCP and upload
   paths, and the board generators with the `generate_board` tool.

## Consequences

- A facilitator or agent can run a structure the library does not have, on a board as playful
  as SVG allows. Adding a built-in board needs a drawing and a definition, no code.
- Built-in and custom boards share one implementation and one test suite.
- Board tests move into the browser. jsdom implements neither `elementsFromPoint` nor path
  measurement, so the geometry unit tests (`template.test.ts`, `layout-labels.test.ts`, parts of
  `axis.test.ts` and `placement.test.ts`) give way to the Playwright spec: every declared id
  resolves, a drop in each zone records that zone, and a drag along each axis records the
  expected value. The engine gains tests for the zone check; the schema gains tests for `x-`
  ids, custom attribution and the library-plan check.
- The wire change is additive (`zone` on `moveNote` and on cards); the structure schema and the
  string file change in a breaking way (§10).
- The engine still names no structure and still reads no surface.
- rough.js no longer draws boards; it still draws marks and drawings (`CircleMark`, `HandMark`,
  `DrawingArt`). A board sees the theme only through the injected custom properties: one that
  ignores them can be hard to read in the night theme. Built-in boards use them, and the guide
  says so.
- The authoring cost moves to authors, softened by the generators: an agent asks for "a grid of
  three columns" and edits the SVG it receives. The libcon-design skill gets a worked example of
  the markup contract and of `generate_board`.
- Per-run overrides of label text (renaming a quadrant for one session) are not part of this
  decision; `data-text` makes them a small addition to the string entry later.
- Mapping coordinates between the page and the frame (`getScreenCTM`) and following resizes are
  the fiddly parts of the board component; a step shows at most one board.
- Still open: new grouping and artifact kinds remain engine code; a personal library and
  community sharing come later (ROADMAP §5 backlog); stored zones make engine rules such as
  "carry only the cards in a zone" possible, but they are not part of this decision.
- ADR 0035 §1 (parameterised board layouts) is superseded. ADR 0031 stands: each structure
  still renders its own purpose-built surface, now on its own board.
