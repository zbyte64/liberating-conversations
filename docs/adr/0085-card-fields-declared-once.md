# 85. Card fields are declared once, and each layer derives from the declaration

Status: accepted. Records the first
small move picked by the Small-Batch Strategy string (`research/strings/small-batch-friction.json`)
for the friction of changing the system: a field added to a card has to be threaded through
every layer by hand.

## Context

A card value (`Artifact`, `packages/engine/src/model.ts`) has 48 fields. Each new field has to be
written into, by hand:

- carry (`carry.ts`), which copied about 40 fields one by one, some as is, some one level deep,
  and some only onto notes;
- privacy (`privacy.ts`), which listed the 27 fields a hidden copy leaves out;
- ledger seeding, checking and copying (`ledger.ts`);
- readable lines (`readable.ts`);
- the views (`agent-peer` `project-view.ts` and `view/types.ts`), which also strip fields from
  hidden placeholders;
- the ledger data schema (`structures/src/ledger.ts`), the generated JSON schemas and the spec.

The last four features show the cost:

| Commit | Field | Files changed |
|---|---|---|
| `79fb5a09ff` | `followUp` | 54 |
| `06dbc72d63` | `folded` | 34 |
| `fab4776926` | `presence` | 23 |

ADRs 0082–0084 add about six more fields. The step that hurts is the one a reviewer can't see: a
field left out of carry quietly disappears at the next rung, and a field left out of privacy's
blank list reaches a viewer who may not read the card. Neither fails to compile or fails a test.

## Decision

### 1. One registry, checked by the compiler

`packages/engine/src/card-fields.ts` declares every `Artifact` field in `CARD_FIELDS`, each with:

- `carry`: `set` (carry computes it), `copy`, `object` (one-level copy), `list` (copied list,
  object entries copied one level), `notes` (only onto a notes artifact) or `drop`;
- `hidden`: `keep`, `blank` or `empty` (the text).

The object `satisfies { readonly [K in keyof Artifact]-?: CardFieldRule }`, so adding a field to
`Artifact` without declaring it, or declaring one that doesn't exist, is a compile error. The
compiler is the tripwire; no test lists the fields again.

### 2. Carry and privacy derive from it (done)

- `carry.ts` hands the computed fields (identity, owner, scope, text, `bornStepId`, `held`,
  `updatedAt`) to `carriedCard`, which builds the carried value and copies the rest. The
  per-field comments moved to the registry.
- `privacy.ts` hides a card with `hiddenCard`, which removes every `blank` field and empties
  `text`.

Behaviour is unchanged: the rules reproduce the old hand-written lists field for field. Key order
is unchanged too. The session export golden file pins it, so the registry lists fields in the old
carry order, and `carriedCard` writes them in that order.

### 3. Views derive from it (done)

Two more rules answer the view questions:

- `withheld`: what a withheld card's placeholder keeps for everyone but its author (`keep`,
  `strip`, `empty`). It differs from `hidden` on purpose. A placeholder keeps the record marks
  (`decision`, `ledger`) so a withheld decision stays protected, and strips `deleted` so setting a
  withheld card aside doesn't make the placeholder vanish (ADR 0064 §1). `project-view.ts` builds
  it with `withheldPlaceholder`.
- `view`: `copy`, `object`, `own` (the projection renames or derives it, like `due` → `dueDate`
  or `folded` with authors' names) or `none`. `NoteCardView` and `ArtifactView` spread
  `viewFieldsOf(value)` instead of copying 22 fields each by hand. The exported type
  `CardViewFieldsDeclared` picks every `copy`/`object` field from both view types, so a field
  shown in views but missing from a view type is a compile error.

This fixed one gap of exactly this kind: `NoteCardView` declared `presence` (ADR 0081), but the
projection never filled it in. The narrower projections (placement rows, harvest, clusters) keep
their own short lists.

### 4. The ledger derives from it (done)

`ledger` is one of these rules:

- `set`: text, author and time;
- `copy`;
- `person`: a peer id on the card, a `{ name, peer?, key? }` in the file;
- `record`: only from a consent decision or a ledger-carried record (ADR 0063 §2, ADR 0071 §1);
- `presence`: a copied snapshot;
- `mark`: only `addressed` and `retired`;
- `none`.

`ledgerOf` exports an entry and `seedLedger` reads it back by walking the ledger fields with
those rules, in the old key order. A cross-kind import's provenance still overrides the file's
(ADR 0073 §6).

`ledgerSeedIssue` checks each field with `ENTRY_FIELD_ISSUES`, a map that `satisfies` one check
per ledger field. Its keys run in the old order, so error messages are unchanged. Two type checks
tie the shapes together:

- `LedgerEntryFieldsDeclared` requires the engine's `LedgerEntry` to have exactly text, by, at and
  the ledger fields.
- `ledger.test.ts` requires the published `@libcon/structures` entry schema to have the same keys.
  The engine may not import the structures library (`agnostic.test.ts`), so this check lives in
  the test.

A new ledger field therefore needs a registry rule, a check, the engine type and the schema.
Missing any one is a compile error.

### 5. Readable lines derive from it (done)

`readable` is `tag`, `own` or `none`. `own` covers fields a line shows another way: the credit,
the source in a card line, folded cards, the `[presence]` suffix, and `statusBy` inside the
retired tag.

`boardNoteLine` builds its tags from `BOARD_NOTE_TAGS`, a map that `satisfies` one formatter per
`tag` field, in display order. A field marked `tag` without a formatter is a compile error, and
so is a formatter for a field not marked `tag`. Output is unchanged.

### 6. Decisions, side-board notes and ledger commitments derive from it (done)

A second look at what was still hand-written found three more places that copied fields:

- **`decision`** (`copy` or `none`): what an agreed proposal hands its recorded decision. It was
  copied by hand in five places:
  - `ConsentCardState`;
  - its builder in `consent.ts`;
  - the board input and the step's decision card in `commands/decisions.ts`;
  - `AgreedDecisionInput` and `recordAgreedDecision` in `ledger.ts`.

  Both types now extend `Pick<Artifact, DecisionField>`, and all three builders spread
  `decisionFieldsOf`. A proposal field like ADR 0083's trigger reaches the decision by setting
  one rule. `presence` is computed at recording and `retires` is acted on, so neither is marked
  `copy`. `reviewBy` is stamped with the proposer.
- **`board`**: the side-board note view (`BoardNoteView`), with the same values as `view`.
  `boardFieldsOf(placeholder ? withheldPlaceholder(card) : card)` replaces 11 guarded copies.
  Running a placeholder through its `withheld` rule is exactly what the guards did: everything is
  dropped except `zone`. `BoardNoteFieldsDeclared` makes a `board` field missing from the view
  type a compile error.
- **`commitment`** (`set`, `copy` or `none`): an open commitment in the ledger (`due`,
  `provenance`).
  - The two export paths and the seed spread `commitmentFieldsOf`.
  - The checks run through `COMMITMENT_FIELD_ISSUES`, with messages unchanged.
  - `LedgerCommitmentFieldsDeclared` and `ledger.test.ts` tie the engine and published shapes
    to the registry.

  One visible change: a carried commitment's `provenance` now comes before `helpers` and `at`
  in the ledger file, not after them. Only cross-kind imports have it.

### 7. What stays hand-written, and why

- **Command input checks** (`notes.ts`, `boards.ts`, `command-builders.ts`, the bridge's
  options). Each check is the field's own meaning: "none yet" normalisation, https-only
  sources, calendar dates, who may set the field. A registry rule couldn't say that without
  becoming a second programming language. The risk worth guarding is a field accepted and then
  dropped. Each feature's command tests cover that, because they post the field and read it
  back.
- **Narrow surface projections**: placement rows, harvest, clusters and verdict tallies. Each
  shows the few fields its surface draws: harvest a name, text and source; a verdict card its
  rule marks. A new field leaving them out is the right default. Adding a column for each would
  make every field answer questions that are almost always "no", which is the friction this ADR
  removes.
- **Web components that draw a field.** How a field looks is a design decision, made per surface
  and checked in the browser. The registry ensures the field reaches the view; whether and how
  it is drawn belongs to the feature's UI work and its end-to-end test.

## Consequences

- A new card field costs one registry line with nine answers, plus its own command checks and
  UI. Leaving it out of any of these by accident is no longer possible, because each is either
  derived or a compile error:
  - carry, privacy and the withheld placeholder;
  - the card views and the side-board view;
  - the proposal-to-decision hand-over;
  - the ledger's entries and commitments;
  - readable tags.
- What stays hand-written, and why, is listed in §7.
- The rules are data, so a test or a spec generator can list them. The spec's per-field
  carry and privacy notes can later be generated from the registry instead of written by hand.
- Fields with special carry logic (`held`, `bornStepId`) stay as code in `carry.ts`, marked
  `set`. If more fields need a special case, this design needs another look.
