# 48. Cadence: recurring runs and a rotating asker

## Context

Some strings are held again and again: a weekly retro, a monthly check-in, a team health
check-in. ADR 0046 gave them a room ledger — kept entries on ledger boards and open
commitments — but starting the same string next week still means starting a fresh room, pasting
the string again and bringing a ledger file back by hand. The group also keeps asking "who
opens this time?", a question a repeating ritual answers better than a facilitator does.

Recurring runs must not blur into one endless session. Earlier outputs are the previous run's
record, not this run's board: they stay in the export people download, while the live room
starts with only what people chose to keep and the promises still open. And a schedule must
never start something on its own when the group asked for a hand start; the same presence rule
as a gate deadline applies when no state host is awake at the due instant.

## Decision

### 1. Schema and plan

`lsStringSchema.cadence?: { every: 'day' | 'week' | 'fortnight' | 'month', start: 'hand' |
'auto' (default 'hand'), asker?: 'rotate' }`. The optional field round-trips through string files
and the expanded string and is carried into `LsStringPlan`. The builder's string settings ask
for it as **Repeat** (No / Every day / Every week / Every two weeks / Every month), **Start the
next run** (By hand / By itself when due) and **Rotate who asks**. Starter templates ship
without cadence; a planner sets it when the string repeats.

### 2. Runs in state and `startNextRun`

`SessionState` gains `run` (1-based; absent means 1), `runs: [{ run, startedAt, endedAt? }]`
and `asker?: string`. A run starts with the usual `sessionStarted` event, which gains optional
`run` and `asker`; folding the run facts into that event keeps one apply per run rather than a
second ordering step before it. `summarized` with `summary.last` stamps the current run's
`endedAt`. Changing the asker emits `askerSet { peer }`.

Command `startNextRun {}` (`facilitate`) is refused `no-cadence` when the string has no cadence
and `run-not-finished` unless the string's closing summary is up (`stopped`). It computes
`ledgerOf(state)` and seeds a fresh run of the same string through `seedLedger` — the same
path as `start { ledger }`, in the same room, so ledger owners who are still on the roster keep
their ownership. It keeps the roster (including seat hashes), the string (with any ledger
boards added to it), settings and bans. It resets the per-run working state: step position,
outputs, artifacts, gates, cohort spans, joins, open seats, releases, clusters, tags, entry
tags and spotlights; per member it clears `nudgedSteps` (a step-run reach) and keeps
`lastDigestAt` (per person per day).

**Earlier runs' full outputs leave live state.** The leader carries what people kept and the
open commitments; everything else stays in that run's export. The web flow says so before
starting the next run: "Download this run before you start the next one. Kept entries and open
commitments carry over; everything else stays in this export."

### 3. When the next run is due

`nextRunAt` is the finished run's `startedAt` plus one interval: 24 h, 7 d or 14 d for day,
week or fortnight; for a month, the same day and time in the next calendar month (UTC),
clamped to that month's last day (31 Jan → 28/29 Feb). It is null while the current run is
unfinished and is exposed through `cadenceStatusOf(state)` as `{ every, start, run, nextRunAt,
asker }` in `FlowView`, `StepContract`, `libcon://contract` and `libcon://session`.

With `start: 'auto'`, the state host's tick (`SessionHost.tick`, alongside `tickGate`) starts
the next run once `now >= nextRunAt` and the current run is finished. A host absent at the due
instant starts it when next present, as gate deadlines do. With `'hand'` nothing starts by
itself; the finished screen shows when the next run is due and the facilitator starts it. The
facilitator may also start a run before its due time.

### 4. Rotating asker

With `asker: 'rotate'`, each run names a human member as its asker: the next human member in
roster join order after the previous asker, wrapping round; the first run names the first such
member. Agents, guests (`kind: 'guest'`, ADR 0047) and guests' synthetic members are never
candidates; invited-but-not-yet-joined members are. If the previous asker is gone from the
roster, rotation starts from the first candidate again. `setAsker { peer }` (`facilitate`)
changes this run's asker; it refuses `no-cadence`, `invalid` when the string does not rotate or
the peer is not human, and `unknown-peer` when the peer is not on the roster. The asker is a
named role only and carries no extra capability. The room shows "<name> asks this time" near
the step title and in the instructions sheet / run sheet; the contract, session resource and
run activity line carry it ("Run 3 started. Ada asks this time.").

### 5. Web, exports, tools and skills

- **Web.** Builder cadence settings as above. The room top line shows "Run 3 · every week".
  On the closing screen with cadence: "Next run due <date>", the download reminder, and for a
  facilitator "Start run N now". Local history keeps one entry per room **and run** (the
  IndexedDB record for a room holds its runs; `remove(roomId, run?)` removes one run or the
  room). The session export JSON carries `run`; Markdown names the run.
- **MCP.** `start_next_run` and `set_asker` map the commands; `libcon://session` and
  `libcon://contract` include `cadence`.
- **Steward skill.** The steward never starts a run the group set to `hand` unless a
  facilitator asks. When a run opens, the next daily digest carries it pointer-only with its
  cost line, with no separate message. The steward never asks the opening question itself —
  the named asker does. Every few runs the steward offers the group a load review: each
  recurring ask listed with its cost, kept, shrunk or dropped by consent.
- **Design skill.** Cadence suits retros, check-ins and weekly updates; a planner marks the
  boards whose entries should outlive a run `keep: true` and writes commitments as promises,
  because kept entries and open commitments are what carry.

## Consequences

- Strings without `cadence` behave exactly as before; `startNextRun` and `setAsker` refuse
  cleanly, and state snapshots without `run`/`runs` read as run 1.
- A recurring room is still one room: one roster, one key, one event log. Each run's outputs
  are replaced by its ledger seed, so the export/history is the only place an earlier run's full
  record remains — the UI and ADR say so before the run changes.
- The auto start is only as punctual as a present state host, the same as a gate deadline; a
  durable bridge host makes it prompt.
- Engine tests cover the refusals, carried entries and owners, open commitments only,
  per-run resets with `lastDigestAt` kept, asker rotation with agents/guests/invited/wrap,
  `setAsker`, `nextRunAt` per interval with month-end clamping, and host-tick auto start (not
  before due, not while the run is unfinished, not with `hand`). String-file, builder, history
  and export tests cover the schema round trip, settings, per-run history keying and `run`.
