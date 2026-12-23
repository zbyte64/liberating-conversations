# 52. Speaking-order companion for spoken rounds

## Context

A spoken round — everyone speaks once, in turn, on the same prompt — is the simplest way to
give equal airtime in a call. libcon carries no media (ADR 0001), so the call itself happens
elsewhere. What the app can do is keep the *process* of the round visible and fair: who speaks
now, who is next, whose turn it is to pass or finish, and an optional per-speaker time.

The order must not become a facilitator's choice. D4 says the facilitator holds steps and turn
taking, never content or rank; picking who starts, or reordering speakers for convenience,
would put judgement about people in the facilitator's hands. A published rule — rotating the
starter and alternating direction each round — derives the order from the roster alone.

## Decision

### 1. State: a public `turn` record

State gains an active `turn: TurnRound` and a per-run history `turnRounds: TurnRecord[]`:

```ts
TurnRound = {
  id, stringIndex, structureId, stepId,
  order: string[],       // human members present, in speaking order (direction applied)
  index,                 // current speaker
  direction: 1 | -1,     // alternates each round
  starter: string,       // who started (the next round starts after them)
  seconds?: number,      // optional per-speaker timer
  turnEndsAt?: number,   // host-clock deadline of the current speaker
  noPass: boolean, passes: string[], startedAt
}
```

Only human members **present** are in the order: agents, guests and invited-but-not-yet-claimed
members are never in it. A round belongs to the step it was started on; moving to another step
or showing a summary ends it as `stopped`, and a new run clears the history.

The rule for each round (`nextTurnOrder` in `packages/engine/src/turn.ts`):

- human members present are listed in stable admission order (`joinedAt`, then roster order);
- the round starts after the previous round's starter in that list, wrapping round (or at the
  first human present when the previous starter is gone);
- the direction alternates each round: first forward, then reverse, and so on.

Joins and leaves mid-round are handled by the reducer: a human joining is appended to the end
of the order; a departure removes them; if the current speaker leaves, the next unspoken speaker
takes the turn with a fresh per-speaker deadline, and if nobody is left the round ends as
`stopped`. An identity rekey moves the person's place with them.

### 2. Commands and events

| Command | Capability | Effect |
|---|---|---|
| `startTurnRound { seconds?, noPass? }` | `facilitate` | Starts a round with the rule's order; `seconds` (5–3600) or `null` (no timer) overrides the step's `speakingOrder`; omitted takes the step's value. |
| `endTurn {}` | any (current speaker); `facilitate` only for a silent speaker | The current speaker ends their own turn. A facilitator may move on only when the round has a per-speaker timer and that timer has run out. |
| `passTurn {}` | any (current speaker) | The current speaker passes: they are recorded in `passes` and the next speaker takes the turn. Refused in a `noPass` round. |
| `stopTurnRound {}` | `facilitate` | Ends the round early (`ended: 'stopped'`). |
| `setTurnSeconds { seconds }` | `facilitate` | Sets or clears the running round's per-speaker time (`null` clears), re-anchoring the current speaker's deadline from now. |

Events: `turnStarted { turn }`, `turnAdvanced { turn }` and `turnEnded { record }`. The reducer
records completed rounds in `turnRounds` with `ended: 'finished' | 'stopped'`; `turn` is null
between rounds.

Refusals with plain sentences in the room: `no-speakers`, `turn-active`, `no-turn`,
`not-your-turn`, `turn-untimed`, `turn-not-silent`, `turn-no-pass` (plus `invalid` for
out-of-range seconds).

### 3. A step can ask for a round

A step definition may declare `speakingOrder?: { noPass?: boolean, seconds?: number }`. It is
carried in the plan and view like `surface` (opaque hint data; the engine reads it only when
starting a round) and the web strip shows it pre-armed: everyone sees the setting, and a
facilitator starts it with one button, optionally overriding the seconds or no-pass setting.
Declaring the empty object `{}` is enough to ask for a round with no timer and passing allowed.
The builder's plan reconstruction preserves the field for custom structures.

### 4. Web: a compact companion strip on any step

`FlowPanels` renders `SpeakingOrderStrip` above the step's surface or generic panels whenever a
round is active, a step declares `speakingOrder`, or the viewer facilitates. It shows:

- the order as a list of names with each author's ink dot, the current speaker ringed in amber
  ("now"), the next speaker marked, and done or passed speakers dimmed (passed struck through);
- "Kim, then Diego" (the current and next names) for reading aloud;
- the current speaker's per-speaker timer as an amber pill while running and "Time's up" when
  it has run out (amber is reserved for "now", DESIGN.md);
- the current speaker's `Done` and `Pass` (no `Pass` in a `noPass` round);
- for a facilitator: `Start round`, `Stop round`, and a seconds-each field to set or clear the
  per-speaker time; `Next speaker` appears only once the current speaker's timer has run out.

The view model (pure, tested) is `apps/web/src/lib/room/speaking-order.ts`. The page ticks its
local clock while a speaker timer runs, as it already does for the step timer. The strip never
stores or shows anything anyone says.

### 5. Exports, MCP and skills

- **Exports.** State snapshots carry `turn` and `turnRounds`; the Markdown export gains a
  "Speaking rounds" section listing each round's order, passes, seconds, no-pass flag and
  whether it finished or was stopped (names resolved, never content).
- **MCP.** `libcon://turn` serves the active turn, the step's `speakingOrder` and the completed
  rounds; `libcon://step` includes `speakingOrder` and `turn`. Tools: `start_turn_round`,
  `end_turn`, `stop_turn_round`, `set_turn_seconds` (all `facilitate`, except `end_turn` also
  works for a speaker's own turn; the bridge only ever acts as facilitator). Plain HTTP adds
  `/resources/turn`.
- **Skills.** `libcon-facilitate` tells an agent facilitator to read the turn, call the next two
  names aloud, never choose or reorder speakers, and only advance a silent speaker after their
  timer has run out. `libcon-design` documents the step's `speakingOrder` declaration.

## Consequences

- Rounds are data-only and need no media: the room can run a spoken round in any call, and the
  record is just the order and turn-taking. The engine's rotation/alternation and roster sync
  are deterministic, so every replica derives the same order.
- A facilitator can start and stop process and set time, but cannot choose the order; a
  facilitator who wants a different order must change the input (who is present or the previous
  round's starter), not the turn. The one concession is moving past a timed-out silent speaker.
- Mid-round joins are appended rather than inserted by rank; mid-round leaves never hand the
  turn backward. A round ends rather than wrapping when the last remaining speaker leaves.
- Engine tests cover the order rule (rotation, alternation, missing previous starter, agents and
  guests excluded), joins/leaves/rekey mid-round, pass and no-pass, own-turn-only Done,
  timer-only facilitator advance, refusals, step-declared settings and the export lines without
  content. The web view-model test covers now/next, phrase, pass/done, silent advance gating
  and pre-armed settings; an MCP test covers the tools and `libcon://turn`.
