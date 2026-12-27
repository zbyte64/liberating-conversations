# Agent peer interface

How an agent joins a Liberating Conversations room and acts in it. There are two layers, and
a third party may implement either:

1. **The raw peer protocol.** An agent is a peer like any other: it opens the relay, knocks in
   the lobby with an `agent` flag and a requested capability scope, and exchanges the sealed
   bodies in [`../protocol/README.md`](../protocol/README.md). Everything below is enough to
   implement this from the spec alone, without our code.
2. **The MCP surface.** The reference bridge (`packages/mcp-bridge`) exposes the room to any
   MCP-capable agent over stdio or streamable HTTP: resources to read, tools to act.

An agent is never special-cased by the transport. What makes it an agent is the `agent` flag
on its knock, the scopes it is granted, and the two rules that follow from the flag: it is
badged, and it is excluded from steps the structure keeps away from agents.

## 1. Capability scopes

Ten names. A command names the scope it needs; a member may hold any subset.

| Scope           | Gates                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `observe`       | Being in the room and reading what its view shows.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `contribute`    | `postNote` (a note, list entry or commitment; a slotted card, a commitment's by-when date, a note's `ink`, `replyTo`, and on a declared proposal `review`, `driver`, `rule` and `retires` are fields on it), `editNote` (edit one's own note card; on a versioned proposal changing the text or `retires` bumps its version), `colorNote` (set or clear a note card's `ink`: its author or a facilitator), `vote` (a dot), `answerPrompt` (one-tap agree/unsure/disagree/heart on the running prompt card, or null; ADR 0056), `flagEntry` (one of the sender's own entries: a list entry, or on a notes artifact the `noteId` of one's own live card), `placeCard`, `choose`, `confirmProposal` (the proposal author confirms an amended version), `joinCommitment`, the board-note commands (`postBoardNote`, `editBoardNote`, `deleteBoardNote`, `markBoardNote`, `setBoardReview`, `moveBoardNote`, `keepBoardNote`), `markCommitment`, and `takeSeat`/`leaveSeat`. |
| `organize`      | `cluster` and `tag`: reshaping how values are _read_, never rewriting them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `facilitate`    | `start`, `advanceStep`, `finishStructure`, `nextStructure`, `changeNext` (on a summary screen, replacing the structure next), `release` (revealing held values), `closeGate` (closing an async step's gate), `recordReach` (logging a steward nudge or digest before it is sent), `recordDecisions` (recording agreed proposals as decisions, ADR 0049), `startTurnRound`/`stopTurnRound`/`setTurnSeconds` (spoken rounds, ADR 0052) and the five timer commands. A step's timer starts running when the step starts; `extendTimer` takes a negative `byMs` to shorten it.                                                                                                                                                                                                                                                                                                                                                                                              |
| `design`        | `proposeString`, `acceptProposal`, `rejectProposal` (the string, before it runs).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `relay`         | `relayFor` on `postNote`, `editNote`, `vote`, `choose`, `confirmProposal`, `placeCard`, `markDone`, `joinCommitment`, `answerExpansion`, `answerProcessChange` and `answerPrompt`: write as another member (proxy authorship, ADR 0037, ADR 0062). Not in either default list; the host grants it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `host:admit`    | `admit`, `deny` and `inviteMember` — the lobby and personal invites.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `host:grant`    | `grant` and `revoke` — other members' scopes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `host:kick`     | `kick` — removal, which also bans the peer for the rest of the session.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `host:settings` | `settings` — session-wide choices such as `disableLocalSaving`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

**Defaults at admission.** The host decides. A knock that asks for nothing is admitted with
`observe, contribute` if it is an agent, and `observe, contribute, organize, design` if it is a
person. `facilitate` is not a default for either: advancing steps and driving the timer are a
delegation the host makes, and the host itself holds it at room creation. `relay` is not a
default for either: the host grants it deliberately (the host holds it at room creation, and
a headless bridge holds every capability). A knock that asks for a scope list is admitted with
exactly that list (a host that does not hold one of them cannot grant it). An explicit list —
including an empty one — is used verbatim.

**The delegation rules** (engine-enforced, `cannot-*` refusals):

- nobody changes their own scope (`cannot-change-own-scope`);
- nobody grants what they do not hold (`cannot-grant-unheld`);
- no delegate may grant to or revoke from the room's host (`cannot-target-host`): host
  protection follows the person the room belongs to, across a state-host migration;
- revocation is immediate — the next command is checked against the new scope.

## 2. Joining (raw protocol)

1. **Parse the invite.** `/r/<roomId>#k=<key>` (the older `/room/<roomId>` form is accepted).
   The key is 43 base64url characters (256 bits) in the fragment; it never reaches a server.
   The relay is the same origin: `ws(s)://<origin>/room/<roomId>`, with `wss` for an `https`
   origin.
2. **Open the relay** and send `hello` with the protocol version `0.1`. The relay answers
   `welcome { peerId, roomId, peers }`; `peerId` is this socket's opaque id and every later
   body is attributed to it.
3. **Knock at the transport.** Send a sealed body:

   ```json
   {
     "type": "knock",
     "seq": 0,
     "clock": { "offset": 0, "age": 0 },
     "name": "Claude",
     "kind": "bridge"
   }
   ```

   `kind` is one of `browser`, `node`, `bridge`. The hub records the knock and answers either
   `admit` (then the room's roster arrives) or `deny`. A denied peer is banned for the
   session.

4. **Knock at the flow layer** once admitted: `topic: 'flow'`, body

   ```json
   {
     "type": "flow-knock",
     "requested": ["observe", "contribute"],
     "agent": true,
     "kind": "bridge",
     "name": "Claude"
   }
   ```

   The state host records it in the session lobby and admits it with the `admit` command (or
   denies it). Until that happens the peer has no flow state; asking for a snapshot is the
   efficient way to catch up (step 5).

5. **Catch up.** Send `flow-snapshot-request { afterSeq }` and adopt the `flow-snapshot` that
   answers it. Then apply `flow-event` batches in `seq` order; on a gap, ask again.

Sealing, derived keys and sequencing are in §4. A reconnect is a new socket id: announce the
identity the room knew (`identity` at the transport, `flow-identity` at the flow layer) on the
new socket, then knock again. Bodies from a socket the room has not admitted are dropped, so
the transport admit must come first.

## 3. Reading and acting

**Agents-excluded steps.** A structure marks each step `all`, `group` (the default) or
`agents-excluded`. An agent may not `postNote`/`vote`/`choose`/`placeCard`/`joinCommitment` in
an excluded step (`agents-excluded`), and the state it is served leaves those values out: an
agent's live view, the snapshot the state host answers an agent's request with, and the MCP
resources all carry its own values plus `all`-step values only.

**Personal invites and proxy authorship (ADR 0037).** `inviteMember { name, seat }` (capability
`host:admit`) puts a member with a personal seat hash on the roster before they arrive:
`invited: true`, `agent: false`, the member defaults, peer id `invitedPeerId(seat) = 'm-' +
seat.slice(0, 16)`. It refuses a seat or peer already on the roster and a banned peer
(`invalid`). The first `flow-identity` claim with the seat secret moves the member to their
socket and clears `invited`; a knock whose seat matches an invited member is auto-admitted.
A write command with `relayFor: <member peer>` requires the sender to hold `relay` (else
`missing-capability`), refuses an agent target, a non-member or a banned target (`invalid`),
refuses `relayFor` combined with a facilitator's `forOwner` (`invalid`), and refuses an agent
sender on an `agents-excluded` step (`agents-excluded`). Otherwise the command is validated
exactly as if the target had sent it (their capabilities, ownership, held flags, gates and
agent rules). The stored value's `owner` is the target; the value and its event carry
`relayedBy` (the sender's peer id). A relayed held value is held for everyone but its author,
including the relaying agent. The engine cannot enforce verbatim wording; that rule lives in
the ADR, the MCP tool descriptions and the steward skill: relay exactly what the member wrote,
with no paraphrase and no summarising. Artifact views show the relayer's display name in
`relayedBy`; Markdown exports add `(relayed by <name>)` next to relayed values.

**Democratic primitives (ADR 0035).** Side boards (`parking-lot`, `agreements`, `decisions`) are
visible to every admitted peer including agents, at every point of the string, and are the
agent's place to record the room's parking lot. Agents never sit in open seats: `takeSeat` is
refused for an agent (`invalid`, "agents never sit"), and a departure from the open-seat circle
frees the seat. Ballots and placements are held by default and reveal at the end of their step
(`reveal: 'step-end'`) or on a facilitator's `release`; a sealed ballot shows only how many
people cast something (and only for a room-shared step), never what was cast. Agents are kept
off ballots, placements, consent choices and commitments of their own: the MCP bridge exposes
no `takeSeat`, `leaveSeat` or `joinCommitment` tool, and its `vote`, `choose` and `place_card`
tools exist to relay a member's own recorded answer with `onBehalfOf` (capability `relay`;
stored owned by the member with `relayedBy`). An agent never casts its own ballot; the rule
lives in the method and tool descriptions, not in a per-agent engine refusal. Per-card consent
uses fixed options `agree`, `not-yet` and `object`; a card is agreed when nobody objects.
Boards, sealed counts, revealed placements/choices, per-slot tallies and the open-seat circle
are carried in the MCP `libcon://step` resource (below).

**Process-change resources (ADR 0054).** `libcon://step` includes `processChanges` (the open
questions for the current step or summary, with label, cost, tally, names and the viewer's
answer); `libcon://process` serves `{ active, changes }` — the same open questions plus the
trail with statuses, answers by name, `appliedBy: 'room-agreement'` and `agreedBy` when applied.
`libcon://step` and `libcon://session` remain the starting reads.

**Prompt answers (ADR 0056).** `answerPrompt { target, answer }` (`contribute`) gives, changes
or withdraws this member's own one-tap answer: `target` is `'step'` for the running step's
prompt card or `'note:<id>'` for one card's reactions (`<id>` a `noteId`, `<artifactId>@<owner>`
for a value without one, `#<n>` appended for one entry of a list), `answer` is
`'agree' | 'unsure' | 'disagree' | 'heart'` or `null`. One answer per peer per target; a `step`
answer belongs to the step instance (string entry, step id, round and the sender's open cohort
node), a note's follows the note across steps and into the summary; the room sees `counts`
only, never names. `FlowView.promptAnswers` is `{ target, counts, mine }[]` (the current
step's card and every answered board card), `libcon://step` carries it, and the MCP
bridge adds `answer_prompt { target, answer, onBehalfOf? }` (`contribute`) for an agent's own
answer, or with `onBehalfOf` (`relay`, ADR 0062) a member's own answer; a redacted
`promptAnswered` drops `relayedBy` with `peer` and `answer`. The command follows the same `agents-excluded` and gate/cohort refusals as `vote`/`postNote`.

**Per-step tempo and the reveal gate (ADR 0036).** A step declares `tempo: 'sync'` (the default)
or `async` with a gate: a deadline, a contributor quorum, everyone marking done, or a
facilitator's hand. An async step runs no step timer; `markDone` (any admitted participant)
marks or clears the sender's done state, and `closeGate` (`facilitate`) closes the gate by hand
without advancing. Closing a gate releases its `reveal: 'gate'` artifacts and, unless the gate
sets `hand`, advances the step automatically; the state host evaluates deadlines on its heartbeat
tick. `libcon://step` carries the gate's state, and the entry's per-step tempo override is
applied by the planner.

**Cohort clocks (ADR 0039).** A step may declare `tempo: { kind: 'cohort', gate }` (or a string
entry may override it). Consecutive cohort steps form a span: each (step, group) node opens
when the nodes it merges have closed and runs its own gate, so one pair can move on while
another still works. `markDone` marks the sender's open node; `closeGate { nodeId }`
(`facilitate`) closes one open node by hand; `advanceStep` closes every open node in order and
moves everyone on; writing into a node that is closed or not open yet refuses with `gate-closed`
or `not-yet-open`. A person sees their own node's step; `FlowView.cohort` lists every node with
state and counts only (never content), and names in `waitingFor` whom their next node waits
on. Agents, and anyone not seated in a node, see the span overview only; `libcon://step`,
`libcon://contract` and `libcon://progress` follow the viewer's node (or that overview).

**Speaking-order companion (ADR 0052).** A spoken round beside the call is data only: the
companion records the order of human members present and turn-taking, never what anyone says.
State carries the active `turn` and per-run `turnRounds`. The order follows a published rule,
never a facilitator's choice: human members present only (agents, guests and invited-but-
unclaimed members never enter) in admission order; each round starts after the previous
round's starter in that order (or at the first human present when that starter is gone) and
alternates direction. `turn` is `{ id, stringIndex, structureId, stepId, order, index,
direction, starter, seconds?, turnEndsAt?, noPass, passes, startedAt }`; a completed
`TurnRecord` adds `endedAt` and `ended: 'finished' | 'stopped'`. Commands: `startTurnRound
{ seconds?: number | null, noPass?: boolean }` (`facilitate`; omitted seconds take the step's
`speakingOrder`, null clears), `endTurn {}` (the current speaker, or a facilitator only once
the per-speaker timer has run out), `passTurn {}` (the current speaker; refused in a no-pass
round), `stopTurnRound {}` (`facilitate`) and `setTurnSeconds { seconds: number | null }`
(`facilitate`). Events: `turnStarted { turn }`, `turnAdvanced { turn }`, `turnEnded {
record }`. Joins append to the order, leaves remove the person, a current speaker's departure
hands the turn to the next unspoken person or ends the round as stopped, and a rekey follows
the person. Moving to another step or showing a summary ends a live round as stopped; a new
run clears the history. Refusals: `no-speakers`, `turn-active`, `no-turn`, `not-your-turn`,
`turn-untimed`, `turn-not-silent`, `turn-no-pass` (and `invalid` for out-of-range seconds). A
step may declare `speakingOrder?: { noPass?: boolean, seconds?: number }` (seconds 5–3600) to
show the round pre-armed in the room. `FlowView` and `libcon://step` carry `speakingOrder`
and the active `turn` (with client-local `remainingMs` when timed); `libcon://turn` serves the
active turn, the step declaration and completed rounds; the Markdown export lists each
round's order, passes, seconds and outcome, with no content.

**Agenda meeting and expansion (ADR 0053).** A `notes` artifact may declare `topic: true`; its
cards' authors alone set `outcome` (`report` | `explore` | `decide`) and `timeBoxMinutes`
(1–120) with `setTopicOutcome { artifactId, noteId, outcome }` and `setTopicTimeBox
{ artifactId, noteId, minutes }` (`contribute`, events `topicUpdated { artifact }`; anyone else
is refused `unknown-note`, bad values `invalid`). Topic cards are versioned: a tag, box or
text edit bumps `version` (and the author's edit sets `confirmedVersion`), so votes on an old
version stop counting. A structure plan may declare `expands:
{ topics, consent, routes: { report, explore, decide }, defaultOutcome?, defaultMinutes?,
minMinutes? }`; `plansFor` / `planForString` carry the route structure plans in the string
plan (and string file / expanded string). When an `expands` structure finishes on a summary
with a following entry, `finishStructure` derives one entry per agreed topic (write order;
agreed is `consentStateOf` status `agreed` for the card's current version — every eligible
human agreed, no not-yet/object; silence agrees only under the room's lazy-consent rule with a
passed deadline; other topics are left out and counted; outcome routes, topic text is the
invitation, time box is `max(timeBoxMinutes or default, minMinutes[outcome] or 0)`) and
appends `stringProposed { proposal }` with `kind: 'agenda-expansion'`, `base`, `entryIndex`,
`detail` and the proposed string. `answerExpansion { proposalId, option }` (`contribute`,
event `expansionAnswered`) records an eligible human's agree/not-yet/object answer (null
clears; agents and non-eligible senders are refused `invalid`). An agent never answers for
itself; with `relay` it relays a member's own answer through `answer_expansion { proposalId,
option, onBehalfOf }` (`relayFor`, event and stored answer carry `relayedBy`, ADR 0062). `expansionConsentOf` exposes the tally;
`acceptProposal` accepts an `agenda-expansion` only on the matching non-closing summary when
status is `agreed` (other proposals still only before start); `rejectProposal` removes an
expansion and returns to the agenda's first step, leaving the string unchanged, so any design
holder may object mid-session. `nextStructure` and `changeNext` refuse while an expansion is
open; `FlowView.summary.nextBlocked` explains it. A `StringEntry.timeBoxMinutes`
scales that entry's step durations to the budget (each step at least 30 s);
`FlowView.timeBox` and `libcon://step` (`timeBox: { minutes, remainingMs, overrun }`) show it
and offer the room a choice on overrun — nothing advances by itself. `FlowView.topicDefaults`
and the topic queue show the agenda's default outcome/time box on untagged cards. The session
keeps the planned string in `SessionState.plannedString` (`plannedStringOf(state)`); next
cadence runs and reusable strings start from it, not from accepted expansions. An expansion
proposal is attributed to `EXPANSION_RULE` ("the expansion rule"), not the facilitator, in the view
and activity log. The library adds `check-in`, `admin`, `agenda`,
`update-backlog`, `meeting-evaluation`, `read-back`, `checklist-review`, `metrics-review`,
`progress-notes`, `agenda-labels` and the `side-boards` surface, plus the `circle-meeting` and
`tactical-meeting` starter strings; the shipped expansion rule routes `report → read-back`,
`explore → 1-2-4-all`, `decide → consent-round`.

**Process changes by consent and the range-of-tolerance figure (ADR 0054).** Any member or
agent may ask the room to change the process with `proposeProcessChange { kind, minutes?, text?,
entry?, structure?, following? }` (`contribute`, event `processProposed`): `extend` the current
step by 1–60 minutes, `skip` it, `repeat` it, `next-structure` on a non-closing summary (same
shape and validation as `changeNext`), or `other` free text (1–600 characters) that applies
nothing automatically. Only eligible humans answer with `answerProcessChange { changeId,
option: 'agree' | 'not-yet' | 'object' | null }` (`contribute`, event `processAnswered`); agents
and non-eligible senders are refused `invalid`, and every answer is public with its name. A
member's own answer may be relayed (`relayFor`, ADR 0062); the event and stored answer carry
`relayedBy`, and the activity log and Markdown export show "(relayed by <name>)".
`withdrawProcessChange { changeId }` lets only the proposer withdraw (`not-owner` otherwise;
event `processWithdrawn`); an agent proposer may withdraw their own question. A process change
is agreed only when at least one eligible human exists and every eligible human's latest
answer is `agree`; an objection cast while eligible keeps blocking after removal or loss of
`contribute`, an objection or not-yet keeps the plan, silence stays "no answer yet" and never
agrees, and there is no deadline or lazy-consent countdown. Roster or capability commands
(`admit`, `inviteMember`, `inviteGuest`, `grant`, `revoke`, `kick`) re-tally open changes in
the same command and apply any that are agreed there; rekey carries `by`, answers and
`agreedBy` to the new peer id. When agreed, the engine emits `processApplied { changeId, at,
agreedBy }` (the room's agreement) and the structured effect: `timerChanged` for `extend`;
the whole step skipped (no next round or consent-loop return) or the structure finished for
`skip`; a fresh `stepStarted` (`from: 'repeat'`) for `repeat`; `nextChanged` for
`next-structure`; nothing for `other`. If the effect cannot run yet, the answer is kept and
`processBlocked { changeId, reason, detail, at }` records the reason while the change stays
open. An open change expires when the step or summary changes (reducer marks it `expired` on
`stepStarted`, `summarized`, `nextChanged` and accepted/rejected proposals). State carries the
trail in optional `processChanges: ProcessChange[]`; `FlowView` exposes the active questions
with label, cost, answers by name, the viewer's answer, `blockedReason` and `canWithdraw`, and
`FlowSession` wraps the commands (`proposeProcessChange`, `answerProcessChange`,
`withdrawProcessChange`). The Markdown export lists a "Process changes" section (proposed,
answered by name, blocked reason when open, applied by the room's agreement / withdrawn /
expired); activity credits the effect events after `processApplied` to the room's agreement.
On a step whose
`choice` has `consent: true`, the verdict board adds a "What can I live with?" disclosure with
an original SVG figure (preference inside tolerance, three overlapping tolerance regions and
their overlap) labelled accessibly and written out in text: object only when a proposal would
harm the aim. The facilitator's direct timer, advance and `change_next` controls remain; the
consent check is the preferred way for an agent to change the process when the group asks for
it.

The **event stream is not per-peer encrypted.** Every peer receives the room's ciphertext, and
the room key is the trust boundary: a hostile peer holding it can read the stream. The
exclusion is a social contract enforced in the view, the snapshot and the MCP layer — the same
shape as `disableLocalSaving` — and this document says so rather than pretending otherwise.

**Grouping.** An agent never joins a human group: it consults alone, except on an `all` step,
where the shared harvest is exactly where it belongs. Rotations seat humans only; an agent
joining or leaving never moves a seat. An agent is never elected deputy (a deputy replicates
the whole room and may promote itself).

**Rate limits.** The relay keeps a per-socket token bucket: a burst of 300 frames, refilled at
60 per second. The state host keeps one token bucket per peer: **30 commands at once,
refilling at 5 per second**. A refusal is `flow-refusal` with reason `rate-limited` and is not
an event. The bucket is host state, not session state: a promoted deputy starts fresh. **The
state host's own peer (the browser that runs the session) bypasses the bucket** — a
facilitator's own rapid clicks are never refused, and the exemption never replicates.

**Activity.** Every admitted action is a numbered event with a `by`; a room's activity log is
derived from those events (admissions, grants, revocations, kicks, settings, proposals, step
moves). There is no separate stream to subscribe to: applying `flow-event` is enough. A reach
event renders as "Steward reminded Ada (step X)" or "Steward sent Ada a digest": the room sees
the pressure applied, with no content.

**Reach ledger.** `recordReach { peer, kind: 'nudge' | 'digest' }` (`facilitate`) emits
`reachRecorded { peer, kind, stepId, at }` and updates the human member's `nudgedSteps` (keyed
by string entry and step id, so the same step id in a later entry starts fresh) or
`lastDigestAt`. It refuses a non-human target (`invalid`), a second nudge in the same step run
(`already-nudged`), a nudge on a sync step or closed gate (`invalid` / `gate-closed`), and a
digest less than 24 hours after the last one (`digest-too-soon`).

## 4. Sealing (written out, so no code import is needed)

- `PROTOCOL_VERSION = '0.1'`; every body's envelope carries `v: '0.1'`.
- Key derivation: **HKDF-SHA-256**, input key material = the 32-byte room key, **empty salt**,
  info = UTF-8 of
  `libcon/v0/aead|room:<length of roomId>:<roomId>|epoch:<n>` (`<n>` ≥ 1), 32 bytes of output.
- Sealing: **AES-GCM-256**, fresh random **12-byte nonce**, **128-bit tag**. The sealed payload
  is `{ "iv": <nonce, base64url>, "epoch": <n>, "ct": <ciphertext+tag, base64url> }`.
- Additional authenticated data: UTF-8 of
  `libcon-envelope|` + the canonical JSON array
  `[v, roomId, from, to ?? null, seq, type]` — key order fixed as written, `to` as `null` when
  the frame is a broadcast.
- The envelope is
  `{ "v": "0.1", "roomId": …, "from": …, "to"?: …, "seq": …, "type": …, "payload": {iv, epoch, ct} }`.
  `seq` is per sender, strictly increasing, and is what receivers de-duplicate by; the
  body-level `seq` field is informational for `app` and flow bodies and may be `0`.

The relay sees only `roomId`, `from`, `to`, `seq`, `type` and sizes. A relay that rewrites
any of the bound fields makes decryption fail.

## 5. The MCP surface

`packages/mcp-bridge` runs a peer and serves it over MCP (`--stdio`, or `--http <port>` on
127.0.0.1). Resource reads return JSON text. The same `--http` listener also serves a plain
JSON surface for curl (below) over an in-process MCP client, and the single-file bridge is
served by the web app at `<origin>/agent/libcon-bridge.mjs` alongside the origin-aware guide
`<origin>/agent.md`, which links the design and facilitation skills served under
`<origin>/agent/skills/<skill>/SKILL.md`.

### Resources

`libcon://board` (ADR 0040 §5–§7) returns the current step’s
`{ stepId, stepTitle, board, zones, axes }`: the SVG board markup (`board: { id, title, svg, axes?, slots? } | null`, exactly as declared), the axes it declares (`axes: [{ id, label, low, high }]`), and the zones the step’s notes artifacts declare (`zones: [{ artifactId, id, label, prompt? }]`). It is the agent’s view of the board markup contract (`../boards.md`), so an agent can hit-test by meaning through `place_in_zone` and `data-text` references.

| URI                  | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `libcon://session`   | `{ roomId, peerId, isHost, state }` — the state as this agent may see it (redacted, §3).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `libcon://step`      | `{ structureId, structureTitle, stepId, stepTitle, question, prompt, round, rounds, timeLeft, remainingMs, tempo, gate, cohort, personalTimerMs, timerRunning, timerPaused, speakingOrder, timeBox, turn, groups, myGroup, visibility, surface?, heldArtifacts, heldCounts, trail, priorRungs, boards, sealed, placements, choices, grids, roleHolders, promptAnswers, selection?, scores, slotTallies, openSeats? }`. `tempo` is `'sync'` or `'async'`; `gate` is `null` on a sync step (or the span overview) or `{ open, closedReason, deadlineAt, remainingMs, quorum, done, whenAllDone, hand, silence, abstained }` on an async one or the viewer's cohort node; `cohort` is `null` outside a cohort span or `{ myNode, waitingFor, nodes: [{ id, stepId, stepTitle, members, state, contributed, done }] }` (counts only; `myNode` is `null` for an agent or a peer outside every node, who sees the overview with no step content); a cohort span still reports `tempo: 'async'`; `personalTimerMs` is the suggested personal timebox or `null`. `heldArtifacts` omits author-only (`reveal: 'never'`), step-end and gate artifacts; `heldCounts` is a content-free count per held artifact id. `question` is the invitation framing the entry (the entry's invitation, else the string's invitation, else the structure's); `prompt` is the running step's how-to (the entry's prompt override, else the step's prompt). `boards` lists the string's side boards and live notes (visible to agents); `sealed` gives each unrevealed held ballot's `cast` count and `reveal` timing; `placements` and `choices` appear only once their ballot is revealed (`choices` carry `writer` and `readOnly` when a role holder writes them, and `hidden` for a `hiddenFrom: 'role'` step); `grids` carries each grid's resolved rows, columns (including `person` cells), `people` (eligible humans: agents and guests excluded), `writer`, `writable`, held/revealed state, cells by author and the viewer's own cells; `roleHolders` names the step's role holders by peer id (rotate clients, chosen client, open seats, derived holder) and `selection`, when the step declares `roles.pick: 'derived'`, carries `{ artifact, column, fallback?, rule, counts: [{ peer, name, count, selfNominee }], tied, holder, holderName, method: 'most' | 'self-nominee' | 'lot' | 'none', lot? }`(ADR 0050; read the tally and holder, never pick a person);`slotTallies`gives per-slot dot/point totals;`openSeats`carries`{ seats, seated, mine }` when the step declares open seats. |
| `libcon://turn`      | `{ turn, speakingOrder, history }` — the active spoken round (or `null`), the current step’s declared speaking round (or `null`), and completed rounds of this run `[{ id, stringIndex, structureId, stepId, order, starter, direction, passes, seconds?, noPass, startedAt, endedAt, ended }]`. Order and turn-taking only, never words (ADR 0052).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `libcon://contract`  | The current step contract as pure data (`stepContractOf(state, view)`): `{ structureId, structureName, stepId, stepTitle, prompt, reentry, cost, visibility, tempo, gate, inputs, unsupported? }`. `inputs` has one entry per artifact a person writes: `text` (with `prefix?`, `max`), `choose` (options, `over` cards, and for a consent choice `consent: true` plus `lazyConsentRule?`), `vote` (budget and `over`), `place` (axes and `over`), `grid` (rows, columns including `person` cells, `people` humans only, `write`, `maxText`), or `score` (form, scale, criteria/questions, optional total); each carries `held` and `reveal`. No presentation names. An `agents-excluded` step still states the ask but every `over` list is empty; a step with an inexpressible artifact kind returns `inputs: []` and `unsupported`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `libcon://artifacts` | `{ artifacts, clusters, tags, entryTags, harvest, dots }` for the current step.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `libcon://activity`  | The room's decisions, newest first: `{ seq, at, actor, actorName, text, kind, agent }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `libcon://catalog`   | `{ structures: [StructurePlan] }` — the library an agent designs from: steps, groupings, routing, roles, boards and artifacts (including `of`/`options`/`consent`/`slots`/`sentence`/`attachTo`/`depth`/`due`/`joinable`, resolved `held`/`reveal`, budget `step`/`perSlot`, and `depends-on` link relations).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `libcon://schema`    | `{ structure, plan, string, expandedString }` — the JSON Schemas a proposal must satisfy, including the ADR 0035 structure fields `serves`/`produces`/`accepts`, board declarations, and the board, axis, slot, zone, artifact and role shapes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `libcon://trace`     | The bridge's own bounded diagnostics trace, newest last.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `libcon://usage`     | `{ since, framesIn, framesOut, bytesIn, bytesOut, reconnects, saves, estimatedRequests }`. Relay frames and UTF-8 bytes counted at the bridge's sockets, reconnects and state saves; `estimatedRequests = connects + ceil(framesOut / 20)` (frames the bridge sends are the relay's incoming messages, billed 20:1; outgoing are free; connects are one request each). Leg pings auto-answered by the relay may or may not be billed — treat that difference as unknown. Available over `--http` at `GET /resources/usage`, and printed hourly and at shutdown with `--verbose`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `libcon://progress`  | Completion counts for the viewer's step, as `progressOf(state, view, present)` serves them: `{ stepId, stepTitle, visibility, tempo, gate, members: [{ peer, name, invited, present, contributed, done, nudged, lastDigestAt }], guests, dueForReview: [{ boardId, noteId, review }] }`. Humans only (no agents). Counts only: no text, ids, options or tallies for step values; `dueForReview` names kept entries whose review date has come by id and date only (read the entry's words from `libcon://ledger` or `libcon://step`); a held value still counts as a contribution and an `agents-excluded` step still reports its counts. Inside a cohort span, a viewer seated in a node gets that node's humans and gate; an agent gets the overview (each member against their node at the span's current step). `present` is true while the member is on the relay now (false in headless mode); `nudged` and `lastDigestAt` come from the reach ledger (`recordReach`). Available over `--http` at `GET /resources/progress`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

The string plan in `libcon://session` (and a snapshot) carries `boards`, and the live state lists
`joins` (`{ stepId, artifactId, owner, helpers }`), `openSeats` (`{ stringIndex, stepId,
seated, closed? }`) and `releases` (`{ stepId, artifactId }`); board notes are artifacts with
`stepId: '@board'`. New events on the flow stream are
`placed`, `chose`, `commitmentJoined`, `seatTaken`, `seatLeft`, `seatsClosed { stringIndex,
stepId, seated }` and the shared `released` (now
also emitted at step end for `reveal: 'step-end'` ballots), plus the reused board-note events
`artifactPosted`, `noteEdited`, `noteDeleted` and `noteMarked`, and `noteColored` for note ink
(ADR 0041). Note cards carry optional `ink` (0–5) and `replyTo` (a root card's `noteId`). The
room ledger (ADR 0046) adds `keepBoardNote` → `noteKept { artifact }` (`contribute`, author
only; `Artifact.kept`), `markCommitment` → `commitmentMarked { artifact }` (`contribute`,
owner only in a step; a facilitator may also mark a carried ledger commitment; `Artifact.status`
`'done' | 'dropped'`), and `start` accepts an optional `ledger`. Seeded entries carry
`Artifact.ledger` (`{ kind: 'board' | 'commitment', by, at, helpers? }`) and `kept: true`; a
ledger board is a side board with `keep: true`. `libcon://ledger` serves `ledgerOf` over the
agent's redacted view (the room's keep-board entries and open commitments), `libcon://step`
includes `openCommitments` (carried commitments; a closed one carries `status: 'done' |
'dropped'` until reopened), and `start_session { string?, structureId?, ledger? }` accepts a
ledger object. Board notes are at most 2000 characters; a 201st kept entry on a board is
refused `ledger-board-full`; a ledger file caps 3 boards, 200 entries each, 200 commitments and
`exportedAt` ≤ 8.64e15 ms. Board-note governance (ADR 0051) adds optional `review`
(`YYYY-MM-DD`, compared in UTC), `reviewBy` (the peer/name who set it, like `statusBy`),
`status: 'retired'` (beside `'addressed'`), `statusBy`, and `rule: 'lazy-consent'` on
`Artifact`/`LedgerEntry`, plus `zone` and side-board/ledger-board `zones` (1–12 `Zone`s, reused
from notes artifacts). Ledger schema validation requires a real calendar date for `review`/`due`
and every entry `zone` to be declared by its board; attribution exports as `LedgerPerson` and
seeds back. Commands: `setBoardReview { boardId, noteId, review: string | null, relayFor? }` →
`noteReviewed { artifact }` (records `reviewBy`; an agent must relay a named person);
`moveBoardNote { boardId, noteId, zone: string | null }` → `noteMoved { artifact }` (refused
`invalid` for a board without zones or an undeclared zone, `zone-full` at capacity);
`postBoardNote` accepts optional `review` (records `reviewBy`) and **refuses `rule`** (`invalid`
— only a consent decision creates a rule-bearing card); `markBoardNote` accepts
`status: 'addressed' | 'retired' | null` and `relayFor?` (retire/restore by an agent needs
`relayFor`; restoring into a full zone is `zone-full`; any status change on a card carrying
`rule` is refused `invalid` — a rule is retired only by a consent decision's `retires`).
Review, retirement and zone placement are `contribute` group marks open to any admitted human
contributor, while text, Keep and delete stay author-only; `keepBoardNote` cannot unkeep a card
with `decision` provenance (`invalid`, plain copy), because an agreed decision is the group's
record. The host records kept, visible, non-retired entries at or past their review date (UTC)
in `state.dueReviews` via `reviewsDue { entries: [{ boardId, noteId, review }] }` at a run start
and on its tick; `FlowView.dueForReview` carries the cards (with `reviewBy` names),
`libcon://progress` carries ids and dates, and `libcon://ledger` serves
`{ ...Ledger, dueForReview }` with retired entries still present as record; `ledgerOf` exports
`rule` only for a consent decision card or a ledger-carried rule record.
`recordAgreedDecision(state, { text, by, at, boardId?, noteId?, review?, rule?, retires? })`
(engine export) returns events for an agreed decision and retirements, allowing a removed `by`
that still owns a record card, refusing at 200 kept entries (`ledger-board-full`), and setting
`kept` only on keep boards. `recordDecisions { proposals, boardId? }` and
`decisionEventsFor(...)` use each newly agreed proposal card’s own versioned `retires` list
(when its notes artifact declares `retires: true`) and pass it to `recordAgreedDecision` for
that card, so retirement `statusBy` is that decision’s `by`; the only way to retire a rule
card. The batch preflights the cap, and step decisions carry `reviewBy`.
Consent decision-making v2 (ADR 0049) adds proposal versions: a `notes` artifact may declare
`versioned`, `review`, `driver`, `rules` and `retires` (requires `versioned`); `postNote`
accepts `review`, `driver`, `rule` and `retires`, `editNote` accepts `review`/`driver`/`rule`
(null clears) and `retires` and an edit that changes the text, rule or retires list increments
`Artifact.version`; a proposal card also carries `confirmedVersion`. A consent `choice` value is
stored as `{ choices: { [noteId]: { option, version, at } }, history: [{ noteId, option,
version, at }] }` (the legacy map reads as version 1), and a verdict on an older version stops
counting while the old tally stays in the trail. Commands: `confirmProposal { artifactId,
noteId, version? }` (`contribute`, relayable; only the card's author; refusal `not-owner`/`invalid`
for a stale version) → `proposalConfirmed { artifact }`; `recordDecisions { proposals, boardId? }`
(`facilitate`, idempotent; accepted only on a step declaring `recordDecisions: proposals` and
only while no consent choice over those proposals is held or gate-open) → `artifactPosted`
events for kept board decisions and/or the step's `decisions` notes artifact, each board
decision retiring only the proposal card's own versioned `retires` entries (no `retires`
argument on command or tool). `finishStructure` also records agreed proposals for a structure
declaring `recordDecisions`. A recorded decision card cannot be edited or deleted (`invalid`).
A step may declare `loop: { while: 'consent-unresolved', proposals, questions?, resolve?,
onlyUnresolved?, max? }` (the published re-consent rule; `max` defaults to 3; state tracks
`stepVisits`, and a looping step stops at its bound with unresolved proposals left unrecorded)
and `recordDecisions: <proposals id>` (record agreed proposals when the step opens). `FlowView`
carries the current loop's `consentLoop { max, passes }`. A consent `choice` step running
`async` or `cohort` tempo must use gate `silence: 'not-yet'` (validation error otherwise). When a
consent gate closes at its deadline under a room-agreed lazy-consent rule, a `lazyConsented {
record: { entry, stepId, artifactId, nodeId?, peers, versions, at } }` event is appended to
state `lazyConsents`; those people count as consent only for the captured proposal versions and
are never recorded as personal `agree` or `not-yet` verdicts. Without the rule, silence stays
"no answer yet". Readable/export consent lines are aggregated once per step without held
values, guest read-backs filter choices to the current proposal version, and
`proposalConfirmed` is redacted like other artifact events.
See
[`../protocol/README.md`](../protocol/README.md) for every field and command.

### Tools

Ledger tools (ADR 0046): `keep_board_note { boardId, noteId, keep }` keeps or unkeeps this
agent’s own entry on a keep board (`contribute`; never mark Keep for someone else — refused
`not-owner`); `mark_commitment { stepId, artifactId, status: 'done' | 'dropped' | null }` marks
this agent’s own commitment closed or open (`contribute`, or a facilitator on a carried ledger
commitment). Governance tools (ADR 0051): `set_board_review { boardId, noteId, review: string | null,
onBehalfOf? }` sets or clears a review date (UTC), `move_board_note { boardId, noteId, zone:
string | null }` places a board note in a declared zone (refused `zone-full` / `invalid`), and
`mark_board_note { boardId, noteId, status: 'addressed' | 'retired' | null, onBehalfOf? }`
marks addressed/retired or clears. These are group marks: act on them only from a group
decision, never to decide policy alone. An agent may retire, restore or set a review date only
by relaying a named person with `onBehalfOf` (`relay`), else `not-owner`. `post_board_note`
takes optional `review` (UTC; `rule` is refused — only consent decisions create rules).
`record_decisions` takes `proposals` and optional `boardId`; earlier entries an agreed decision
retires live on the proposal card itself (`retires: [{ boardId?, noteId }]` on a notes artifact
declaring `retires: true`), never as a tool argument, and that is the only way to retire a
consent rule card.

Board tools (ADR 0040 §9, ADR 0044): `generate_board { shape: 'grid' | 'plane' | 'spectrum' | 'radial' | 'rings' | 'balance' | 'story-arc' | 'lanes', columns?, rows?, x?, y?, quadrants?, centre?, axis?, stops?, arms?, rings?, goal?, for?, against?, time?, fortune?, beats?, arc?, lanes? }` returns `{ shape, svg }` (authoring helper for custom structures; no room capability); `place_in_zone { artifactId, noteId, zone }` moves this peer’s own note card into a zone its notes artifact declares (`contribute`; sends `moveNote` with `zone` only, leaving its drawn position). A zone may declare `capacity` (1–50); a move into a full zone is refused with `zone-full`.

| Tool                   | Input                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Scope                                      |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `wait_for_instruction` | `{ timeoutSeconds? }` (1–300, default 50) — long-poll for facilitator instructions (§6); each is `{ id, from, fromName, text, at, draft? }`                                                                                                                                                                                                                                                                                                                                                                                                                                | admission                                  |
| `reply_to_facilitator` | `{ text, inReplyTo? }` — answer the room's facilitators on the agent channel (§6); `text` 1–4000                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | admission                                  |
| `post_note`            | `{ artifactId, text?, list?, forOwner?, attachedTo?, slot?, due?, review?, driver?, rule?, retires?, ink?, replyTo?, onBehalfOf? }` (`slot` fills a sentence-builder column; `due` is a commitment's `YYYY-MM-DD`; `attachedTo` hangs the card on a card of the step's `attachTo` artifact; `retires` is `[{ boardId?, noteId }]` when the notes artifact declares `retires`; `ink` is a palette index 0–5 and `replyTo` names a live card on the same notes artifact, one level deep; `onBehalfOf` maps to `relayFor`, verbatim only, mutually exclusive with `forOwner`) | `contribute`; `relay` for `onBehalfOf`     |
| `edit_note`            | `{ artifactId, noteId, text, review?, driver?, rule?, retires?, onBehalfOf? }` — edits one of the author’s own note cards in place; editing a versioned proposal’s text, rule or `retires` creates a new version; relays the author’s own edit with `onBehalfOf` (`relay`)                                                                                                                                                                                                                                                                                                 | `contribute`; `relay` for `onBehalfOf`     |
| `vote`                 | `{ artifactId, forOwner, forId, noteFor?, side?, allocation?, remove?, onBehalfOf }` — relays a member's own dot; agents never vote for themselves                                                                                                                                                                                                                                                                                                                                                                                                                         | `relay`                                    |
| `answer_prompt`        | `{ target, answer }` — this agent's own one-tap answer (`agree`, `unsure`, `disagree`, `heart` or `null`) on the running prompt card (`step`) or one card's reactions (`note:<id>`); counts are public, names are not; refused on an agents-excluded step (ADR 0056)                                                                                                                                                                                                                                                                                                       | `contribute`                               |
| `choose`               | `{ artifactId, noteId, option: string \| null, onBehalfOf }` — relays a member's own choice or consent answer; agents never choose for themselves                                                                                                                                                                                                                                                                                                                                                                                                                          | `relay`                                    |
| `confirm_proposal`     | `{ artifactId, noteId, version?, onBehalfOf }` — relays the proposal author's own confirmation of an amended proposal's current version (the proposer's side of the two-sided check; ADR 0049)                                                                                                                                                                                                                                                                                                                                                                             | `relay`                                    |
| `record_decisions`     | `{ proposals, boardId? }` — records the consent round's agreed proposals as decisions onto the Decisions board or the step's decisions list; allowed only on a step that declares recording and while no consent choice over those proposals is held or gate-open; idempotent, never records an unagreed proposal; a proposal card's own `retires` list retires earlier entries via the consent-decision path (ADR 0049, ADR 0051)                                                                                                                                         | `facilitate`                               |
| `place_card`           | `{ artifactId, noteId, values: Record<string, number> \| null, onBehalfOf }` — relays a member's own placement; agents never place for themselves                                                                                                                                                                                                                                                                                                                                                                                                                          | `relay`                                    |
| `invite_member`        | `{ name }` — mints a personal member secret and returns `{ peer, name, code, link }` (`link` is null in headless mode); the code is 64-hex and stays private                                                                                                                                                                                                                                                                                                                                                                                                               | `host:admit`                               |
| `member_for_code`      | `{ code }` — resolves `seatHash(code)` against the roster and returns `{ peer, name }`, else an error                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | admission                                  |
| `cluster_artifacts`    | `{ artifactId, stepId?, clusters: [{ label, members: [{owner, artifactId}] }] }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `organize`                                 |
| `tag_artifact`         | `{ artifactId, owner, stepId?, tags: string[] }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `organize`                                 |
| `release`              | `{ artifactId, stepId? }` — reveals every held value of that artifact; refused for `never` artifacts and for a running `step-end` ballot                                                                                                                                                                                                                                                                                                                                                                                                                                   | `facilitate`                               |
| `markDone`             | `{ done, onBehalfOf? }` — marks this peer done with the open async step's gate, or clears the mark with `false`; `onBehalfOf` relays a member's own done mark (`relay`)                                                                                                                                                                                                                                                                                                                                                                                                    | none (admission); `relay` for `onBehalfOf` |
| `closeGate`            | `{ nodeId?, stepId? }` — closes the current async step's gate by hand, or one open cohort node with `nodeId` (inside a span without it is `invalid`); the step stays until advanced                                                                                                                                                                                                                                                                                                                                                                                        | `facilitate`                               |
| `set_topic_outcome`    | `{ artifactId, noteId, outcome: 'report' \| 'explore' \| 'decide' \| null }` — sets or clears the outcome tag on this agent’s own agenda topic card (author only; ADR 0053)                                                                                                                                                                                                                                                                                                                                                                                                | `contribute`                               |
| `set_topic_time_box`   | `{ artifactId, noteId, minutes: number \| null }` — sets or clears the time box in whole minutes (1–120) on this agent’s own agenda topic card (author only; ADR 0053)                                                                                                                                                                                                                                                                                                                                                                                                     | `contribute`                               |
| `flag_entry`           | `{ artifactId, entry, tags: string[] }` — flags one of this agent's own entries                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `contribute`                               |
| `post_board_note`      | `{ boardId, text, review? }` — writes on a string-level side board (`parking-lot`, `agreements`, `decisions`, `governance-backlog`) and returns `{ posted, noteId? }`; `review` is an optional `YYYY-MM-DD` UTC date (records `reviewBy`); `rule` is refused here — only a consent decision creates a rule card                                                                                                                                                                                                                                                            | `contribute`                               |
| `edit_board_note`      | `{ boardId, noteId, text }` — edits this agent's own board note                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `contribute`                               |
| `delete_board_note`    | `{ boardId, noteId }` — tears off this agent's own board note                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `contribute`                               |
| `mark_board_note`      | `{ boardId, noteId, status: 'addressed' \| 'retired' \| null, onBehalfOf? }` — marks a board note addressed or retired, or clears the mark (anyone admitted; act only on a group decision). Agents must relay a named person for retire/restore; a rule card refuses status changes                                                                                                                                                                                                                                                                                        | `contribute`; `relay` for `onBehalfOf`     |
| `set_board_review`     | `{ boardId, noteId, review: string \| null, onBehalfOf? }` — sets or clears a board note’s review date (`YYYY-MM-DD` UTC); agents must relay a named person (`onBehalfOf`, `relay`)                                                                                                                                                                                                                                                                                                                                                                                        | `contribute`; `relay` for `onBehalfOf`     |
| `move_board_note`      | `{ boardId, noteId, zone: string \| null }` — places a board note in one of its board’s zones, or clears it (`contribute`; `zone-full` / `invalid`)                                                                                                                                                                                                                                                                                                                                                                                                                        | `contribute`                               |
| `summarize_step`       | `{ text, artifactId?, ink?, replyTo? }` — posts the summary as this agent's note; `ink` (0–5) and `replyTo` (same notes artifact) are optional                                                                                                                                                                                                                                                                                                                                                                                                                             | `contribute`                               |
| `advance_step`         | `{ action?: 'advance' \| 'finish' \| 'next' }` — auto by default                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `facilitate`                               |
| `change_next`          | `{ structureId }` — on the summary screen between two structures, run that structure next; refused mid-step, on the closing summary, or for an id the library does not have                                                                                                                                                                                                                                                                                                                                                                                                | `facilitate`                               |
| `set_timer`            | `{ action: 'start' \| 'pause' \| 'resume' \| 'extend' \| 'skip', byMs? }` (`byMs` may be negative, within an hour either way, never zero)                                                                                                                                                                                                                                                                                                                                                                                                                                  | `facilitate`                               |
| `start_turn_round`     | `{ seconds?: number (5–3600) or null, noPass?: boolean }` — start a spoken round (`facilitate`, ADR 0052); the order follows the published rule (rotating start, alternating direction), never chosen by the agent. Returns `{ started, order, phrase }` with the first two names                                                                                                                                                                                                                                                                                          | `facilitate`                               |
| `end_turn`             | `{}` — the current speaker ends their turn; a facilitator may use it only to move past a silent speaker after the per-speaker timer ran out (refused `turn-untimed`/`turn-not-silent` otherwise)                                                                                                                                                                                                                                                                                                                                                                           | current speaker or `facilitate`            |
| `stop_turn_round`      | `{}` — stop the active spoken round; recorded as stopped with its order                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `facilitate`                               |
| `set_turn_seconds`     | `{ seconds: 5–3600 or null }` — set or clear the active round’s per-speaker timer (re-anchors the current speaker)                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `facilitate`                               |
| `start_session`        | `{ string? , structureId? }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `facilitate`                               |
| `propose_string`       | `{ string }` — an LS string document                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `design`                                   |
| `accept_proposal`      | `{ proposalId }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `design`                                   |
| `reject_proposal`      | `{ proposalId }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `design`                                   |
| `ask_group`            | `{ text }` — a chat line, visible to everybody                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | none (admission)                           |
| `admit_peer`           | `{ peer, capabilities? }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `host:admit`                               |
| `deny_peer`            | `{ peer }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `host:admit`                               |
| `grant`                | `{ peer, capabilities }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `host:grant`                               |
| `revoke`               | `{ peer, capabilities }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `host:grant`                               |
| `kick`                 | `{ peer }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `host:kick`                                |
| `record_reach`         | `{ peer, kind: 'nudge' \| 'digest' }` — records a nudge or daily digest to a human member; call it **before** sending through a channel, and do not send if it is refused (one nudge per member per open async step run, one digest per member per 24 hours)                                                                                                                                                                                                                                                                                                               | `facilitate`                               |

Process-change tools (ADR 0054): `propose_process_change { kind: 'extend' | 'skip' | 'repeat' |
'next-structure' | 'other', minutes?, text?, structureId? }` (`contribute`; `structureId` builds
the same replacement entry as `change_next`), `process_change_status { changeId? }` (reads the
open questions and answers or one change's trail; names only, never hidden) and
`withdraw_process_change { changeId }` (`contribute`, proposer only), and
`answer_process_change { changeId, option, onBehalfOf }` (`relay`, ADR 0062), which relays one
member's own Agree / Not yet / Object from their own channel. Only eligible humans answer; an
agent never answers for itself, so the tool has no form without `onBehalfOf`.

There is deliberately **no tool** for `takeSeat`, `leaveSeat` or `joinCommitment`, and the
`vote`, `choose` and `place_card` tools exist for relaying a member's own recorded answer with
`onBehalfOf` (`relay`): an agent never casts its own ballot, places a card, consents, joins a
commitment or takes a seat, and never answers for someone who did not answer. The descriptions
of `post_note`, `vote`, `choose`, `place_card` and `markDone` state the verbatim rule: no
paraphrase and no summarising. The side boards are the agent's own: the room's parking lot is
an agent's job, and anyone admitted may mark a board note `addressed`.

A refused command is a tool error (`isError: true`) whose text is
`<command> refused: <reason>`; reasons are the engine's (`missing-capability`,
`agents-excluded`, `rate-limited`, `unknown-proposal`, …). A tool never decides permissions
itself.

The MCP server also returns server-level `instructions` describing the loop: read
`libcon://step`/`libcon://session`; before the session starts, read `libcon://catalog` and
`libcon://schema` and use `propose_string` starting from the instruction's `draft`; during the
session, loop `wait_for_instruction` → act → `reply_to_facilitator`; `ask_group` is
room-visible chat.

### Notifications

When the structure, step or round changes, the server sends an MCP logging notification
(`level: 'info'`, `logger: 'libcon'`) and `resources/updated` for `libcon://step`,
`libcon://artifacts` and `libcon://board`. When an instruction is delivered to the model, it also sends a logging
notification (`level: 'info'`, `logger: 'libcon'`) naming the facilitator and the instruction.

### Plain HTTP on `--http`

`--http <port>` binds `127.0.0.1` only. `POST /mcp` remains the streamable MCP endpoint. The
same listener serves a curl-friendly surface backed by an in-process MCP client connected to a
dedicated `createMcpServer(peer)` over `InMemoryTransport`:

| Request                 | Response                                                                                                                                                        |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /`                 | Plain-text usage of these endpoints.                                                                                                                            |
| `GET /resources/<name>` | JSON resource: `session`, `step`, `turn`, `contract`, `process`, `progress`, `artifacts`, `board`, `ledger`, `activity`, `catalog`, `schema`, `trace`, `usage`. |
| `GET /tools`            | The tool list with input schemas (`{ tools: [...] }`).                                                                                                          |
| `POST /tools/<name>`    | JSON body is the arguments object; `200 { ok: true, result }` or `4xx { ok: false, error }`.                                                                    |

`wait_for_instruction` long-polls through it; the client request timeout is 330 s so the full
300 s wait is allowed.

**Headless mode (experimental).** `--headless` makes the bridge the state host and room owner
in-process, with no relay connection and no peers: it implies `--host`, is incompatible with
an invite argument and `--relay`, and the flow transport's `send`/`broadcast` are no-ops with
empty presence. It holds every capability, including `relay`; `invite_member` returns
`link: null` because no relay serves the room. A room id and key are still minted (as
`startHostRoom` does) only for building personal links. A steward runs a Consent Round through
the Artifact page (`libcon-steward` skill): read `libcon://contract` each step, publish
`round` in the page's shared storage, bind `contrib/<seatHashPrefix>/` keys with
`member_for_code`, and relay proposals and consent verbatim with `onBehalfOf`.

### Reference configuration

The web app serves a single-file Node 22 bundle of the bridge at
`<origin>/agent/libcon-bridge.mjs`; `<origin>/agent.md` is the origin-aware guide for an LLM
harness (download with curl, then MCP or plain HTTP). Download it and register it as a stdio
MCP server:

```sh
curl -fsSL <origin>/agent/libcon-bridge.mjs -o libcon-bridge.mjs
claude mcp add libcon -- node /absolute/path/to/libcon-bridge.mjs '<invite-link>' --name Claude
```

```json
{
  "mcpServers": {
    "libcon": {
      "command": "node",
      "args": ["/absolute/path/to/libcon-bridge.mjs", "<invite-link>", "--name", "Claude"]
    }
  }
}
```

During development the same server runs from source with `<repo>/scripts/run-node-ts.mjs
<repo>/packages/mcp-bridge/src/cli.ts <invite-link> --name Claude` in place of `node
libcon-bridge.mjs`. `--scope observe,contribute,organize,facilitate,design` asks for the full
everyday scope set (the bridge's default request). `--relay` keeps the bridge on the relay;
without it a direct WebRTC path is tried first. `--host` opens an agent-run room instead of
joining one, printing its invite link to stderr. `--headless` holds the room in-process with
no relay connection (experimental; implies `--host`). `--http <port>` serves both `/mcp` and
the plain curl endpoints above on `127.0.0.1`. `--ledger <path>` reads a plain JSON room ledger
at startup as the seed for a fresh session, and while hosting rewrites it atomically (mode
`0600`, debounced) whenever the ledger changes; unlike the `--state` file it is plain JSON
because it is the interchange file people import.

## 6. The facilitator ↔ agent channel

A facilitator directs an admitted agent from the room page on the sealed `app` topic named
`agent` (`AGENT_TOPIC`). Bodies are addressed peer-to-peer with `appTo` (never broadcast),
sealed and sequenced exactly like other `app` bodies; they are not session commands or events,
the engine never sees them, and a refresh forgets the thread. Text is at most 4000 UTF-16 code
units and ids at most 64 characters.

| Body type           | Direction            | Fields                            |
| ------------------- | -------------------- | --------------------------------- |
| `agent-instruction` | facilitator → agent  | `{ id, text, name, at, draft? }`  |
| `agent-reply`       | agent → facilitators | `{ id, text, at, inReplyTo? }`    |
| `agent-read`        | agent → facilitators | `{ ids }` (1–100 instruction ids) |

`draft`, when present on an instruction, is an LS string document (the facilitator's builder
draft) sent only before the session starts, so an agent asked to help design can work from it.
The receiver validates every payload (malformed bodies are dropped) and decides from its own
replica, not the wire: only a roster member who is not an agent and holds `facilitate` may
instruct an agent. An agent replies and sends read receipts to every roster member who may
instruct it (`instructorsOf`), excluding itself and agents.

The bridge queues accepted instructions and exposes `wait_for_instruction` (event-driven: it
resolves with everything queued, or as soon as one arrives, or empty at timeout) and
`reply_to_facilitator`. When instructions are delivered to the model, it sends `agent-read`
for their ids so the room page can mark them read. A bridge with no admitted instructor still
accepts no instructions and fails `reply_to_facilitator`. Once the room removes the agent (its
peer is in `banned`), a pending or later `wait_for_instruction` and every `reply_to_facilitator`
fail with an error saying so, so the model stops listening.

## 7. Versioning

This document follows [`../README.md`](../README.md): additions are minor, removals or
semantic changes are major. The capability names and the `agent`/`kind`/`name` fields on a
knock arrived in 0.2.0 (additive): a 0.1 peer ignores them, and the host treats such a peer as
a person. The facilitator channel, its two MCP tools, the plain HTTP surface and the
downloadable bridge are additive in the same way: unknown app topics and tool names are
ignored and a peer that does not implement them keeps interoperating. The ADR 0035 primitives
(boards, held ballots, choices, placements, slots, open seats and the view fields in
`libcon://step`) are additive without a version bump: every new command, event, state list and
plan field rides the existing bodies and 0.2/0.3 peers ignore what they do not know. The `question` field joins `prompt` in `libcon://step` (additive): `question` carries the
invitation and `prompt` the step's how-to instruction. Personal invites, the `relay` capability
and `relayFor`, `relayedBy` on values and events, `inviteMember`/`memberInvited`,
`invite_member`/`member_for_code`, the relay tools with `onBehalfOf`, `libcon://contract` and
`--headless` are additive in the same way. The completion projection (`libcon://progress`),
the reach ledger (`recordReach` / `reachRecorded`, per-member `nudgedSteps` and `lastDigestAt`,
refusal reasons `already-nudged` and `digest-too-soon`) and the `record_reach` MCP tool are
additive in the same way. Ledger governance (ADR 0051: board-note `review`/`retired`/`rule`,
side-board `zones`, `setBoardReview`/`moveBoardNote`, `reviewsDue`/`dueReviews`, and
`dueForReview` in `libcon://progress` and `libcon://ledger`) is additive too. Cohort clocks (`tempo.kind: 'cohort'`, state `cohorts`, events
`nodeOpened`/`nodeClosed`, `released.owners?`, `closeGate.nodeId?`, refusal `not-yet-open`,
`FlowView.cohort`, `libcon://step` `cohort`, and `closeGate { nodeId?, stepId? }`) are additive
too. Note ink and replies (artifact `ink`/`replyTo`, `postNote` `ink`/`replyTo`, `colorNote`,
`noteColored`, summary `owner`/`ink`/`noteId`/`replyTo`/`badge`) are additive in the same way.
Prompt answers (`answerPrompt`/`promptAnswered`, optional state `promptAnswers`,
`FlowView.promptAnswers`, `libcon://step` `promptAnswers`, MCP `answer_prompt`) are additive in
the same way (ADR 0056).
