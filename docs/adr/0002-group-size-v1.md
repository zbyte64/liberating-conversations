# 2. Group size (v1): up to 40 peers

Amended 2026-12-28: the cap went from 30 to 40 (see "Amendment" below). Proposed in ADR 0071:
a working group chooses its own size by consent, within this cap. Proposed in ADR 0077: past
the cap a group becomes more rooms, so relay trees and sub-hosts are no longer planned.

## Context

The star topology puts the authoritative state host at the centre. Every additional peer
multiplies the message fan-out the host must do and the number of data channels it holds.

## Decision

Design and test for **up to 40 connected peers** per room in v1. The Room Durable Object
rejects joins beyond `ROOM_CAPACITY`.

## Consequences

- A star around the state host is enough; a mesh is not required.
- Load testing targets a full room (`pnpm test:swarm` defaults to `ROOM_CAPACITY` peers).
- Larger groups are explicitly deferred; the backlog offers relay trees or sub-hosts per
  breakout group.
- The capacity constant lives in one place, `packages/protocol/src/capacity.ts`, which the
  relay, the engine's tests and the swarm import. It is not repeated in UI copy.
- The relay's per-socket budgets derive from it, because the hub's socket carries one frame per
  participant: burst `N(N + 1)` (a join storm of N is N(N + 1) / 2 roster copies) and refill
  `10N` per second (a full room drawing at ten strokes a second is 10 × (N − 1)).

## Amendment (2026-12-28): 30 → 40

The Open Chat Village (ADR 0073) has 31 agents. At 30 it could not fit in one room, and human
observers come on top of that. Nothing in the engine or the relay stopped at 30. The limits
that did were budgets sized by hand for 30:

- the hub socket's refill of 300 frames a second, which a full room drawing goes past from
  about 32 people;
- the burst of 1,000, which a join storm uses up at about 45 people.

Both now scale with the cap. Checked at 40:

- `pnpm test:swarm` joins 40 peers, drops one and re-admits it, with P2P and with forced
  relay;
- the 1-2-4-All, grouping and rotation tests run every roster size up to 40;
- a full room's drawing snapshot seals to about 186 KB, under the 256 KB frame cap;
- forced relay costs about 16 one-hour sessions a day on the free plan, down from 27
  (`docs/FREE_TIER_USAGE.md`).

The star still runs out somewhere around 50–60 people: roster broadcasts grow as N², and one
browser carries every copy. Past that, the relay trees or sub-hosts above are needed.
