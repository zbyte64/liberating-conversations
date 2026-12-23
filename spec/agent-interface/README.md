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

| Scope           | Gates                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `observe`       | Being in the room and reading what its view shows.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `contribute`    | `postNote` (a note, list entry or commitment; a slotted card, a commitment's by-when date, a note's `ink` and a `replyTo` are fields on it), `colorNote` (set or clear the sender's own note `ink`), `vote` (a dot), `flagEntry` (one of the sender's own entries: a list entry, or on a notes artifact the `noteId` of one's own live card), `placeCard`, `choose`, `joinCommitment`, the four board-note commands (`postBoardNote`, `editBoardNote`, `deleteBoardNote`, `markBoardNote`), and `takeSeat`/`leaveSeat`. |
| `organize`      | `cluster` and `tag`: reshaping how values are _read_, never rewriting them.                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `facilitate`    | `start`, `advanceStep`, `finishStructure`, `nextStructure`, `changeNext` (on a summary screen, replacing the structure next), `release` (revealing held values), `closeGate` (closing an async step's gate), `recordReach` (logging a steward nudge or digest before it is sent) and the five timer commands. A step's timer starts running when the step starts; `extendTimer` takes a negative `byMs` to shorten it.                                                                                                  |
| `design`        | `proposeString`, `acceptProposal`, `rejectProposal` (the string, before it runs).                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `relay`         | `relayFor` on `postNote`, `vote`, `choose`, `placeCard`, `markDone` and `joinCommitment`: write as another member (proxy authorship, ADR 0037). Not in either default list; the host grants it.                                                                                                                                                                                                                                                                                                                         |
| `host:admit`    | `admit`, `deny` and `inviteMember` — the lobby and personal invites.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `host:grant`    | `grant` and `revoke` — other members' scopes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `host:kick`     | `kick` — removal, which also bans the peer for the rest of the session.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `host:settings` | `settings` — session-wide choices such as `disableLocalSaving`.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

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

| URI                  | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `libcon://session`   | `{ roomId, peerId, isHost, state }` — the state as this agent may see it (redacted, §3).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `libcon://step`      | `{ structureId, structureTitle, stepId, stepTitle, question, prompt, round, rounds, timeLeft, remainingMs, tempo, gate, cohort, personalTimerMs, timerRunning, timerPaused, groups, myGroup, visibility, surface?, heldArtifacts, heldCounts, trail, priorRungs, boards, sealed, placements, choices, slotTallies, openSeats? }`. `tempo` is `'sync'` or `'async'`; `gate` is `null` on a sync step (or the span overview) or `{ open, closedReason, deadlineAt, remainingMs, quorum, done, whenAllDone, hand, silence, abstained }` on an async one or the viewer's cohort node; `cohort` is `null` outside a cohort span or `{ myNode, waitingFor, nodes: [{ id, stepId, stepTitle, members, state, contributed, done }] }` (counts only; `myNode` is `null` for an agent or a peer outside every node, who sees the overview with no step content); a cohort span still reports `tempo: 'async'`; `personalTimerMs` is the suggested personal timebox or `null`. `heldArtifacts` omits author-only (`reveal: 'never'`), step-end and gate artifacts; `heldCounts` is a content-free count per held artifact id. `question` is the invitation framing the entry (the entry's invitation, else the string's invitation, else the structure's); `prompt` is the running step's how-to (the entry's prompt override, else the step's prompt). `boards` lists the string's side boards and live notes (visible to agents); `sealed` gives each unrevealed held ballot's `cast` count and `reveal` timing; `placements` and `choices` appear only once their ballot is revealed; `slotTallies` gives per-slot dot/point totals; `openSeats` carries `{ seats, seated, mine }` when the step declares open seats. |
| `libcon://contract`  | The current step contract as pure data (`stepContractOf(state, view)`): `{ structureId, structureName, stepId, stepTitle, prompt, reentry, cost, visibility, tempo, gate, inputs, unsupported? }`. `inputs` has one entry per artifact a person writes: `text` (with `prefix?`, `max`), `choose` (options and `over` cards), `vote` (budget and `over`), or `place` (axes and `over`); each carries `held` and `reveal`. No presentation names. An `agents-excluded` step still states the ask but every `over` list is empty; a step with an inexpressible artifact kind returns `inputs: []` and `unsupported`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `libcon://artifacts` | `{ artifacts, clusters, tags, entryTags, harvest, dots }` for the current step.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `libcon://activity`  | The room's decisions, newest first: `{ seq, at, actor, actorName, text, kind, agent }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `libcon://catalog`   | `{ structures: [StructurePlan] }` — the library an agent designs from: steps, groupings, routing, roles, boards and artifacts (including `of`/`options`/`consent`/`slots`/`sentence`/`attachTo`/`depth`/`due`/`joinable`, resolved `held`/`reveal`, budget `step`/`perSlot`, and `depends-on` link relations).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `libcon://schema`    | `{ structure, plan, string, expandedString }` — the JSON Schemas a proposal must satisfy, including the ADR 0035 structure fields `serves`/`produces`/`accepts`, board declarations, and the board, axis, slot, zone, artifact and role shapes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `libcon://trace`     | The bridge's own bounded diagnostics trace, newest last.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `libcon://usage`     | `{ since, framesIn, framesOut, bytesIn, bytesOut, reconnects, saves, estimatedRequests }`. Relay frames and UTF-8 bytes counted at the bridge's sockets, reconnects and state saves; `estimatedRequests = connects + ceil(framesOut / 20)` (frames the bridge sends are the relay's incoming messages, billed 20:1; outgoing are free; connects are one request each). Leg pings auto-answered by the relay may or may not be billed — treat that difference as unknown. Available over `--http` at `GET /resources/usage`, and printed hourly and at shutdown with `--verbose`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `libcon://progress`  | Completion counts for the viewer's step, as `progressOf(state, view, present)` serves them: `{ stepId, stepTitle, visibility, tempo, gate, members: [{ peer, name, invited, present, contributed, done, nudged, lastDigestAt }] }`. Humans only (no agents). Counts only: no text, ids, options or tallies; a held value still counts as a contribution and an `agents-excluded` step still reports its counts. Inside a cohort span, a viewer seated in a node gets that node's humans and gate; an agent gets the overview (each member against their node at the span's current step). `present` is true while the member is on the relay now (false in headless mode); `nudged` and `lastDigestAt` come from the reach ledger (`recordReach`). Available over `--http` at `GET /resources/progress`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

The string plan in `libcon://session` (and a snapshot) carries `boards`, and the live state lists
`joins` (`{ stepId, artifactId, owner, helpers }`), `openSeats` (`{ stringIndex, stepId,
seated }`) and `releases` (`{ stepId, artifactId }`); board notes are artifacts with
`stepId: '@board'`. New events on the flow stream are
`placed`, `chose`, `commitmentJoined`, `seatTaken`, `seatLeft` and the shared `released` (now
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
`exportedAt` ≤ 8.64e15 ms. See
[`../protocol/README.md`](../protocol/README.md) for every field and command.

### Tools

Ledger tools (ADR 0046): `keep_board_note { boardId, noteId, keep }` keeps or unkeeps this
agent’s own entry on a keep board (`contribute`; never mark Keep for someone else — refused
`not-owner`); `mark_commitment { stepId, artifactId, status: 'done' | 'dropped' | null }` marks
this agent’s own commitment closed or open (`contribute`, or a facilitator on a carried ledger
commitment).

Board tools (ADR 0040 §9, ADR 0044): `generate_board { shape: 'grid' | 'plane' | 'spectrum' | 'radial' | 'rings' | 'balance' | 'story-arc' | 'lanes', columns?, rows?, x?, y?, quadrants?, centre?, axis?, stops?, arms?, rings?, goal?, for?, against?, time?, fortune?, beats?, arc?, lanes? }` returns `{ shape, svg }` (authoring helper for custom structures; no room capability); `place_in_zone { artifactId, noteId, zone }` moves this peer’s own note card into a zone its notes artifact declares (`contribute`; sends `moveNote` with `zone` only, leaving its drawn position). A zone may declare `capacity` (1–50); a move into a full zone is refused with `zone-full`.

| Tool                   | Input                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Scope                                      |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `wait_for_instruction` | `{ timeoutSeconds? }` (1–300, default 50) — long-poll for facilitator instructions (§6); each is `{ id, from, fromName, text, at, draft? }`                                                                                                                                                                                                                                                                                                           | admission                                  |
| `reply_to_facilitator` | `{ text, inReplyTo? }` — answer the room's facilitators on the agent channel (§6); `text` 1–4000                                                                                                                                                                                                                                                                                                                                                      | admission                                  |
| `post_note`            | `{ artifactId, text?, list?, forOwner?, attachedTo?, slot?, due?, ink?, replyTo?, onBehalfOf? }` (`slot` fills a sentence-builder column; `due` is a commitment's `YYYY-MM-DD`; `attachedTo` hangs the card on a card of the step's `attachTo` artifact; `ink` is a palette index 0–5 and `replyTo` names a live card on the same notes artifact, one level deep; `onBehalfOf` maps to `relayFor`, verbatim only, mutually exclusive with `forOwner`) | `contribute`; `relay` for `onBehalfOf`     |
| `vote`                 | `{ artifactId, forOwner, forId, noteFor?, side?, allocation?, remove?, onBehalfOf }` — relays a member's own dot; agents never vote for themselves                                                                                                                                                                                                                                                                                                    | `relay`                                    |
| `choose`               | `{ artifactId, noteId, option: string \| null, onBehalfOf }` — relays a member's own choice or consent answer; agents never choose for themselves                                                                                                                                                                                                                                                                                                     | `relay`                                    |
| `place_card`           | `{ artifactId, noteId, values: Record<string, number> \| null, onBehalfOf }` — relays a member's own placement; agents never place for themselves                                                                                                                                                                                                                                                                                                     | `relay`                                    |
| `invite_member`        | `{ name }` — mints a personal member secret and returns `{ peer, name, code, link }` (`link` is null in headless mode); the code is 64-hex and stays private                                                                                                                                                                                                                                                                                          | `host:admit`                               |
| `member_for_code`      | `{ code }` — resolves `seatHash(code)` against the roster and returns `{ peer, name }`, else an error                                                                                                                                                                                                                                                                                                                                                 | admission                                  |
| `cluster_artifacts`    | `{ artifactId, stepId?, clusters: [{ label, members: [{owner, artifactId}] }] }`                                                                                                                                                                                                                                                                                                                                                                      | `organize`                                 |
| `tag_artifact`         | `{ artifactId, owner, stepId?, tags: string[] }`                                                                                                                                                                                                                                                                                                                                                                                                      | `organize`                                 |
| `release`              | `{ artifactId, stepId? }` — reveals every held value of that artifact; refused for `never` artifacts and for a running `step-end` ballot                                                                                                                                                                                                                                                                                                              | `facilitate`                               |
| `markDone`             | `{ done, onBehalfOf? }` — marks this peer done with the open async step's gate, or clears the mark with `false`; `onBehalfOf` relays a member's own done mark (`relay`)                                                                                                                                                                                                                                                                               | none (admission); `relay` for `onBehalfOf` |
| `closeGate`            | `{ nodeId?, stepId? }` — closes the current async step's gate by hand, or one open cohort node with `nodeId` (inside a span without it is `invalid`); the step stays until advanced                                                                                                                                                                                                                                                                   | `facilitate`                               |
| `flag_entry`           | `{ artifactId, entry, tags: string[] }` — flags one of this agent's own entries                                                                                                                                                                                                                                                                                                                                                                       | `contribute`                               |
| `post_board_note`      | `{ boardId, text }` — writes on a string-level side board (`parking-lot`, `agreements`, `decisions`) and returns `{ posted, noteId? }`                                                                                                                                                                                                                                                                                                                | `contribute`                               |
| `edit_board_note`      | `{ boardId, noteId, text }` — edits this agent's own board note                                                                                                                                                                                                                                                                                                                                                                                       | `contribute`                               |
| `delete_board_note`    | `{ boardId, noteId }` — tears off this agent's own board note                                                                                                                                                                                                                                                                                                                                                                                         | `contribute`                               |
| `mark_board_note`      | `{ boardId, noteId, status: 'addressed' \| null }` — marks a board note addressed, or clears the mark (anyone admitted)                                                                                                                                                                                                                                                                                                                               | `contribute`                               |
| `summarize_step`       | `{ text, artifactId?, ink?, replyTo? }` — posts the summary as this agent's note; `ink` (0–5) and `replyTo` (same notes artifact) are optional                                                                                                                                                                                                                                                                                                        | `contribute`                               |
| `advance_step`         | `{ action?: 'advance' \| 'finish' \| 'next' }` — auto by default                                                                                                                                                                                                                                                                                                                                                                                      | `facilitate`                               |
| `change_next`          | `{ structureId }` — on the summary screen between two structures, run that structure next; refused mid-step, on the closing summary, or for an id the library does not have                                                                                                                                                                                                                                                                           | `facilitate`                               |
| `set_timer`            | `{ action: 'start' \| 'pause' \| 'resume' \| 'extend' \| 'skip', byMs? }` (`byMs` may be negative, within an hour either way, never zero)                                                                                                                                                                                                                                                                                                             | `facilitate`                               |
| `start_session`        | `{ string? , structureId? }`                                                                                                                                                                                                                                                                                                                                                                                                                          | `facilitate`                               |
| `propose_string`       | `{ string }` — an LS string document                                                                                                                                                                                                                                                                                                                                                                                                                  | `design`                                   |
| `accept_proposal`      | `{ proposalId }`                                                                                                                                                                                                                                                                                                                                                                                                                                      | `design`                                   |
| `reject_proposal`      | `{ proposalId }`                                                                                                                                                                                                                                                                                                                                                                                                                                      | `design`                                   |
| `ask_group`            | `{ text }` — a chat line, visible to everybody                                                                                                                                                                                                                                                                                                                                                                                                        | none (admission)                           |
| `admit_peer`           | `{ peer, capabilities? }`                                                                                                                                                                                                                                                                                                                                                                                                                             | `host:admit`                               |
| `deny_peer`            | `{ peer }`                                                                                                                                                                                                                                                                                                                                                                                                                                            | `host:admit`                               |
| `grant`                | `{ peer, capabilities }`                                                                                                                                                                                                                                                                                                                                                                                                                              | `host:grant`                               |
| `revoke`               | `{ peer, capabilities }`                                                                                                                                                                                                                                                                                                                                                                                                                              | `host:grant`                               |
| `kick`                 | `{ peer }`                                                                                                                                                                                                                                                                                                                                                                                                                                            | `host:kick`                                |
| `record_reach`         | `{ peer, kind: 'nudge' \| 'digest' }` — records a nudge or daily digest to a human member; call it **before** sending through a channel, and do not send if it is refused (one nudge per member per open async step run, one digest per member per 24 hours)                                                                                                                                                                                          | `facilitate`                               |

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

| Request                 | Response                                                                                                                                     |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /`                 | Plain-text usage of these endpoints.                                                                                                         |
| `GET /resources/<name>` | JSON resource: `session`, `step`, `contract`, `progress`, `artifacts`, `board`, `ledger`, `activity`, `catalog`, `schema`, `trace`, `usage`. |
| `GET /tools`            | The tool list with input schemas (`{ tools: [...] }`).                                                                                       |
| `POST /tools/<name>`    | JSON body is the arguments object; `200 { ok: true, result }` or `4xx { ok: false, error }`.                                                 |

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
additive in the same way. Cohort clocks (`tempo.kind: 'cohort'`, state `cohorts`, events
`nodeOpened`/`nodeClosed`, `released.owners?`, `closeGate.nodeId?`, refusal `not-yet-open`,
`FlowView.cohort`, `libcon://step` `cohort`, and `closeGate { nodeId?, stepId? }`) are additive
too. Note ink and replies (artifact `ink`/`replyTo`, `postNote` `ink`/`replyTo`, `colorNote`,
`noteColored`, summary `owner`/`ink`/`noteId`/`replyTo`/`badge`) are additive in the same way.
