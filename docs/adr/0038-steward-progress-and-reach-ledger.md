# 38. Steward: completion projection and the reach ledger

## Context

An async room has a steward agent that reminds people, sends digests and books sittings through
the group's own channels (Slack, email, a calendar). Two things it needs are not safe to leave
to the agent alone:

- **Knowing who still has something waiting.** The most async-friendly steps (solo writing)
  are often `agents-excluded`, so the agent may not read them (ADR 0028).
- **Keeping pressure bounded.** Respecting people's energy means one nudge per gate and one
  digest per person per day at most. An agent that forgets, restarts or loops would break that
  silently.

## Decision

1. **Completion projection.** `libcon://progress` tells an agent, per human member, *that*
   they contributed (a count of their live values in the current step), whether they marked
   done, whether they are present, and their reach history. Never *what*: no text, ids,
   options or tallies. It is served on every step, including `agents-excluded` ones.
2. **The reach ledger is room state.** `recordReach { peer, kind: 'nudge' | 'digest' }`
   (`facilitate`) is recorded before a message is sent. The engine refuses a second nudge for
   the same member in the same step run, a nudge on a sync step or a closed gate, and a digest
   within 24 hours of the last one. A refusal means the message is not sent.
3. **Reaching out is visible.** Each recorded reach appears in the room's activity log ("the
   steward reminded Ada"), so the group sees the pressure applied, never the message content.
4. **Channels stay outside the room.** Which channel a person prefers, and the messages
   themselves, live with the steward, not in the room state.

## Consequences

- The rule holds across steward restarts and across several stewards, because the room
  enforces it rather than the agent's memory.
- A count is a small disclosure: an agent learns how many notes a person wrote in a step it
  cannot read. That is the minimum a pointer-only reminder needs.
- The ledger records intent, not delivery: a message that fails to send still uses the nudge.
