# 4. Topology: star around an authoritative state host, with migration

## Context

Event-sourced commands need one place that orders them. Either every peer trusts every
other peer (expensive, hard to validate) or a single peer holds the authoritative state.

## Decision

Each room runs as a **star**: one **state host** holds the authoritative session state
(roster, roles, current step, groups, timers, artifacts, monotonic `seq`). Peers send
commands; the host validates, applies, and broadcasts sequenced events. Host migration is a
first-class feature, not an error path.

## Consequences

- One source of truth for steps, timers and groupings; conflict resolution is trivial.
- The state host is a bottleneck on weak devices; Phase 4 adds deputy replication and
  migration to move it.
- The DO is a relay and presence service, never the state owner.
