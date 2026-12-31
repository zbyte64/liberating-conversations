# 83. A pivot trigger is a consented decision with a check date, read against cited signals

Status: proposed. From the Probe-Based Innovation recipe (Pivot Triggers, Behavioural Probe,
Anatomy Of An Insight in `research/catalog/innovation-tactics.md`) and its two strings,
`research/strings/probe-decision-features.json` and `….readout.json`. Builds on ADR 0046 (the
ledger), ADR 0049 (proposals with a review date), ADR 0051 (due for review, retiring), ADR 0074
(card sources), ADR 0079 (who follows it up) and ADR 0081 (who was there).

## Context

The recipe sets a threshold in advance ("we pivot unless we see X when we do Y, by date"), runs a
small real probe, then reads what happened against the threshold. The catalog lists three gaps:

- a trigger artifact that holds a threshold and a check date, linked to an evidence check;
- a record of the probe and the signals it produced;
- a readout that keeps signals apart from the stories told about them.

Most of the pieces already exist:

- A Consent Round proposal carries a driver, a review date and a follow-up person. When agreed,
  it is recorded on a `keep: true` Decisions board, goes into the ledger, and comes back under
  "Due for review" on its date. That covers the trigger and its check date.
- A `next-step` commitment with `due` covers running the probe.
- `sources: 'required'` covers a signal that cites where it came from.

The strings use these pieces now. Three things are missing:

- **The trigger's parts are only words.** The assembled sentence becomes a proposal's text, so
  nothing can show "must see" beside the signals.
- **Nothing ties a signal in a later run to the trigger it bears on.** Ledger entries have no
  stable id.
- **The probe commitment isn't linked to the trigger it serves.**

The probe happens between two sittings, over days, so one string can't hold it. Two strings joined
by the ledger can: the readout starts when the trigger is due.

## Decision

### 1. A proposal may carry its trigger parts

A notes artifact may declare `trigger: 'optional'`. Its cards may then carry
`trigger: { mustSee, probe }`, each part 1–160 characters. A card with a trigger needs a review
date, which is the check date, and refuses `trigger` without one. Changing either part makes a new
version, as text does (ADR 0049). The decision and the ledger entry copy the parts. Consent Round's
proposals declare `trigger: 'optional'`.

The engine never evaluates a threshold. `mustSee` is the group's words, not a formula, and
whether it was seen is decided in the readout by consent.

### 2. Kept entries get a stable id

Every ledger entry gains `id`. It is the recording card's note id, kept unchanged when the entry
carries into later runs and imports. Old ledgers without ids get ids derived from board id,
author and time when read. Ids are unique per ledger.

### 3. Signals and commitments name the entry they bear on

A notes artifact may declare `bearsOn: '<boardId>'`. Its cards may then name one entry of that
board that is in the room (`bearsOn: entryId`). The author sets it, as with a source (D4). A
`next-step` commitment may name the entry it serves in the same way.

On the Decisions board, under Due for review, a due trigger shows:

- its `mustSee` and `probe`;
- the signals that bear on it, counted by provenance (ADR 0084);
- the commitments that served it, and whether they were done.

The readout string starts from this view.

### 4. The verdict is the room's

Keeping, adapting or stopping is an ordinary Consent Round proposal that retires or re-dates the
trigger (`retires`, ADR 0051) and names who follows it up. Nothing passes, fails or retires on its
own when the date arrives.

## Consequences

- Pivot Triggers, Behavioural Probe and Anatomy Of An Insight run as two strings joined by the
  ledger, with the trigger visible beside its evidence. The string's `x-pivot-trigger` keeps its
  sentence builder; the proposal composer gains two optional trigger fields.
- Every place an entry field travels needs the new fields: ledger schema and seeding, `carry`,
  privacy blanking, readable lines, views and the spec. The ledger schema bump must keep reading
  old files.
- Not done here: probe records outside the room (screenshots, call audio). A signal cites them by
  link or text, as in ADR 0074.
