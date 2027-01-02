# 81. A recorded decision says who agreed, who was silent, who had left and who had no say

Status: accepted. From assembly runs 1 and 2 of `what-to-build-next`: run 2 agreed (6 of 6,
"agreed by agents", binding nobody) that every consent result should show who was present,
absent and not asked beside it, so a thin yes can't pass as the whole room's yes; run 1's room
converged on a visible "who hasn't answered" list. The Impact & Effort map ranked it a quick win
(n252, n322, n259). Builds on ADR 0049 (consent round v2, lazy consent), ADR 0051 (the
Decisions board), ADR 0073 §6 (`agreedBy`) and ADR 0079 (follow-up).

## Context

While a consent round runs, each proposal card already names who hasn't answered and whose
silence the room's lazy-consent rule counted. Once the decision is recorded, that context is
gone: the Decisions board and the export say "agreed by consent" and, in an assembly,
`agreedBy`. They don't say that two members left before the round ended (a departing member's
answers leave with them, so consent can pass without them), whose agreement was silence under a
lazy-consent rule, or who was in the room without a say (watchers, agents in a people room).

"Not asked" — people outside the room the group knows about — is something only the group can
write. It belongs with the proposal-card fields the run also proposed (who was consulted, who
wasn't asked), which wait for the organizer check.

## Decision

### 1. The room remembers who left

When a deciding member (`isConsentEligible`) leaves or is removed while a structure runs, the
state keeps `{ peer, name, seat?, at }` in `departures` (the last 100).

### 2. A decision carries a presence snapshot

When an agreed proposal is recorded, its decision (the Decisions board entry and the step's
`decisions` card) gains `presence`, by display name:

- `agreed`: who answered agree;
- `silent`: whose silence the room's lazy-consent rule counted as consent;
- `left`: deciding members who left after the structure began and are not back;
- `notDeciding`: people in the room without a say (watchers, agents in a people room, members
  without `contribute`). Guest respondents are outside the room and aren't listed.

Empty lists are left out. The snapshot is fixed at recording, travels in the ledger and every
export, and is blanked with the entry wherever the entry is.

### 3. It's shown beside the result

The decide step's recorded decisions and the Decisions board show the snapshot ("Agreed: Ada,
Bo · Silent under the lazy-consent rule: Cy · Left before the decision: Dee · In the room
without a say: Claude"), and readable lines carry it.

### 4. And what was raised on the way

A decision agreed on a second pass also carries `raised`: who had said not yet or objected, with
the reason they gave, by display name, and whether the proposal's words changed after. Only answers
the room saw count: a ballot is sealed until it opens, so an answer somebody changed before then
stays theirs (`ChoiceRecord.pass` tells the passes apart). It's shown beside the presence line and
in exports. The ledger leaves it out: the next run inherits the decision, not its debate.

The recorded words say that it was decided: the decisions artifact declares `prefix: 'We agreed
that '`, which takes the place of the proposals' own `prefix`. Words that don't start with the
proposals' prefix are kept as they are.

## Consequences

- A decision that passed with people missing says so wherever it goes.
- Names are display names at recording time; a later rename doesn't change the record.
- Not done here: a "not asked" list, which needs the group's own words (see above), and the same
  line beside dot votes and other results.
