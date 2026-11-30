# Free-tier usage: one-hour, 30-person session

> **Status: method and limits documented; the measured figures are pending.**
> This page fills in from a *successful* run of `pnpm test:swarm` (`swarm/run.ts`), which
> starts the signaling Worker in workerd on this machine, joins thirty participants to one
> room, exchanges messages, drops one participant's network and repeats the run with P2P
> disabled. The harness's drop phase does not pass yet (see `docs/PROGRESS.md` 1.1), and the
> numbers below are deliberately left blank rather than estimated: nothing here is a
> production measurement, only a local one plus an extrapolation.

## What is counted, and where

The instrumentation never sits in the Durable Object's payload path:

- **Harness counters** (`packages/transport/src/swarm.ts`): each peer's socket is wrapped in
  the harness, so frames and ciphertext bytes sent and received are counted on the client
  side; the relay it talks to is unchanged.
- **Room counters behind `GET /metrics`** (`workers/signaling/src/room.ts`): per room, in
  memory, numbers only — upgrade requests, client frames in, frames out, and a one-minute
  sliding window. They are ordinary counters incremented next to the routing code; they never
  inspect a frame's contents, and the Durable Object still never touches storage
  (`pnpm test` proves that). `/metrics` only returns numbers for the room IDs named in the
  runtime variable `CONFIG_ROOM_IDS`, which the harness sets.

## Extrapolation

The harness reads the relay's sliding window after a settled room has been exchanging
messages, multiplies its frames-per-minute rate by 60, and reports the result per peer-hour.
Every participant talks in every round, so the harness is the *busiest* case; a real session
where people take turns should sit well below it. The extrapolation is a local measurement
times sixty, not a prediction.

## Measured traffic per phase

**Pending a successful `pnpm test:swarm` run.**

| Phase | Relay frames (window) | Upgrade requests | Extrapolated per peer-hour |
| --- | --- | --- | --- |
| P2P enabled | pending | pending | pending |
| Forced relay (P2P disabled) | pending | pending | pending |

## Cloudflare free-tier limits (read 2025-11-30)

Cloudflare's published limits, from its pricing and limits pages:

| Resource | Free-plan limit | Source |
| --- | --- | --- |
| Workers requests | 100,000 per day | <https://developers.cloudflare.com/workers/platform/pricing/> · <https://developers.cloudflare.com/workers/platform/limits/> |
| Worker CPU time | 10 ms per invocation | <https://developers.cloudflare.com/workers/platform/limits/> |
| Durable Objects requests | 100,000 per day (SQLite-backed classes) | <https://developers.cloudflare.com/durable-objects/platform/pricing/> |
| Durable Objects duration | 13,000 GB-s per day | <https://developers.cloudflare.com/durable-objects/platform/pricing/> |
| Durable Object SQLite rows read / written | 5,000,000 / 100,000 per day | <https://developers.cloudflare.com/durable-objects/platform/pricing/> |
| WebSocket messages received (client → server) | 1 MB / day (free plan) | <https://developers.cloudflare.com/durable-objects/platform/pricing/> |

These were read from the pages above on 2025-11-30 and change over time; re-read them before
relying on a number. The Durable Object never reads or writes SQLite rows, so the row limits
do not apply to this design (the class is SQLite-backed only because the free plan requires it).

## Reading the comparison (once the numbers exist)

- **Requests.** Each participant opens one WebSocket; one room is one Durable Object for as
  long as anybody is connected. Thirty participants for an hour cost a few hundred requests.
- **Messages.** On the free plan every frame a client sends is a billable message. In
  forced-relay mode every chat line and clock ping travels through the Worker in both
  directions; with P2P enabled, chat moves to the data channels and the Worker sees only
  joining, presence and occasional signaling.
- **Where the headroom is.** The relay is the expensive path by design (ROADMAP §7 "Free-tier
  limits"); self-hosting keeps all of it on the organiser's account.

## Reproduce

```bash
pnpm test:swarm                     # both phases; writes this file
SWARM_BROWSERS=0 pnpm test:swarm    # headless participants only
```

The harness prints a summary, exits non-zero on any failure, and kills every child process it
started.