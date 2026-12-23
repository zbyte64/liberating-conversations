# 50. Role-scoped writer, person cells, derived roles and Selection Process

## Context

The sociocracy study (`research/catalog/sociocracy.md` §7 and §10 recs 2 and 6) found two
gaps in the 2026-12-22 engine. First, a step could restrict an artifact to the facilitator
(`writer: 'facilitator'`) but not to the people holding a role in that step: the client of a
rotation, the spotlight's client, people seated in an open-seat circle, or a derived holder
such as a nominee. Proposals drafted by tuners, picture-forming synthesis and the nominee's
own answer need that scoping without turning a facilitator into the author.

Second, Selection Process — choosing a person for a role openly, on reasons, by consent — had
only a workaround. The nomination grid could be built from notes and text columns, but a
nominee was free text so no tally could be trusted; nothing derived a proposal from the
tally; and no step could be written by the nominee alone after everyone else consented.

The democratic boundary matters here (catalog README D1–D6): a facilitator or agent must not
choose a person. The proposal must come from the room's nominations by a published rule, the
nominee must step aside for the room's consent, and the nominee must answer last. Silence
never counts as consent. Colour still means the note's author, amber still means now.

## Decision

### 1. `writer: 'role'` and `hiddenFrom: 'role'`

`StepArtifact.writer` becomes `'facilitator' | 'role'` (absent means anyone admitted). A
`writer: 'role'` artifact accepts writes only from the step's role holders:

- `roles.pick: 'rotate'`: the client of the sender's group (every group's client for the
  helper);
- `roles.pick: 'chosen'`: the round's spotlight client;
- `roles.pick: 'open'`: the seated people of that step (agents never sit);
- `roles.pick: 'derived'`: the computed holder (below).

A `role` writer requires the step to declare `roles` (schema validation). The engine helper
`roleHoldersOf(state, step)` is the single source of truth, exported from `@libcon/engine`,
and every write path that already honoured `writer: 'facilitator'` goes through the same
`writerRefusal` check. A facilitator who is not a role holder is refused too: a facilitator
cannot write the nominee's answer or pick a person.

`hiddenFrom` gains `'role'`, meaning the step's role holders cannot see or write the artifact
(the nominee steps aside for the room's consent, and reads it after the step ends). It uses
the same role-holder helper and view predicate as `hiddenFrom: 'client'`. The schema accepts
either hidden value only on a step declaring `roles`.

Consent eligibility resolves the hidden role holder from the step's `roles.from` declaration,
collapsing carried copies to each owner's latest value and excluding agents, guests, banned
and departed peers; looping back to a change round therefore keeps the right nominee out of
the consent.

`roles.seats` minimum drops from 3 to 1, so an open-seat circle may have one seat; the
`pick: 'open'` shape and engine rules are unchanged. Plan and string summaries record the new
`writer` and `hiddenFrom` values. A `readOnly?: true` artifact declaration keeps a carried
artifact frozen: declarations can still be inspected and carried, but every write or choice
on it is refused (`invalid`), and plans, string files and summaries keep the flag. Frozen
grids are omitted from the facilitator summary's writable-grid path so a read-only grid is
never described as writable.

### 2. Person-valued grid cells

`gridColumnSchema.cell` gains `'person'`: a cell holds a peer id picked from the room roster.
`setCell` refuses a non-member (`unknown-peer`), an agent (`agents-excluded`), and a guest
(`invalid`, "a person cell picks a human, not a guest"); picking oneself is allowed. A
facilitator may relay a human's own pick with `relayFor`, and the stored entry is attributed
to that human. When a socket id changes (rekey, reload or coalesced reconnect),
`moveIdentityReferences` remaps both `people` row keys and person cell values in states,
artifacts and outputs. The grid view model (`GridView`) gains `people` (eligible humans in
admission order, agents and guests excluded), `writer` and a whole-grid `writable` flag;
`GridColumnView.cell` and the step contract's grid input include `'person'`, and the contract
lists `people` as pure data. Readable output resolves a person cell to the person's display
name. The web `grid-board` renders a select of eligible humans for writable cells, names the
chosen person in each entry, and shows "Only … writes these cells." for a restricted grid.

`tallyPersonColumn(grid, columnId, values)` in `packages/engine/src/roles.ts` counts every
entry in a person column across rows, returning each nominated peer with their count and
whether they nominated themself (an entry in their own row naming them).

### 3. Derived role (`roles.pick: 'derived'`)

A step may declare `roles: { round: 1, pick: 'derived', from: { artifact, column, fallback? } }`:
`from.artifact` must be a grid artifact of the same step (carried into it when the tally
belongs to an earlier grid), and `from.column` a `person` column; `fallback` optionally names
a second grid artifact and person column of the step. The role holder is computed from the
revealed values (`held !== true`) by one published rule, exported as `SELECTION_RULE`:

1. most nominations;
2. a tie goes to a self-nominee among the tied (if any tied candidate nominated themself, the
   self-nominees remain);
3. still tied: a deterministic lot seeded by `sessionId`, string index, artifact and column
   ids (including fallback ids), and the sorted candidate ids (SHA-256; the chosen position is
   shown as a lot). The step id is deliberately absent, so applying the same rule in the
   proposal, consent, nominee and result steps of one selection picks the same person.

With `fallback`, the final nomination per row is the primary grid's person cell for that row
when present, else the fallback grid's cell for the same row (a change round: each person's
change if they made one, else their first nomination). There is deliberately no "current
holder" step, and no facilitator pick. `derivedSelectionOf(state, step)` returns the tally
(`counts`, `tied`), holder, method (`most | self-nominee | lot | none`) and the lot candidates
and chosen index; `FlowView` carries it as `selection` with the rule and display names, and
the web renders a `SelectionPanel` above the step (rule, tally, self-nomination marks, tie/lot
wording, proposed holder). `libcon://step` carries `selection` and `roleHolders` so an agent
reads the tally and holder rather than naming anyone.

The tally drops candidates that are no longer eligible humans (agents, guests, banned or
departed members), so a kicked person cannot remain the holder; `roleHoldersOf` likewise only
returns active humans for the other picks. The schema requires `round: 1`, `grouping: all`, and
the named artifact and column to exist with a person column; `from` is refused on any other
pick. Engine `roleInGroup` returns undefined for a derived step (its holder is not a client or
consultant).

### 4. Built-in: Selection Process

`selection-process` (28 min) ships in `packages/structures`, written in our own words and
attributed in `attribution` to SoFA's *Many Voices One Song* (Ted Rau and Jerry Koch-Gonzalez,
CC BY-SA 3.0) and Sociocracy 3.0's *Role Selection* (Bernhard Bockelbrink, James Priest and
Liliana David, CC BY-SA 4.0). Steps:

1. **Role and term** — the facilitator writes one `role` notes card (role sentence + term),
   `writer: 'facilitator'`, `versioned: true`, on the board in the role composer (the
   generic anchor composer is skipped so the card is not squeezed beside an empty board).
   Every later step carries the same declaration `readOnly: true` and the web pins it at the
   top of the board.
2. **Qualifications** — everyone adds qualification notes (`multiple`), then chooses
   agree / not-yet / object per qualification (`choice consent`, held, `step-end`), with the
   carried role card pinned above.
3. **Nominations** — held people-row grid `nominations`, `own-row`, columns `nominee`
   (person) and `why` (text), `reveal: 'step-end'`, written alone. Qualifications and their
   consent are carried into this step (and the read step) `readOnly: true` so the list stays
   visible while writing nominations.
4. **Read the nominations** — the carried grid shown read-only (`grid-board`, `readOnly`,
   read-only surface), with both grids frozen (`readOnly: true`), while the carried
   qualifications and their consent stay visible and frozen. There is no editable surface
   here; the generic step panels show what is carried.
5. **Change round** — first nominations stay visible, and a held grid `changes` with the same
   columns opens at step end; carried `nominations` is `readOnly: true`, and a blank change
   row keeps the first nomination.
6. **Derived proposal** — `roles.pick: 'derived'` with `from: changes.nominee` and fallback
   `nominations.nominee`; both grids are carried `readOnly: true` with no writer, so even the
   facilitator cannot edit them; the selection panel shows the rule, tally and derived holder.
7. **Consent** — held `choice consent` on the `role` card, `hiddenFrom: 'role'`: everyone
   except the nominee answers agree / not-yet / object, and the nominee sees "you step aside
   for this consent round; you answer next." The step declares
   `loop: { while: 'consent-unresolved', proposals: 'role', questions: 'change', resolve:
   'change' }`, so a not-yet or objection returns the room to the change round.
8. **The nominee answers** — `roles.pick: 'derived'`, the carried consent is visible and
   `readOnly: true` (the nominee cannot answer the room's consent after seeing it), and a
   `writer: 'role'` choice `answer` offers accept / not yet / object; a `writer: 'role'`
   commitment `term` (`due: true`) records the role holder's commitment to the term. Only
   the nominee can write either; others see them read-only with copy naming the role holder.
9. **Result kept with its term** — the role card, frozen grids, the read-only consent, the
   answer and the term commitment are carried and read back together in the room record.

`produces: ['term', 'answer']`; `serves: ['choose', 'commit']`; `tends: ['roles']`. The
generated playbooks include it, the design skill describes it as a building block and the
facilitate skill forbids the agent from proposing or naming a person (read `selection` and
`roleHolders` instead). The web reuses `grid-board`, `verdict-board` and the generic choice
panel, adding only the small `SelectionPanel` and the person-cell select in `GridBoard`;
`StepComposer`, `ArtifactPanels`, `GridBoard` and `VerdictBoard` show a restricted artifact
read-only with copy naming who writes it, and `FlowPanels` shows a read-only grid together
with the step's other artifacts after the grid surface is split out. `FlowPanels` pins the
role card at the top of every Selection Process step using `PurposeBanner`, and both the
generic panels and the anchor composer skip that pinned artifact so it is not duplicated.

## Consequences

- Additive schema and plans: `writer: 'role'`, `hiddenFrom: 'role'`, `cell: 'person'`,
  `readOnly`, `versioned`, `roles.pick: 'derived'` with `from`/`fallback`, and `roles.seats`
  down to 1. Older peers ignore the new declarations; `pnpm generate:schemas` and
  `pnpm generate:playbooks` must be run after schema or structure changes.
- One engine path decides role holders and one rule derives a nominee, so a custom structure
  can compose person cells, derived roles, frozen read-only artifacts and role-written
  artifacts without the engine naming any structure. A tie's lot is reproducible from the
  room, string and source ids alone and is stable across every step of one selection.
- Frozen grids and carried read-only artifacts prevent a facilitator from silently overriding
  the room's nominations or a nominee from answering the room's consent; the role card is
  versioned, carried read-only through the shipped structure and pinned at the top of the
  board. A custom structure that leaves it writable after consent still gets a new version
  that supersedes the old verdicts. Reloads and rekeys remap people-row keys and person cell
  values so a person keeps their nominations.
- Agents never see a derived selection or role holder on an `agents-excluded` step, so the
  facilitator bridge cannot turn a hidden tally into a person proposal.
- The derived rule never consults the ledger or a "current holder"; a selection starts from
  the room's nominations, and a change round is recorded as a second grid rather than
  mutating the first.
- The nominee cannot answer the room's consent (`hiddenFrom: 'role'` and `writer: 'role'` are
  enforced in the engine, not only hidden in the UI). Agents cannot fill person cells for
  anyone, sit in roles, or write role-scoped artifacts; the bridge exposes the tally and
  holder for reading only.
- `tallyPersonColumn` counts entries in a person column; a grid with several authors in one
  row counts each author's entry, while a fallback change tally reads one final nomination per
  row. Tests cover writer enforcement for rotate / chosen / open / derived, person-cell
  refusals, the tally and tie/lot determinism, the nominee-only step, the structure's
  validation and playbook generation, and the web grid person-cell view model.
