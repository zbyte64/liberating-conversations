# 51. Ledger governance: review dates, retired entries, board zones and agreed decisions

## Context

ADR 0046 gave a room a ledger: kept entries on `keep` boards (parking lot, agreements,
decisions) and open commitments travel into a later run as a plain file or as the seed of a
cadence run (ADR 0048). Two gaps appear as soon as a group keeps decisions instead of assuming
they last forever.

A kept decision has no term. A policy agreed today may need review in three months, and
nothing in the ledger or in the cadence scheduler brings it back when that date arrives. A
group can delete an entry, but deleting loses the record that the policy once existed, and
there is no status meaning "no longer active, kept as history". The side boards are also flat
lists: a governance backlog (work waiting at a driver, a requirement, a proposal, a decision or
a review) is a pipeline, while zones existed only on step-level notes artifacts (ADR 0040).

Three constraints shape the answer, the same ones ADR 0046 started from:

- **The group owns its record; the author owns their words.** Keeping, editing and deleting a
  note stay with its author. Retiring a policy, scheduling its review and moving a shared board
  item along the group's pipeline are group marks on a shared entry — any admitted **person**
  may make them, and the event log names who did. An agent may make a retire, restore or
  review-date mark only by relaying a named person (`relayFor`, the ADR 0049 relay pattern).
- **A carried entry may outlive its author's presence.** A decision brought in from an earlier
  run can be owned by the synthetic `earlier` author when its original writer is not on the
  roster. Author-only review dates and retirement would make exactly those entries impossible
  to review or retire.
- **Nothing is judged or started by the facilitator or an agent.** Due dates are derived from
  the published rules and the host clock; a steward may offer a review, never start one on its
  own or settle whether a policy stays. A consent rule is changed only by a consent decision.

## Decision

### 1. Review dates and a retired status on board notes

`Artifact.review?: 'YYYY-MM-DD'` carries a side-board note's review date (validated as a real
calendar date, the same rule as a commitment's `due`), and `Artifact.reviewBy?: string` records
who set it, like `statusBy` records who set a status. `Artifact.status` accepts `'addressed'`
or `'retired'` (or none); a retired entry stays in the room record and in the ledger, but it is
not active: it is shown separately on the board, left out of the open count and out of
due-for-review, and does not occupy a zone's capacity.

Review dates are compared with the **UTC** calendar date of `now`: an entry is due on its date
in UTC. Date fields in the web UI are labelled "(UTC)", and the steward skill and agent
interface say so; this keeps the host clock comparison deterministic across browsers.

Commands (`contribute`):

- `postBoardNote { boardId, text, review? }` — the author may set a review date when writing
  the note (`reviewBy` is the author). `rule` is **refused** here (`invalid`, plain copy):
  only a consent decision creates a rule-bearing card (ADR 0049).
- `setBoardReview { boardId, noteId, review: string | null, relayFor? }` — sets or clears a
  note's review date; event `noteReviewed { artifact }` with `reviewBy`. An agent must relay a
  named person; a direct agent is refused `not-owner`.
- `markBoardNote { boardId, noteId, status: 'addressed' | 'retired' | null, relayFor? }` — now
  also sets or clears `retired`, with `statusBy`; event `noteMarked { artifact }`. An agent may
  retire or restore only by relaying a named person (direct `not-owner`). Retiring or restoring
  a note in a zone checks the zone's capacity first (`zone-full`), since retired notes do not
  occupy capacity. A card carrying `rule` refuses **any** `markBoardNote` status change
  (`invalid`): a consented rule is retired only through a consent decision's `retires` list.

Review, retirement and un-retirement are **group marks**, open to any admitted human
contributor (like `addressed`), not author-only. They never change the words, the Keep mark or
the deletion rules. The ADR argues this on purpose: a review date is the group's schedule for
noticing an entry, and retirement is the group saying a policy is no longer in force; a
carried entry's author may be absent or `earlier`, and a facilitator or agent must not decide
either for the group. The sequenced event's `by` keeps the trail (D5), and `statusBy`/`reviewBy`
make the attribution visible. The author still owns the text, edits, Keep and delete. Zone
placement is also a group mark (see §3) because a shared backlog's stage is group information,
not private placement.

`ledgerEntrySchema` adds `review`, `reviewBy` (a `LedgerPerson`), `status`, `statusBy` (a
`LedgerPerson`), `zone` and the optional `rule`; `ledgerBoardSchema` adds `zones`. Both schema
validation and `ledgerSeedIssue` require a real calendar date for `review`/`due` and require
every entry `zone` to be declared by its board's `zones`. `ledgerOf` reads status, review and
attribution and keeps retired entries in the ledger (they are record); `seedLedger` validates
and carries them, keeping same-room peers or carrying the attribution name for an entry from
another room. `ledgerOf` exports `rule` only from a card carrying a consent decision's
`decision` provenance, or from a ledger-carried rule record; an ordinary note's rule flag never
travels. Caps are unchanged: retired entries still count toward a board's 200-entry ceiling, and
a due-for-review entry is computed only from kept, visible, non-retired entries.

### 2. Due for review: computed by published rules, surfaced by the host

`dueForReviewOf(state, now)` (in `packages/engine/src/ledger.ts`) returns the kept, visible,
non-retired notes on keep boards whose `review` date is today (UTC date of `now`) or earlier,
in board declaration order then write order: `{ boardId, noteId, review }[]`.

The host records the answer as state `dueReviews` with event
`reviewsDue { entries }` (an empty list clears it); nothing is numbered when the answer has not
changed.

- A `start` (including one seeded with a ledger) and `startNextRun` run the check after the
  start is applied, so a carried entry already past its date is surfaced at once.
- The state host tick (`SessionHost.tick`) evaluates it alongside gate deadlines and cadence,
  so an entry whose date arrives while the room is open appears when a host is next present —
  the same promptness rule as a deadline. The event is replicated and logged like any other.

`FlowView` exposes `dueForReview` with each card's live words, author and `reviewBy` name. The
web room shows a "Due for review" section in the side-boards sheet (beside Open commitments),
adds only due entries not already counted as open to the boards badge, and offers two group
actions per entry: set a new review date (a draft plus an explicit "Set review date (UTC)"
button, never a command per keystroke, reset to the current date after a refusal) or retire
(two-step confirmation: Retire, then Confirm retire). The board list also shows each note's
review date and attribution ("review set by X", "retired by X") and a retired record section;
the zone picker resets to the note's current zone after an attempted move until the state
accepts it.

`libcon://progress` adds `dueForReview: [{ boardId, noteId, review }]` (ids and dates only, no
text); `libcon://ledger` serves the ledger document plus `dueForReview` with the entry views.
The steward skill instructs the steward to offer a review session (a short Evaluate-and-evolve
pass with the old entry carried in) taking the entry's cost into account, pointer-only, never
to start a review on its own and never to set a date or retire an entry without the group's
consent. Ordinary board tools (`set_board_review`, `mark_board_note`, with `onBehalfOf` when
the agent relays a named person) let it record what the group agreed.

### 3. Zones on side boards and the governance backlog preset

`sideBoardSchema.zones?: Zone[]` (1–12, reusing `zoneSchema`: unique ids, labels, optional
prompt and capacity 1–50). `BoardPlan` carries them; `string-file`, flow copying and state
cloning preserve them. Notes gain the existing `Artifact.zone`; the ledger carries each
entry's `zone` and its board's `zones`, and a board added from a ledger seed keeps them.

Command `moveBoardNote { boardId, noteId, zone: string | null }` (`contribute`, event
`noteMoved { artifact }`) places a shared board note in a declared zone or clears its zone.
Unlike step-level `moveNote` (an author placing their own card), any contributor may move a
board note: a backlog's stage is group information, and imported entries often have no present
author. A board without zones or an undeclared zone refuses `invalid`; a full zone refuses
`zone-full`; retired notes do not count toward capacity.

The web side board renders a board with zones as columns (with a trailing "No zone" column
only when active notes need one, keyed apart from any real zone id including `none`), offers a
zone picker on each note, and keeps retired entries in a separate "Retired (kept as record)"
list. The SideBoards surface (used by the Update backlog step) forwards both the review-date
and zone-move callbacks.

`GOVERNANCE_BOARD` is a built-in side-board preset in `packages/structures/src/templates.ts`:
id `governance-backlog`, label "Governance backlog", `keep: true`, prompt, zones Driver →
Requirement → Proposal → Decision → Review. `SIDE_BOARD_PRESETS` is the three shipped defaults
plus it; `SHIPPED_BOARDS` stays the default three boards a new draft carries, and the builder's
"Add a shipped board" list offers the preset (showing its pipeline). The preset is our own
wording for a common governance-backlog practice; no source text is copied.

### 4. Recording agreed decisions with a review date

`recordAgreedDecision(state, input)` is a pure engine helper exported from `@libcon/engine` for
consent decision-making (ADR 0049) and any other step whose group agrees a decision:

```ts
input: {
  text, by, at, boardId?, noteId?, review?, rule?: 'lazy-consent',
  retires?: [{ boardId?, noteId }],
}
```

It returns the events to emit: a `noteMarked` (retired) event for each superseded entry named
in `retires` (with `statusBy`), then an `artifactPosted` event for a note on the Decisions board
(`decisions` by default) carrying the review date (`reviewBy`), optional rule, and `kept: true`
only when the board is a keep board. Refusals: non-empty text cap, `by` that is neither on the
roster nor the owner of an existing card in the session record (`not-member`), valid date,
existing board (`unknown-artifact`), fresh note id, live targets for retire marks, and
`ledger-board-full` when a keep board already holds 200 kept entries.

Consent decision-making records agreed proposals through `recordDecisions { proposals, boardId?
}` and `decisionEventsFor(...)`: each newly agreed proposal card carries its own versioned
`retires` list (a notes artifact declares `retires: true` to enable it), and each decision
passes its card's `retires` to `recordAgreedDecision` so the retirement `statusBy` is that
decision's `by`; rule cards are retired only this way. The batch preflights the 200-entry cap
on a keep board (`ledger-board-full`), credits a removed proposer whose card still exists in
the record, and skips a single failing card rather than abandoning the rest of the batch. On a
string without a Decisions board the decisions go onto the step's `decisions` notes artifact
with the same `review`/`reviewBy`, `rule` and
`decision` provenance.

Agreed decisions are the group's record: a card carrying `decision` provenance cannot be
unkept by its proposer (or anyone) through `keepBoardNote` (`invalid`, plain copy) — it stays
kept on its keep board and enters the ledger. `recordAgreedDecision` sets `kept` only on keep
boards, so a decision recorded on an ordinary board is not tagged kept. A ledger only collects
entries on boards with `keep: true`; a string that wants its decisions in the ledger (and
seeded into later runs) marks its Decisions board as a keep board, which the design skill says
for consent strings.

### 5. Export and readable output

The ledger file carries `review`, `reviewBy`, `status`, `statusBy`, `zone` and `rule` per entry
and `zones` per board (schema regenerated; attribution is `LedgerPerson`). The Markdown session
export tags side-board entries with `retired by X` / `review YYYY-MM-DD` / `review set by X`
beside `kept` and `earlier`; the ledger summary and caps stay as they were.

## Consequences

- Strings without zones, review dates or retired entries behave exactly as before; existing
  ledgers validate because every new field is optional.
- A retired entry is retained in the ledger as record and never shown as active or due; a
  non-rule policy can be restored (status cleared). Deletion still removes an entry from the
  ledger. A consent rule card cannot be restored or retired by `markBoardNote`; a new consent
  decision retires it through `retires`.
- Review and retirement are group marks: the record names who acted (`statusBy`/`reviewBy`),
  but the engine does not pretend to verify a consent process. The skill and UI copy say the
  group decides, and an agent must relay a named person for retire, restore and review dates.
- Due-for-review is only as punctual as a present state host, the same as gate deadlines and
  cadence; a durable bridge host makes it prompt. The engine never starts a review string
  itself — that stays a group decision (and a facilitator's `start`).
- Tests cover review/retired/zone round-trip through `ledgerSchema` and cadence, due
  computation including the UTC date boundary and the host tick, run-start surfacing, zone
  move permission/capacity/refusals (including restore into a full zone and boards without
  zones), rule-card refusal/export/ledger carry/retire-by-consent, agreed-decision caps,
  removed proposers, unkeeping decisions, attribution export, web helper/component logic,
  builder preset shape and MCP tool/resource behaviour.
