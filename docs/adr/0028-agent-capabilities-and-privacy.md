# 21. Agent capabilities and privacy

## Context

Agents join the room as visible, admitted peers (ADR 0008). Two things follow that the human
room did not need:

- **Scopes.** An agent should not be able to do everything a host can; the host has to be able
  to say "read and contribute, do not reorganize, do not advance the session" and change that
  instantly.
- **Exclusion.** Some steps collect things people would not say in front of a machine (a
  personal reflection, a private commitment). The structures already declare which steps may
  be shared (`visibility`), and the room must honour that for an agent.

At the same time the room is end-to-end encrypted with one key per room (ADR 0009). Every peer
receives the same ciphertext, and the state host's replica is the room's memory.

## Decision

**Nine capabilities, and role is derivable.** `observe`, `contribute`, `organize`,
`facilitate`, `design`, and `host:admit`/`host:grant`/`host:kick`/`host:settings`. Commands
name the capability they need (`COMMAND_CAPABILITY`); `rolesOf` derives the label the UI shows.
Defaults at admission are the host's choice, but a knock that asks for nothing gets
`observe, contribute` (agent) or `observe, contribute, organize, design` (person); the person
default lost `facilitate` in [ADR 0030](0030-participants-do-not-facilitate-by-default.md).
A knock that asked for a scope list is admitted with exactly that list. An explicit list —
including an empty one — is used verbatim.

**Host protection follows the person.** The state carries `roomHost`: the peer the host duties
were delegated from. A delegate may not grant to or revoke from that peer, ever
(`cannot-target-host`), and host duties survive a state-host migration because the value is in
the state, not in the engine's process.

**Agents are grouped apart.** `groupsForStep` partitions the roster first: humans follow the
step's rule, each agent consults alone, and only an `all` step puts agents in the shared
group. Rotations seat humans only; an agent joining or leaving never moves a seat.

**Exclusion is enforced in three places, and the event stream is not one of them.**
`agents-excluded` steps refuse an agent's `postNote`/`vote` (`agents-excluded`), the view
filters what an agent reads (own values plus `all` steps), and the state host answers an
agent's `flow-snapshot-request` with `redactForAgent` (lobby and ban list removed, excluded
values removed, clusters and tags filtered). The MCP resource layer serves the same redacted
state. The `flow-event` broadcast is **not** redacted per peer: the room key is the trust
boundary, and a peer holding it can read the stream. This is the same social-contract shape as
`disableLocalSaving`: stated plainly in the UI, the spec and here, not pretended to be
cryptography.

**A bounded activity log is derived, not stored.** `memberJoined`, `capabilitiesGranted`,
`capabilitiesRevoked`, `kicked`, `lobbyDenied`, `settingsChanged` and the proposal/step events
are already numbered with a `by`; `activityOf` turns them into sentences for the room page and
the MCP resources. Nothing is duplicated in state, so the log survives migration and export.

**Rate limits are host-local.** One token bucket per peer on the state host (30 burst, 5 per
second by default), charged before validation so a refusal still costs traffic. Buckets are
runtime state, not in `SessionState`: a promoted deputy starts with fresh buckets, and the
reducer stays clock-free. The relay's own 300/60 limit is untouched.

**Design mode is pre-start and human-accepted.** An agent holding `design` may `proposeString`
before the session starts; the room shows a diff against the draft its browser would start, and
a human holding `design` accepts (the proposal's string replaces the carried string) or rejects
it. After `start` no proposal is accepted: the room is already running.

## Consequences

- A hostile agent can loop commands, so the host has a limit; a human clicking never reaches it.
- An agent's replica can still receive excluded ciphertext from the event stream. The room key
  is the boundary, and the ADR, the spec and the UI say so.
- Host protection is a hard refusal, including for a delegate holding every capability: the
  only way to change the host's scope is for the host to act.
- Deputy election excludes agents: a deputy replicates the whole room and may promote itself,
  and a machine must not become the room's memory by accident.
- More capabilities mean more UI: roster badges, per-member scope toggles, a lobby scope line
  and an activity log all read the same state, so there is one source of truth.