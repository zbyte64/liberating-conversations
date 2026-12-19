# 36. Per-step tempo and the reveal gate

## Context

Every step ran as a sitting: everyone in the room at once, a step timer capped at one hour, and
a facilitator advancing. Several structures work better when part of them happens in people's
own time (write a proposal overnight, place a held ballot during the week) and only the
discussion needs everyone together: *triage, then talk*. The unit of async is the individual
step: the same structure can run in one sitting or spread over days, so tempo belongs to the
step and a run must be able to change it.

ADR 0035 §3 defined held values revealed by a facilitator (`release`), at the end of the step
(`step-end`) or never. An async step has no "end" that someone is present to trigger, so it
needs a condition the room agrees on in advance.

This record covers a single cohort: the whole room is on one step. Per-cohort cursors (pairs
moving at their own pace) are a later decision.

## Decision

1. **A step declares `tempo`**: `sync` (the default, unchanged) or `async` with a **gate**. A
   string entry may override the tempo of any of its steps, so a run chooses whether a
   structure is a sitting or a span.
2. **A gate closes on** a deadline (an instant, or a time after the step opened), a quorum of
   contributors (a number, everyone, or everyone but *n*), everyone marking themselves done, or
   a facilitator's hand. `silence` says what the deadline means for people who wrote nothing:
   `abstain` closes the gate and records them as abstaining; `not-yet` keeps it open until the
   quorum is reached or a facilitator closes it.
3. **Closing a gate** stops writes to the step and releases its `reveal: 'gate'` values. Unless
   the gate asks to wait for a hand, the room then moves to the next step by itself; with
   `hand`, the room stays on the closed step until a facilitator advances (the spread is what
   the sitting talks about). Advancing an open async step closes its gate first.
4. **`reveal: 'gate'`** is a held value released when its step's gate closes. In a step that
   runs in sync (a run's override), it behaves as `step-end`.
5. **The state host evaluates gates**: on every command that could meet a quorum or the
   all-done condition, and on its own local tick for deadlines. The relay keeps no timers or
   alarms (ADR 0003): a deadline that passes while no host is in the room closes when a host is
   next present.
6. An async step runs no step timer. A person may start a personal timebox on their own
   device; the room does not see it.

## Consequences

- The wire is additive: new step and artifact fields, two commands (`markDone`, `closeGate`),
  gate events and a `gate` view; old clients ignore them.
- The engine still names no structure; a gate is a property of a step plan.
- A deadline is only as punctual as the presence of a host. A durable host (a bridge in
  `--host` mode) makes it punctual.
- The adaptive heartbeat's slow beat already covers rooms where only agents keep the host
  company; a room spending days in an async step with people present still beats live while
  they are there.
- Cohort tempo, personal invite links and persistence between sittings remain open.
