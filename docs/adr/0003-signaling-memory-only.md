# 3. Signaling: Worker + one Durable Object per room, memory only

Proposed extension in ADR 0072: a second memory-only object, the `Directory`, holds the
public catalogue under the same no-storage rule.

## Context

Peers need a rendezvous point to exchange SDP/ICE and, when P2P fails, a relay. The project
promises that the backend never stores or logs conversation content.

## Decision

A Cloudflare Worker routes each room to a single **Room Durable Object** that speaks
WebSocket. The object keeps only opaque peer IDs for connected sockets, **in memory**. It
never calls Durable Object storage APIs — no `ctx.storage`, no `state.storage`, no SQL
storage, no alarms. When the object is evicted, the room is gone.

## Consequences

- "The conversation disappears" is a property of the design, not a cleanup job.
- Reconnect after eviction starts a fresh room; the state host re-broadcasts its snapshot
  (Phase 4).
- Free-plan Durable Objects must be SQLite-backed, so the class is _allocated_ as
  `new_sqlite_classes` in `workers/signaling/wrangler.toml` — an allocation detail, not
  persistence. A unit test asserts no storage API is reachable from the DO.
- Observability is configured to keep message bodies out of logs.
