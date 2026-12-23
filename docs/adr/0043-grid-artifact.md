# 43. Grid artifact and surface

## Context

The technique study (`research/THEMES.md` §9.3, §10.2 rec 2) found one layout missing across the
repertoire: a rows × columns table. Roles and expectations, peer appreciation, team values and
communication matrices all need rows that come from the room, fixed labels or a notes board,
and columns holding a tick, a short line or a small score. Two of those patterns also need a
democratic write twist: people write only their own row, or they write in everyone else's row
(a write-for-your-neighbour appreciation).

Before this, the product had sticky notes, lists, votes, choices and card placement, but no
way to say "whose row is this?" or "may I write in your row?". Modelling a grid as many notes
would lose the row/column identity and the write rule; a client-only table would leave agents,
exports and summaries blind to it.

The existing artifact rules still apply: the engine stays structure-agnostic, the schema is the
single declaration, ballots are held by default and every other kind is not, and colour on a
surface means its author.

## Decision

### 1. A `grid` artifact kind: rows × columns with declared cells

A step artifact may declare `kind: { kind: 'grid', rows, columns, scale?, write }`:

- **Rows** are one of `{ kind: 'people' }` (one row per member on the room roster, ordered by
  admission), `{ kind: 'labels', labels: [{ id, label }] }` (fixed rows) or
  `{ kind: 'notes', of }` (the live cards of a notes artifact of the same step).
- **Columns** are one to eight declared `{ id, label, prompt?, cell }`, with unique ids and
  `cell` one of `tick`, `text` or `score` (default `tick`). A tick is a boolean, a text is at
  most 140 characters, and a score is a whole number on the grid's declared `scale: { min, max }`
  (required when any column scores, forbidden otherwise).
- **Write rule** is `own-row` (a person writes only their own row), `others-rows` (a person
  writes in everyone's row except their own) or `any`. `own-row` and `others-rows` require
  `people` rows. A grid is participant-scoped; `writer: 'facilitator'` and `hiddenFrom:
  'client'` work as on other kinds.

A grid value is per author: its text is JSON `{ [rowId]: { [columnId]: value } }`. One author
owns one value; several authors in one cell keep separate entries (ticks count per author,
texts and scores stay one entry per author). The engine never merges authors. Rows are
resolved to ids: a peer id for people rows, a declared label id for label rows and a live card's
`noteId` for notes rows.

### 2. Engine: `setCell`, held reveal and hold/carry defaults

New command `setCell { artifactId, row, column, value, relayFor? }` (`contribute`; relayable
like `choose`/`placeCard`) sets or clears one cell for the sender. `value: null` clears the
sender's entry; a tick also accepts `false` as a clear. The event is `cellSet { artifact }`,
carrying the author's whole value so undo is another `setCell`. The engine validates the row
against the row source and write rule, the column against the declaration and the value
against the column's cell type. `postNote` refuses a grid (`invalid`) and names `setCell`.

A grid is **not a ballot**: `resolvedHold` is false unless `held: true` is declared, and a held
grid's default reveal is `release` (or the declared `step-end`/`gate`/`never`). Held values use
the same `heldFlag` and `release` path as other artifacts; after a release, later writes post
unheld. An undeclared grid does not inherit ballot-style step-end reveal.

Carry-over follows the ordinary rule for non-notes kinds: `carry: 'own'` (the default) or
`'group'` copies each author's newest value into a later step that declares the same grid id.
The values keep their row and column ids, so a later step resolves the same rows again (the
roster, the same label ids, or the notes cards carried under `of`). A structure that does not
want the grid later sets `carry: 'none'`.

### 3. Agent layer: view, contract and relay

`FlowView.grids` carries a resolved `GridView`: rows with labels and per-row `writable` under
the write rule (and facilitator/agents-excluded rules), declared columns and scale, whether
the grid is held/revealed, visible entries per cell with author names, the viewer's own
`mine` cells and a content-free cast count while held. Held values of others never enter the
view; the viewer sees only their own cells until release.

`stepContractOf` adds a `grid` input: write rule, resolved rows (people, labels or visible
cards; empty on an agents-excluded step), columns, optional scale and the 140-character text
limit — pure data, no presentation. `FlowSession.setCell` (and `ResilientFlow.setCell`) send
the command. The MCP bridge exposes relay-only `set_cell` (`relay`, `onBehalfOf`, never for the
agent itself) and includes `grids` in `libcon://step`.

Readable output (`readable.ts`) emits one line per written cell:
`Row — Column: value (Author)` (`ticked` for ticks, `n/max` for scores, quotes for text), with
row labels resolved from the roster, declared labels or card text. Summaries include grid
artifacts as curated output through the same `linesOf` path.

### 4. Web surface: `grid-board`

A new surface component `grid-board` renders each grid as a real `<table>` with a header row
and a row-label column, inline tick buttons, text inputs and score selects for writable rows.
Authors appear in their roster ink (colour names the author, never the state; tick controls
pair the check glyph with "Tick"/"Ticked"). Arrow keys move between cells; Alt+Arrow moves
out of text fields/selects. Under 48 rem the table becomes row-by-row cards with the same
controls. A held unrevealed grid shows an "Only you" tag with the eye-off glyph and when its
values open (or that only the author sees them). `surface.readOnly` hides the write controls
for a read-back step. A generic step with a grid and no declared surface still renders the
grid above its panels.

### 5. Built-in: Peer Appreciation

`peer-appreciation` ships as the first structure of our own that uses the kind. Its `write`
step is a people-row grid with one text column (`value`, "What I value in you") and write rule
`others-rows`; every person writes a line in everyone else's row. Its `read` step carries the
grid and declares the surface read-only so the room can read the wall together. `serves:
['connect']`, `produces: ['appreciations']`. The surface has its own glyph (`hand-heart`).

## Consequences

- Additive: a new artifact kind, one command, one event and one surface name; plans and string
  files record `grid` with rows, columns, scale and write rule. Older peers see the values as
  ordinary text and ignore the declaration.
- The engine has one path for grid rules; no structure id is special-cased. The built-in
  structure exercises `others-rows`, and tests cover all three write rules, cell types,
  clearing, held reveal, carry and readable output.
- Carrying a grid keeps values by row/column id; a definition that changes its row source or
  labels between steps should declare `carry: 'none'` or keep the ids stable.
- `pnpm generate:schemas` must be run to refresh `spec/schemas/` for the new kind and surface
  name; the generated JSON Schemas are checked in separately.
