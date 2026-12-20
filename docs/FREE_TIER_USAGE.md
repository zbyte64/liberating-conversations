# Free-tier usage: one-hour, 30-person session

**This is a local measurement plus an extrapolation, not a production measurement.** The
numbers come from `pnpm test:swarm` (`swarm/run.ts`), which starts the signaling Worker in
workerd on this machine, joins thirty participants to one room (headless Node peers plus, when
Chromium is available, Playwright browsers), exchanges messages, drops one peer's network and
lets it reconnect, and then repeats the run with P2P disabled. No Cloudflare account was
involved and no deploy happened (see the user's standing instruction to validate locally).

## What is counted, and where

- **Harness counters, the primary measurement** (`packages/transport/src/swarm.ts`): every
  peer wraps the platform socket it was given and counts frames and ciphertext bytes sent and
  received. The transport and the Worker are unchanged for this: the counting happens at the
  edge of the harness, never inside the relay's payload path, and no plaintext is ever seen by
  a counter.
- **Relay counters, for a server-side cross-check** (`workers/signaling/src/protocol.ts`):
  per-room, in memory, numbers only — upgrade requests, client frames in, frames out, and a
  one-minute sliding window. A frame increments one integer and two timestamps when it arrives
  and one integer when it is written; its content is never read for this (the relay cannot read
  it: the payload is ciphertext). The numbers live behind `GET /metrics`, which only reports
  rooms named in the runtime variable `CONFIG_ROOM_IDS` and is not part of the room's own
  routing. Nothing is stored — the Durable Object still never touches storage, which
  `pnpm test` proves by running the real class against a storage object that throws.

## Measured traffic per phase

| Phase | Relay frames in / out (measured, whole phase) | Successful upgrades | Extrapolated for a one-hour session (whole room) | Messages received by peers (measured) |
| --- | --- | --- | --- | --- |
| P2P enabled | 60 in / 177 out | 30 | 3600 in / 10620 out | 1067 |
| forced relay (P2P disabled) | 1185 in / 1302 out | 30 | 71100 in / 78120 out | 1067 |

Extrapolation: the relay's sliding one-minute window (`60000 ms`)
is a **rate** — frames per minute across the thirty-participant room — and a one-hour session
is that rate × 60. The result is for the whole room, not per peer: divide by 30 for a rough
per-participant figure. The upgrades column is the number of sockets that were actually
accepted during the phase (peers connect in the join phase, which is counted separately from
the settled window).

A real one-hour session with people taking turns is *not* the same load: the harness has
every participant talk in every round, which is the busiest case, so treat the extrapolation
as an upper bound for a chatty session and an overestimate for a real one.

## Comparing with Cloudflare's free tier (as recorded 2026-11-30)

Cloudflare's free-plan limits, as understood when this file was generated:

**These figures were not re-read from the live pages while generating this report** (this run
was offline, as the whole task is local-only). They are recorded with the date so a reader can
re-check them; the links are the authoritative source, and the figures below are those of the
free plan as last seen on the dates noted.

| Resource | Free-plan limit (as recorded) | Re-check at | Last verified |
| --- | --- | --- | --- |
| Workers requests | 100,000 per day | <https://developers.cloudflare.com/workers/platform/pricing/> | 2026-11-30 (from the worker's limits page, not re-fetched) |
| Worker CPU time | 10 ms per invocation | <https://developers.cloudflare.com/workers/platform/limits/> | 2026-11-30 (not re-fetched) |
| Durable Objects requests | 100,000 per day | <https://developers.cloudflare.com/durable-objects/platform/pricing/> | 2026-11-30 (not re-fetched) |
| Durable Objects duration | 13,000 GB-s per day | <https://developers.cloudflare.com/durable-objects/platform/pricing/> | 2026-11-30 (not re-fetched) |
| Durable Object SQLite rows read / written | 5,000,000 read / 100,000 written per day | <https://developers.cloudflare.com/durable-objects/platform/pricing/> | 2026-11-30 (not re-fetched) |
| Durable Object WebSocket messages | No separate limit: each incoming message is billed as 1/20 of a Durable Object request (100 messages = 5 requests); outgoing messages and protocol pings are free; each WebSocket connection is 1 request | <https://developers.cloudflare.com/durable-objects/platform/pricing/> | 2026-12-19 (re-read; the earlier "1,000,000 in / 1,000,000 out per day" row was wrong) |
| Service bindings (Worker → Worker) | No extra request charge | <https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/> | 2026-11-30 (not re-fetched) |

The room never reads or writes SQLite rows, so the row limits do not apply to this design (the
class is SQLite-backed only because the free plan requires it). An incoming WebSocket frame
counts against the **Durable Object requests** budget at 20:1, not against Workers requests;
the relay's "frames in" above are the closest local measurement of that number. Application
pings answered by `setWebSocketAutoResponse` (the 10 s leg ping) are not billed for duration;
the page does not say whether they count as incoming messages, so the leg ping is a possible
extra ~432 requests per socket per day.

Figure labels say "as recorded" for this reason: this report is produced by a local run, and a
local run cannot fetch Cloudflare's pages. Re-read the links before relying on a limit.

## Reading the comparison

- **P2P enabled:** 3600 frames in and 10620 out for one hour of the whole room (= 120 / 354 per participant). Billed as 3600 / 20 + 30 upgrades ≈ **210 Durable Object requests**, so the free plan's 100,000 requests per day hold roughly **476 one-hour sessions per day**. The 10620 outgoing frames are free.
- **forced relay:** 71100 frames in and 78120 out for one hour of the whole room (= 2370 / 2604 per participant). Billed as 71100 / 20 + 30 upgrades ≈ **3585 Durable Object requests**, so the free plan's 100,000 requests per day hold roughly **27 one-hour sessions per day**. The 78120 outgoing frames are free.

- **Upgrades** are Workers requests on the app's own origin: one per participant socket (30
  here), plus whatever the pages themselves fetch. That is far below 100,000 per day.
- **Where the difference comes from.** In relay-only mode every chat line, clock ping and
  lobby message travels through the Worker in both directions. With P2P enabled, chat moves to
  the data channels between peers and the room only sees joining, presence and signaling —
  the frames column drops by the ratio shown above.
- **Duration.** A room holds one Durable Object for as long as anyone is connected. Thirty
  participants for an hour keeps one object warm; there is no storage work to pay for.
- **Where the headroom is.** Self-hosting keeps all of this on the organiser's account; the
  relay fallback is the expensive path by design (ROADMAP §7 "Free-tier limits"). The
  extrapolation is the busiest case (everyone talks every round), not a typical meeting.

## Reproduce

```bash
pnpm swarm:report                # both phases, then regenerates this file
pnpm test:swarm                  # the same phases, read-only (writes .cache/swarm-usage.json)
SWARM_BROWSERS=0 pnpm test:swarm # headless only
```

`pnpm test:swarm` is what the acceptance checks run: it never modifies a tracked file, so a
run leaves `git status` clean. The document you are reading is produced from such a run by
`pnpm swarm:report` and committed.

The harness prints a summary, exits non-zero on any failure, and kills every child process it
started (the Worker is stopped in a `finally` block, and a process-exit guard kills the rest).
