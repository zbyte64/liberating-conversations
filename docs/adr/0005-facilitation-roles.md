# 5. Facilitation: human or agent, separate from holding state

## Context

A group may want a person to drive the flow, an agent to drive it, or both. Mixing "who
runs the meeting" with "whose browser holds the state" couples two unrelated decisions and
breaks agent-run sessions.

## Decision

Keep two roles apart:

- **facilitator** — who drives the flow (advance steps, adjust timers, post prompts). One
  or more, human or agent.
- **state-host** — who holds the authoritative state. Exactly one peer; a technical role.

Handing facilitation to an agent needs only the host's approval.

## Consequences

- An agent can facilitate while a human browser keeps the state, or the reverse.
- Agent-run sessions (Phase 6) work when the bridge holds the state host role.
- The UI can show facilitation badges without implying state ownership, and migration can
  move state without changing who facilitates.
