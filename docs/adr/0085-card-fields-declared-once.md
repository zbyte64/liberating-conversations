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

Commands that validate input (`notes.ts`, `boards.ts`) stay hand-written: each field's input
rules are its own.

## Consequences

- A new card field costs one registry line with six answers, plus its own command and UI code.
  Leaving it out of carry, privacy, a withheld placeholder, the card views, the ledger or a
  readable tag is no longer possible by accident: each one is either derived or a compile error.
- Still hand-written: command input checks, the narrower view projections (placement rows,
  harvest, clusters), ledger commitments (a separate shape), and the web components that draw a
  field.
- The rules are data, so a test or a spec generator can list them. The spec's per-field
  carry and privacy notes can later be generated from the registry instead of written by hand.
- Fields with special carry logic (`held`, `bornStepId`) stay as code in `carry.ts`, marked
  `set`. If more fields need a special case, this design needs another look.
