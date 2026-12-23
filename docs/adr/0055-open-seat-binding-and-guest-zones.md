# 55. Open-seat binding (`roles.sameAs`), closed seat records and guest note zones

## Context

The Focus-person review (catalog rec. 10) needs one person — the focus person who held the
single seat while writing their own feedback — to hold the later sum-up/plan seat too. Seats
are per step, and a facilitator can free somebody else's seat (`leaveSeat { peer }`), so
without a record of who held the first seat anyone could take the later one. A departure also
wipes live seats via `releaseSeats`, and a socket rekey changes a person's peer id.

At the same time, a guest reviewer could write a note into a zoned notes artifact but had no
way to choose its column: only `moveNote` set a zone, and guests cannot send `moveNote`.
`GuestAsk` carried no zones, `postNote` took no zone, and the guest page had no picker.

## Decision

### 1. `roles.sameAs` and closed seat records

A `roles` block with `pick: 'open'` may declare `sameAs: '<stepId>'`: the id of an earlier
open-seat step of the same structure (schema validation refuses unknown, later or non-open
targets, and refuses `sameAs` on any other pick). A later step with that binding accepts a
`takeSeat` only from someone who held the referenced step's seat when that step ended.

`OpenSeats` entries gain `closed?: string[]`. Whenever an open-seat step ends (`advanceStep`
leaving the step, including a loop return, or `finishStructure`), the engine emits a
`seatsClosed { stringIndex, stepId, seated }` event and the reducer copies `seated` into
`closed`. `seatsOf` still reports the live `seated` list; new helper `closedSeatsOf(state,
stringIndex, stepId)` reads `closed`. `releaseSeats` on a departure clears only `seated`, so the
record survives; `moveIdentityReferences` remaps both `seated` and `closed` on a rekey.
`takeSeat` refuses a person not in the referenced step's closed holders (`invalid`, "only
whoever held the `<stepId>` seat when it ended may sit here"). Leaving the referenced step
(`advanceStep` and the process-change skip path, through the shared
`sameAsSeatLeaveRefusal(state, step)` helper) is refused while that seat is empty and a later
step binds to it, so a bound seat cannot become impossible to fill; `finishStructure` remains
available. On the bound step, `OpenSeatsView.only` carries the closed holders so the room shows
"Only `<name>` can sit here" (or "No one can sit here. The facilitator can finish this structure" when the
record is empty). `structurePlanSchema` repeats the four `sameAs` checks (open pick only,
earlier step, existing target, target is open-seat) for custom plans. The engine records seat
holders, never a personal identity: who is the focus person is still the room's choice of who
sat.

### 2. Facilitator freeing a seat on a role-written step

`leaveSeat { peer }` by a facilitator (freeing someone else's seat for an absent person) is
refused (`invalid`) on any step that declares a `writer: 'role'` artifact. The seated person
leaves it themselves; a facilitator can still sit or leave their own seat.

### 3. Guest zones

`postNote` gains an optional `zone` field for zoned notes artifacts: the zone must be one the
artifact declares (`invalid` otherwise) and its capacity is respected (`zone-full`); the stored
card carries `zone`. `GuestAsk` gains `zones?: { id, label, prompt? }[]` built from the invited
notes artifact's zones. The guest page offers a column picker (with the chosen column's prompt)
when zones are present and sends `zone` with `postNote`; each guest card shows its column
label, and the command stays inside the guest's one-artifact scope. A guest invite
to a focus review's `feedback` artifact should also name `readBack: { stepId, artifactId }` for
the self cards and use a room title naming the focus person.

## Consequences

- Focus review binds `sum-up` to `self` (`roles.sameAs: 'self'`); whoever held the self seat
  when that step ended is the only person who can sit for the sum-up and write the plan. A
  rekey keeps the binding; a departure keeps the record but the departed id cannot sit.
- The plan and draft consent gates can now live inside the forming/review structures with a
  `loop` back to the draft/sum-up step; the starter strings are one-structure strings and no
  longer chain an open Consent Round propose step.
- Schema additions are optional (`roles.sameAs`, `postNote.zone`, `OpenSeats.closed`,
  `GuestAsk.zones`); plans and string files preserve `sameAs`; `seatsClosed` is a new event on
  the flow stream. Older peers ignore the optional fields.
- Tests cover the p2-tries-to-sit refusal, the closed record surviving departure and rekey,
  the facilitator `leaveSeat { peer }` refusal on a role-written step, guest zone offers and
  writes, the driver/dimensions consent loops, the draft/plan consent loops with versioned
  edits and confirmation, and the statement-builder surface beside the driver composer.
