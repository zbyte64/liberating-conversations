# Visual libraries: integration guide

How structure surfaces get their tactile feel from a small set of MIT-licensed libraries
composed over the engine, instead of from a whiteboard SDK. The decision and its trade-offs
are recorded in [ADR 32](adr/0032-visual-libraries-compose-mit.md); the binding UX
specification stays [`STRUCTURE_VISUAL_CATALOG.md`](STRUCTURE_VISUAL_CATALOG.md) §1–§2. This
document says which library serves which part of that specification, where each one plugs
into `apps/web`, and what a spike must prove before a surface is rebuilt on it.

Versions and download figures were checked against the npm registry on 2026-12-08.

---

## 1. Ground rules for every visual library

1. **The engine is the store of record.** A library renders what `FlowView` projects and turns
   gestures into engine commands (`postNote`, `editNote`, `moveNote`, `deleteNote`, `vote`).
   No library keeps a synced document of its own. Held Chatterfall notes, private journals
   and turned-back states are enforced by the projection, so sealed content never reaches a
   library store on another peer.
2. **DOM first.** Cards, seats, chips and zones are Svelte-rendered DOM: real buttons, focus,
   ARIA and `data-testid`s, so the clutter audit, the keyboard-only run and the 360px run keep
   working. Canvas-style rendering is limited to freehand strokes.
3. **Licence-clean.** Permissive licences only, transitive dependencies included (MIT,
   Apache-2.0, ISC, BSD-2/3-Clause, 0BSD; ADR 32 as amended): no licence keys, no mandatory
   watermark, no telemetry. Anything else breaks "free to host" and self-hosting (ROADMAP §1–§2) or the
   no-inline-attribution rule (catalog §1.4).
4. **Framework-free core.** Each library has a vanilla core with a thin Svelte binding (or none),
   so a later framework change does not mean redoing the board.
5. **Load per surface.** Libraries used by one structure only (Svelte Flow, perfect-freehand)
   are dynamically imported by that surface's component.
6. **One motion switch.** `prefers-reduced-motion` is read in one place; every animation
   collapses to an instant state change plus a brief highlight (catalog §2.3).

## 2. The stack

| Library | Version | Licence | Role | Loaded by |
|---|---|---|---|---|
| [`motion`](https://motion.dev/docs/layout-animations) | 15.x (`animateLayout` needs ≥14.1) | MIT | Motion grammar: carry-over glide, regrouping shuffle, Chatterfall cascade, flips, pop-in | Every surface |
| [`@dnd-kit/svelte`](https://dndkit.com/svelte/quickstart) (+ `@dnd-kit/dom`) | 0.5.x, **pin exactly** (pre-1.0) | MIT | Drag, drop targets, collision, pointer/touch/keyboard sensors, screen-reader announcements | Every board |
| [`@formkit/auto-animate`](https://auto-animate.formkit.com/) | 0.11.x | MIT | Zero-config animation for small lists that are not note cards | Chips, queues, trails |
| [`roughjs`](https://roughjs.com/) | 4.6.x | MIT | Hand-drawn rendering of fixed templates (loops, quadrants, petals, rings, bands) | Template surfaces (dynamic import in `TemplateBoard`) |
| [`@xyflow/svelte`](https://svelteflow.dev/) | 2.1.x | MIT (its d3 dependencies are ISC and BSD-3-Clause) | Node/edge graph editing | Social Network Webbing only (dynamic import in `NetworkMap`) |
| [`perfect-freehand`](https://github.com/steveruizok/perfect-freehand) | 1.2.x | MIT | Pressure-sensitive stroke outlines | Drawing Together, Spiral Journal (dynamic import in `DrawingBoard`) |

## 3. Catalog element → library

| Catalog element (§2) | Library | Notes |
|---|---|---|
| Sticky note: move, tear-off, stack (§2.1) | dnd-kit | The board, the tear strip and each card are drop targets |
| Sticky note: add, edit, dots, provenance, held seal | Svelte | Plain markup in `NoteBoard.svelte`; no library needed |
| Carry-over, widening merge, regrouping (§2.2–§2.3) | Motion `animateLayout` + `data-layout-id` | A card keeps its `noteId` as layout id on every board, so it glides between components |
| Chatterfall release cascade | Motion `animate` + `stagger` (`cascade()`) | Started by the wall's new cards; replaced `surfaces/animation.ts` |
| Share flip (15%), held seal flip | Motion `animate` (`rotateY`, `face()`) | One element: the new face turns in from edge-on when the flag changes |
| Shared card to the harvest (15%) | Motion `animate` from the source card's rectangle (`flyFrom()`) | The wall copy and my card coexist, so they cannot share a layout id |
| Pop-in / tear-off | Svelte `in:` / `out:` transitions | Vanilla Motion has no exit-animation equivalent of React's `AnimatePresence` |
| Narrow form (360px) drag-to-reorder | dnd-kit card droppables (`card:<noteId>`, narrow form only) | The drop rewrites `pos.y` between neighbours (§4.5) |
| Fixed templates (Ecocycle, 2×2, P2P, Panarchy, STAR, W3 nested view) | rough.js drawing + dnd-kit zones (`TemplateBoard`) | Geometry is data (`surfaces/template.ts`); a card's zones are derived from its `pos`; `zone:<id>` droppables (§4.6) |
| Trap highlight, first steps on a trapped card (Ecocycle) | CSS on the zone + Svelte; auto-animate on the step list | A step's `surface.highlight` names the zones that light while occupied; first steps are notes with `attachedTo` |
| A&C bands, scenario matrix, robust spot | rough.js + dnd-kit zones (`TemplateBoard`) | Nested L-bands carry a drop `layer` so the inner band wins; a CU group's moves pass a quadrant clamp (`clampPlace`) |
| Spectrum line, STAR axes (`AxisBoard`) | rough.js + pointer events projected onto the axis; a keyboard slider per dot | A position is a value on the axis (catalog §1.3). No dnd-kit here: a dot has no drop target and never leaves its axis, so projecting the pointer (`axisValue`) is the whole drag |
| Seats, spotlight, stations, talking token | Svelte layout + Motion `animate` (`shuffle()`) | A new partner's tile slides in beside mine; tilt is CSS `rotate` |
| Partner trail, question queue, title mosaic | auto-animate (`autoList`) | Not note cards, so no shared layout ids; skips entries off-screen |
| W3 rungs | Motion `animateLayout` | Rungs carry `data-layout="position"` + a rung id; entries keep the note's id |
| Network map (Social Network Webbing) | Svelte Flow (`NetworkMap`), locked viewport | Rings drawn with rough.js behind the nodes; a node's ring is derived from its `pos`; links are a `links` artifact; closing triangles are a pure function (`surfaces/network.ts`) |
| Drawing canvas (Drawing Together, Spiral Journal) | perfect-freehand on a fixed SVG page (`DrawingBoard`) | Five-symbol palette as rough.js stamps dragged on with dnd-kit; strokes and stamps are one compact `drawing` value per person (§4.8) |

## 4. Integration design

### 4.1 The seam: `NoteBoard` keeps its contract

`apps/web/src/lib/surfaces/NoteBoard.svelte` already owns no session state: cards come in as
`BoardCard[]`, gestures leave as `onAdd` / `onEdit` / `onMove` / `onDelete` / `onDot`. The
libraries replace its internals (the pointer arming, hit-testing and drag maths in `press`,
`dragMove` and `drop`); its props stay as they are. The five surfaces
(`MergeLadder`, `Chatterfall`, `W3Ladder`, `FifteenCard`, `PartnerCard`) and the engine do not
change for the drag/motion swap.

Shared module: `apps/web/src/lib/surfaces/motion.ts`, holding the grammar table (durations
and easings from catalog §2.3), the reduced-motion switch, the `transition()` wrapper below
and each surface's own motion. Its pure half (`kindOf`, `cascadeStep`, `arrivals`) is
`motion-kind.ts`. `animation.ts` was deleted in step 2.

### 4.2 Motion: layout animations driven by state changes

`animateLayout(scope, update, options)` measures every `data-layout` / `data-layout-id`
element inside `scope`, runs `update`, measures again and animates the difference with
transforms. Elements with the same `data-layout-id` in different places are treated as the
same element, so a card leaving my board and appearing on the pair board glides between them.

Svelte applies DOM updates asynchronously, so the update must be flushed inside the callback
for Motion to measure the new layout:

```ts
import { animateLayout } from 'motion';
import { flushSync } from 'svelte';

export function transition(scope: Element, update: () => void, kind: MotionKind): void {
  if (kind === 'none' || reducedMotion()) {
    update();
    return; // reduced motion: the caller adds the brief highlight (catalog §2.3)
  }
  void animateLayout(scope, () => {
    update();
    flushSync();
  }, GRAMMAR[kind]);
}
```

**Where it hooks in.** Remote state reaches the page as a new `FlowView` assigned in
`apps/web/src/routes/r/[...roomId]/+page.svelte` (`flowView = next`). That assignment runs
through `transition(surfaceRoot, () => { flowView = next; }, kindOf(previous, next))`, where
`kindOf` classifies the change from the two views:

| Change between views | Kind | Grammar (§2.3) |
|---|---|---|
| Step advanced with carry | `carry` | 400–600 ms glide |
| Group membership changed | `regroup` | 400–600 ms shuffle |
| Anything else (a note typed, a dot cast, a release) | `none` | no layout animation |

`none` for ordinary updates follows the rule "nothing moves without a state change behind it".
The classifier is a pure function over two views, so it is unit-tested in
`apps/web/test/motion-kind.test.ts`.

**Markup.** Every card renders `data-layout-id={card.noteId}`; boards that resize render
`data-layout`. W3's filled rungs render `data-layout="position"` with
`data-layout-id="rung:<stepId>:<artifactId>"`, and their entries the note's id
(`FlowView.priorRungs[].entries[].noteId`), so a step advance glides the cards from the board
into their rung. Paper shadow and rounded corners are bound with Motion's `styleEffect` so
they are not squashed while a card scales.

**Arrivals, not layout.** Some moments are elements entering rather than moving, so
`animateLayout` has nothing to measure. Each surface keeps an `arrivals()` memory of the keys
it has shown, and an `$effect` animates the ones new since its last run. What a person arrives
to does not move.

| Moment (§2.3) | Surface | Motion |
|---|---|---|
| Chatterfall release | `Chatterfall` | `cascade()`: `{ opacity: [0, 1], y: [-12, 0], rotateY: [-90, 0] }`, `delay: stagger(cascadeStep(n))`, 30–50 ms apart, about 1 s |
| Share flip | `FifteenCard` | `face()` attachment: `rotateY: [90, 0]` over 300 ms when the face changes, never on mount |
| Shared card to the harvest | `FifteenCard` | `flyFrom()`: my card's copy flies in from my card; the room's copies cascade |
| Finding a partner | `PartnerCard` | `shuffle()`: the new tile slides in (`x: [48, -6, 0]`), mine sways, 600 ms |
| Trail grows | `PartnerCard` | `autoList` attachment: auto-animate, 250 ms |

Under reduced motion every one of them is the `data-flash` highlight instead. auto-animate
also reads `prefers-reduced-motion` itself when it attaches. `autoList` makes the decision
before it gets there (not attached at all under reduced motion) and passes
`disrespectUserMotionPreference`, so the library's own read never decides anything.

**Exits.** Vanilla Motion cannot animate an element out after removal, so the tear-off uses a
Svelte `out:` transition on the card. Pop-in uses `in:`.

### 4.3 dnd-kit: drag and drop on boards and templates

- **Provider.** One `DragDropProvider` per surface. `createDraggable` / `createDroppable`
  read its context, so they are called in child components (the card, the zone), never in the
  component that renders the provider.
- **Draggables.** Each card the person may move attaches `createDraggable({ id: noteId })`
  through `{@attach draggable.attach}`; the attach mirrors the engine's rule (authors move
  their own notes; a surface may open shared rearranging). The engine still validates every
  command. Found in the spike: never use `disabled` for this. The `Accessibility` plugin
  writes `aria-disabled` from it, and `aria-disabled` covers the card's focusable
  descendants, so a neighbour's dot button and the edit field would read as disabled. A card
  nobody may lift is simply not attached, and a card being edited is refused in
  `onBeforeDragStart`.
- **Drop targets.** The board itself (`board:<key>`), the tear strip (`tear`), each card
  (`card:<noteId>`, the narrow-form reorder; stacking later) and template zones
  (`zone:<id>`, §4.6). The tear strip overlays the board's bottom edge and is rendered only while a
  card is lifted, so it costs nothing against the clutter budget. A lifted card's own
  `card:` target is disabled (dnd-kit does not exclude the source from collisions).
- **Drop → command.** `onDragEnd` maps the target to one command and nothing else:

  | Target | Command |
  |---|---|
  | `board:*` | `onMove(card, x, y)`, with fractions from the drop point and `clamp01` |
  | `tear` | the existing local tear-off with undo, then `onDelete` |
  | `card:*` | narrow form: reorder (§4.5). Wide form: card targets are disabled, so a drop on a card is a board move. Stacking: **engine gap**, no stack command yet (catalog §2.1) |
  | `zone:*` | the same `onMove` as `board:*`: the zone a card is in is derived from its place (§4.6) |

- **Sensors.**
  - `PointerSensor` with a 4 px `Distance` constraint replaces today's hand-rolled 4 px arming,
    so a click stays click-to-edit.
  - A `Delay` constraint (about 200–250 ms, with tolerance) gives touch its long-press lift
    (catalog §2.1).
  - The existing `cardKey` handler keeps arrows-nudge, Enter-edits and Delete-tears.
    `KeyboardSensor` is added only for moving a card between zones on template boards, with
    keys that do not collide with Enter-to-edit. Checked in the spike (0.5.4): its defaults
    are start `Space`/`Enter`, cancel `Escape`, end `Space`/`Enter`/`Tab`, and the arrow keys
    move, so they collide with Enter-to-edit and arrow-nudge. The board does not use it.
  - The default `PointerSensor` refuses to start a drag on a `button`, `textarea`, `input` or
    `a`, so a card's tear and dot buttons stay plain clicks; after a real drag it swallows
    the click, so a drop never reads as click-to-edit.
- **Plugins.** Keep `Accessibility` (announcements, with our wording) and `Feedback` (lifts the
  held card above the rest, which gives "last-touched on top"). Configure
  `Feedback.configure({ dropAnimation: null })` so the settle-on-drop comes from one system
  only (CSS or Motion), never two.

### 4.4 The integration risk: grabbing a card mid-glide

Catalog §2.3 requires that a card can be grabbed mid-glide. Result of the spike: the two
libraries do not share a property, so no cancellation is needed.

- dnd-kit's `Feedback` lifts the card into the top layer (`position: fixed`, a `popover`),
  pins its `transform` with `!important` to the computed value at drag start, and moves it
  with the CSS `translate` property. A card grabbed mid-glide is frozen where it was and
  follows the pointer from there.
- Motion owns `transform`; the card's tilt moved from `transform: rotate()` to the CSS
  `rotate` property, so the three never overwrite each other.
- A dragged card drops its `data-layout-id`, so a layout animation never measures the
  top-layer card mid-drag.

`pnpm test:e2e e2e/structure-surfaces.spec.ts -g "mid-glide"` grabs a card while the harvest
carry is gliding: the held card stays within 24 px of the pointer's offset and lands where it
is dropped. The §6 fallbacks were not needed.

### 4.5 Narrow form (360px)

The board degrades to a vertical flow of cards (catalog §1.5, §2.1), ordered by placement:
top to bottom, then left to right (`narrowOrder` in `surfaces/board.ts`). Carry-over
animation still comes from Motion.

Decided in the spike: a reorder is one `moveNote` and needs no model change. Dropping a card
on another (`card:<noteId>` targets, enabled only in the narrow form) sets the moved card's
`y` to the midpoint between its new neighbours; when they share a `y`, the `x` splits them
instead (`reorderPlace`). There is no order field. `createSortable` is not used: its
optimistic DOM reordering would fight Svelte's keyed `#each` and Motion's layout animation
over the same elements.

A diagram does not flow. It keeps its shape at a minimum width of 40rem and scrolls inside
its own frame (catalog §1.5: matrices scroll), so a place still means the same zone on a
phone.

auto-animate is **not** used on note cards: two layout systems on one element would fight.
It serves the small lists outside the card system (Impromptu's partner trail, question
queues, the 9 Whys title mosaic) through `use:autoAnimate`.

### 4.6 rough.js: templates that look hand-drawn

Template geometry (zone outlines, loop paths, axis ends) is data in fractions of the board,
in `apps/web/src/lib/surfaces/template.ts`. The `template-board` surface (`TemplateBoard`)
draws it with rough.js into an SVG layer behind the cards, with a **fixed `seed` per
template** so every peer sees the same wobble. rough.js is dynamically imported by that
surface, and only its `generator()` is used (`toPaths` gives path data that Svelte renders),
so nothing of it touches the DOM or SSR. Zones are separate, invisible DOM regions
registered as dnd-kit droppables. rough.js draws; it never receives events.

Built with Ecocycle Planning (§5 step 3):

- **Declared, not inferred.** A step names its diagram with
  `surface: { component: 'template-board', template: 'ecocycle', highlight?: [zone ids] }`.
  The zone ids a template has are listed in `BOARD_TEMPLATES` (`@libcon/structures`), so a
  definition that highlights a zone the diagram does not have fails at load.
  `apps/web/test/template.test.ts` checks that the web geometry draws exactly those zones.
- **Placement is derived.** A card's place is its ordinary `pos`; no zone is stored and the
  engine never learns about zones. The zones a card is in are a pure function of its centre
  (`cardZones`: the card is 15% of the board wide, so its centre is a fixed offset from its
  corner at every width). `region` zones tile the diagram, and a centre within `STRADDLE`
  (3%) of a shared edge counts for both regions: the unresolved case the catalog asks for.
  `spot` zones (the traps) lie over the regions and count only when the centre is inside.
- **Overlay.** The board shows everybody's cards where their authors put them: mine and my
  group's on a group step, the room's on a step whose visibility is `all`. Placement
  disagreement is visible as spread, and placement is the vote.
- **Highlighting** is CSS on the zone element: a zone the step `highlight`s is outlined, and
  it is lit (`data-lit`) while a card sits in it.
- **The tray.** A new card has no `pos` yet, so on a diagram it waits in a tray above the
  board until it is dragged (or nudged with the keyboard) onto it. It leaves the tray without
  the tear-off animation, and the keyboard focus follows it. `Shift` + arrow nudges 10% at a
  time.
- **Attached notes.** A `notes` artifact may declare `attachTo` another notes artifact of the
  step, and each of its notes then carries `attachedTo: <noteId>` (an engine-validated,
  additive protocol field). Ecocycle's first steps render on their activity card in the
  reserved first-step colour, are offered only on cards in a highlighted zone, and go with
  their card when it is torn off.

Built with the rest of the template family (§5 step 3):

- **Shared drawing.** `TemplateArt` draws any template's strokes (curves, lines, ellipses)
  and its written `texts`; both the card board and the axis board use it. A text may name a
  `slot` the surface fills at run time.
- **Agreement & Certainty** (`agreement-certainty`). Certainty runs left to right and
  agreement bottom to top. Simple, complicated, complex and chaotic are nested L-shaped
  `band` zones out from the corner where both are close; a card's band follows the larger of
  its two distances, and a card on a band edge counts in both. The drop boxes of nested bands
  overlap, so each band has a `layer` and the inner one wins. An approach hangs on its
  challenge as an attached note (the catalog's mismatch flag); with no `highlight`, every card
  offers one. The attached note's button and label come from its artifact's label.
- **Critical Uncertainties** (`scenario-matrix`). The axes are the two most-dotted cards of
  the votes artifact `surface.axesFrom` names (`axisTitles`, filling the `x-title` and
  `y-title` slots); `priorRungs` keeps that step's votes and cards for it. While the room is
  split into groups, each human group owns a quadrant in group order and every move of its
  cards passes through NoteBoard's `clampPlace`, so the optimistic place and the stored place
  agree. The engine never learns quadrants. Strategies that serve several futures are
  dragged to the `robust` spot where the quadrants meet (a user decision in place of separate
  lanes); hedges stay in their quadrant. A step with two card artifacts (scenario and
  strategies) offers a choice of which one a new card goes to.
- **Axis boards** (`axis-board`, `AxisBoard`). A `position` artifact holds a person's value
  (0–1) on each axis of `AXIS_TEMPLATES[template]`; `setPosition` writes one axis. Each of my
  dots is a `role="slider"` (arrows 5%, `Shift` 20%, `Home`/`End`) and a pointer drag that is
  projected onto its own axis. Others' dots glide to their new values; under reduced motion
  they flash instead.
- **Folding Spectrogram** (`spectrum`). The facilitator writes the statement (an artifact
  with `writer: 'facilitator'`, enforced by the engine). Named dots stack where they crowd.
  On a step whose grouping is `fold` (`FlowView.groupingKind`), the people I face are joined
  to my dot and named once. The engine's `fold` grouping sorts people by the previous step's
  positions and pairs the two ends, then the next two in.
- **STAR** (`star`). Four axes out from the centre; 0 at the centre, 1 at the rim. Other
  people's dots are unnamed; my shape and the mean shape of the shown dots are drawn over the
  compass. The pattern and action notes are plain boards beside it.

- **Spiral Journal** (`template-board`, `spiral-journal`). The four quadrants are a rough.js
  drawing whose zone names are the four prompts; the decorative spiral and the circle mark
  (`CircleMark`, a rough.js ellipse) draw on once, or appear at once under reduced motion. Each
  prompt step lights its quadrant, and a card placed in it counts only for that quadrant
  (`clampToZone` keeps its centre clear of the quadrant edges). Circling is note status
  (`statuses`, `marker`), and `carryStatus` is what the share step reads.

- **Spec sieve** (`spec-sieve`, Min Specs). Each spec is a note card with Keep and Strike. A
  strike opens a reason and moves the card to a closed pile that names its striker; the pile
  is a `details` at 360px. `HandMark` strokes the strike with rough.js through the same dynamic
  import the templates use, and the stroke is drawn at once under reduced motion. Cards pop in
  and tear off with the same Svelte transitions as the boards.

- **Reckoning board** (`reckoning-board`, Creative Destruction). Three columns of sticky notes:
  list and combine show the left column, the reckoning step adds "we do this" in the middle,
  and destruction and share add "stop doing" on the right. Columns come from each card's status
  and the step's declared statuses (`reckoning.ts`), not from a new schema field. A mark on the
  same step is a `none` transition, so the card moves with a component-level FLIP through
  `glideMoved`; a step change is the page's carry. Under reduced motion the mark is instant with
  a highlight.
- **Troika seats** (`troika-seats`, Troika Consulting). A round table of named chairs with the
  client's challenge as a sticky note in the middle and a phase strip (present, questions,
  turned, takeaways). In consult the client's chair flips like a card (Motion `rotateY`; instant
  with a highlight under reduced motion) and its rear face reads "listening"; the client's screen
  shows only the listening line and a private takeaways pad, while the consultants share an
  ideas pad hidden from the client (`hiddenFrom: 'client'`) until the takeaways step carries it
  across. A facilitator who runs several groups also sees a small seat map per group.
- **Spotlight stage** (`spotlight-stage`, Wise Crowds). The client and their consultants sit in
  the centre as `Chair`s (the same chair as Troika's seats, which keeps its `troika-chair` test
  id); observers see the same stage with their own private observation pad and the satellite
  groups; the client's turn-away reuses Troika's flip and reduced-motion highlight. The client
  queue and the chair slots are plain in-flow markup, not a canvas.

- **Station map** (`station-map`, Shift & Share). The station cards, their feedback slips, the station rail and the "You are here" marker are plain in-flow markup. The marker is a `data-layout-id` element that glides to the group's station through `transition()` (instant, with a `data-flash` highlight, under reduced motion). Below 40rem the rail is a column and the marker sits beside the group's own tile.

- **Card mill** (`card-mill`, 25/10 Crowdsourcing). The card, its 1–5 scale, the challenge banner and the countdown are plain in-flow markup. Motion's `paper()` attachment keeps the card's shadow and radius unscaled, and Svelte's `scale` and `fly` transitions animate the card in and out. Rating is by button and keys, not by drag, so dnd-kit is not used there; reduced motion lands the countdown at once.

### 4.7 Svelte Flow: Social Network Webbing only

The one surface that needs edges. `NetworkMap.svelte` imports Svelte Flow and its CSS on
mount, so neither enters the shared bundle. Its transitive d3 dependencies are ISC and
BSD-3-Clause, which is why ADR 32's licence rule names the permissive family.

- **Model.** People are cards of a `notes` artifact hung (`attachTo`) on a card of the role
  legend, so a person's colour is their role's place in the legend; re-roling is `editNote`
  with a new `attachedTo`. Links are a `links` artifact (`between: 'people'`, relations
  `knows`, `influences`, `advises`): each link is a card of its own (`link`), unlinked with
  `deleteNote` and carried per card like notes. Commitments are notes hung on a link.
- **Map.** The viewport is locked (no pan or zoom, `fitView`, `nodeExtent` the 1000×1000
  map) and the attribution badge is hidden with `proOptions`, as catalog §1.4 requires. The
  Core / Immediate / Periphery rings are rough.js behind the nodes; a node's ring is derived
  from its place (`ringOf`), never stored. Only my own nodes drag; a drop is one `moveNote`.
  Dragging from one node's handle to another (`onconnect`) opens a three-relation picker,
  then `link`. `influences` and `advises` carry an arrow; links born at or after the step
  `surface.weaveFrom` names are dashed as new.
- **Triangles.** `closingTriangles` (`surfaces/network.ts`, unit-tested) finds two people
  with a shared neighbour and no link; from the weave step they are highlighted with an
  "introduce A and B" hint, and a new link takes a commitment.
- **Keyboard and 360px.** Every action also lives in a person list beside the map: "Link
  to…" (person, then relation), tear-off with undo, re-role. At 360px the nodes become dots
  and the list carries the work. The room step adds a switcher to read the other groups'
  maps read-only.

### 4.8 perfect-freehand: bounded drawing pages

`DrawingBoard.svelte` imports perfect-freehand on mount. The page is a fixed 4:3 SVG in page
units (1000×750); pointer events collect `[x, y, pressure]`, and `getStroke` turns each stroke
into one outline path.

- **Storage.** The whole session state travels as one snapshot frame, the relay caps a frame
  at 256 KiB, and every value sits in both `artifacts` and `outputs`. So a drawing is one
  compact string per person (`packages/engine/src/drawing.ts`): marks joined by `;`, strokes
  simplified (Ramer–Douglas–Peucker, at most 64 points) and delta-encoded as base64 VLQ, stamps
  as symbol, centre and size. A page holds at most 60 strokes and 24 stamps, and an ink
  allowance shares 72,000 characters across the room's drawings (3,000 per page up to about
  twelve people). The engine refuses a mark past either limit; the page shows the ink left and
  "Page full — undo to keep drawing". `draw` appends a mark, `undoMark` takes the last back.
- **Never carried.** A `drawing` artifact is `carry: 'none'`. Later steps read the drafts
  through `surface.drawingsFrom`, so a drawing exists once in the state: draft 1 beside the
  fresh draft-2 page, a partner's latest draft in the reading rounds, everyone's in the
  gallery.
- **Palette.** Six colours, four stroke sizes, and the five symbols as rough.js stamps
  dragged onto the page with dnd-kit. Keyboard: arrow keys move a cursor on the focused page,
  1–5 stamp a symbol there, Ctrl+Z undoes. No text tool. A step with no drawing artifact and
  no `drawingsFrom` is a practice page whose marks stay in the browser.

## 5. Delivery plan

The order follows catalog §6 and ROADMAP Phases 7–8.

1. **Spike (Phase 7):** rebuild `NoteBoard` internals on dnd-kit and add `motion.ts` with the
   `flowView` hook, exercised through 1-2-4-All. It must show, recorded at desktop and 360px:
   - my cards glide from my board into the pair board, then the quartet board, keeping colour
     and provenance;
   - a card can be grabbed mid-glide;
   - drag, tear-off with undo, and dots work by pointer, touch long-press and keyboard;
   - reduced motion gives instant changes with a highlight;
   - the existing `structure-surfaces`, `one-two-four-all`, clutter-audit, keyboard-only and
     360px specs pass, with only the drag helper in `e2e/helpers.ts` changed;
   - the added bundle size is recorded in `docs/PROGRESS.md`.
2. **Remaining v1 surfaces (Phase 7):** Chatterfall cascade on Motion (delete
   `animation.ts`), W3 lanes, 15% flip, Impromptu seat shuffle and trail (auto-animate).
   Done; see §4.2 "Arrivals, not layout". Proven by `pnpm test:e2e
   e2e/structure-surfaces.spec.ts -g "step 2"` (motion on, plus the release under reduced
   motion). The size it added is recorded in `docs/PROGRESS.md`.
3. **Template family (Phase 8):** rough.js templates and dnd-kit zones for Ecocycle Planning
   first, then Agreement & Certainty and Critical Uncertainties; axis boards for Folding
   Spectrogram and STAR. Done (§4.6), proven by `pnpm test:e2e e2e/structure-surfaces.spec.ts
   -g "Ecocycle|Agreement & Certainty|Critical Uncertainties|Folding Spectrogram|STAR"`.
   The axis boards use projected pointer events rather than dnd-kit's axis modifier (§3).
4. **Canvas family:** Svelte Flow for Social Network Webbing, perfect-freehand for Drawing
   Together. Done (§4.7, §4.8), proven by `pnpm test:e2e e2e/network-map.spec.ts
   e2e/drawing-together.spec.ts`. ADR 32's licence rule was widened to the permissive family
   for Svelte Flow's d3 dependencies.
5. **Backlog structures:** the catalog's `[backlog]` structures plus Spiral Journal, one at a
   time and committed separately, so each shared primitive is built once: Spiral Journal
   (note status, circling, sharing only what is circled), Min Specs and Creative Destruction
   (struck or kept with a reason, marked by anyone in the group), Troika Consulting and Wise
   Crowds (roles within a group, the client's turned back with the consultants' notes held
   until the client turns round), Shift & Share (volunteer stations, audience groups rotating
   between them), 25/10 Crowdsourcing (1–5 ratings, blind card routing, a ranked reveal; runs
   from six people). Done (§4.6), each structure in its own commit, proven by its own spec under
   `e2e/` (`spiral-journal`, `min-specs`, `creative-destruction`, `troika-consulting`,
   `wise-crowds`, `shift-and-share`, `twenty-five-ten`).

## 6. Risks and fallbacks

| Risk | Mitigation | Fallback |
|---|---|---|
| Motion and dnd-kit fight over `transform` (§4.4) | Cancel the layout animation on drag start; measure from the visual rectangle | GSAP Flip + Draggable, which treat drag and layout as one system. GSAP's licence is a free proprietary licence, not open source, so adopting it needs its own ADR. Last resort: React, where Motion's `drag` and `layout` share one transform |
| `flushSync` inside `animateLayout` misses Svelte updates | Spike covers a full step advance | Measure-then-animate by hand around `tick()` |
| dnd-kit is pre-1.0 | Pin an exact version; all dnd-kit calls stay inside `NoteBoard` and the zone component | The vanilla `@dnd-kit/dom` API underneath is shared, so a Svelte-binding break is local |
| Motion and the test suite | Functional e2e runs with `reducedMotion: 'reduce'`; one visual spec runs with motion on | — |
| Vanilla Motion has no exit animations | Svelte `out:` transitions | — |

## 7. Considered and rejected

| Option | Why not |
|---|---|
| tldraw | Production needs a licence key; the free hobby licence is discretionary and requires a watermark on the canvas; self-hosters each need their own key. Conflicts with ROADMAP principle 2 and catalog §1.4. See ADR 32 |
| Excalidraw | No custom element types (excalidraw#4957 open since 2022, #8184 closed as not planned), so cards with dots, seals and stamps cannot be built |
| Quickdraw | Draws on a 2D canvas with no ARIA; custom shapes are only on its roadmap |
| Plait | No Svelte binding; the React board is a single prerelease |
| BlockSuite / AFFiNE edgeless | The standalone packages are no longer published regularly (last `@blocksuite/affine` release 2025-07) |
| Konva, Fabric.js, PixiJS, Leafer UI | Canvas drawing libraries: we would rebuild a whiteboard and lose DOM accessibility, buttons on cards and test ids |
| Pragmatic drag and drop | Built on native HTML5 drag, so the browser draws the drag ghost: no tilt or shadow lift while held (catalog §2.1), and free placement is awkward |
| interact.js | No keyboard path built in |
| Swapy | GPL-3.0 |
| Migrating to React for Motion | No longer needed: `animateLayout` brings Motion's layout and shared-element animations to plain DOM |
