# 2. Group size (v1): up to ~30 peers

Proposed in ADR 0071: a working group chooses its own size by consent, within this cap.

## Context

The star topology puts the authoritative state host at the centre. Every additional peer
multiplies the message fan-out the host must do and the number of data channels it holds.

## Decision

Design and test for **about 30 connected peers** per room in v1. The Room Durable Object
rejects joins beyond 30.

## Consequences

- A star around the state host is enough; a mesh is not required.
- Load testing targets 30 peers (25 browsers plus the swarm in Phase 1).
- Larger groups are explicitly deferred; the backlog offers relay trees or sub-hosts per
  breakout group.
- The capacity constant lives in the Room DO (`ROOM_CAPACITY`), not in scattered UI copy.
