# Protocol (v0 draft)

The wire protocol between peers: the relay frames, the encrypted envelope, message bodies,
encryption and sequencing. This is the Phase 1 draft; nothing here is frozen before 1.0
(see `spec/README.md` for the versioning policy).

**Source of truth.** Everything on this page describes `packages/protocol`, and the JSON
Schemas in [`schemas/`](schemas/) are generated from that package's Zod schemas by
`pnpm generate:schemas`. `pnpm test` fails when the committed schemas differ from what the
code produces, so this document and the implementation cannot drift apart in silence.

## 1. The relay (WebSocket, Worker → Room Durable Object)

One WebSocket per participant, opened at `GET /room/<roomId>` (an upgrade request). The room
is a star: everyone connects to one memory-only Durable Object. The relay never sees plaintext
and never stores anything.

**Client → relay frames**

| Frame   | Shape                                     | Meaning                                                                     |
| ------- | ----------------------------------------- | --------------------------------------------------------------------------- |
| `hello` | `{ type: 'hello', v: '<major>.<minor>' }` | The version this client speaks.                                             |
| `chat`  | `{ type: 'chat', envelope }`              | One sealed envelope for one peer (`envelope.to`) or for everyone (no `to`). |

**Relay → client frames**

| Frame       | Shape                                           | Meaning                                                                                                                    |
| ----------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `welcome`   | `{ type: 'welcome', roomId, peerId, v, peers }` | The room's opaque ID for this socket, and the peers already present. `peerId` is the only identity the relay ever assigns. |
| `presence`  | `{ type: 'presence', peers }`                   | The room's current opaque peer IDs, sent on every join and leave.                                                          |
| `chat`      | `{ type: 'chat', envelope }`                    | A forwarded envelope, unchanged.                                                                                           |
| `error`     | `{ type: 'error', code, message }`              | `invalid_message`, `invalid_envelope`, `unknown_recipient`, `rate_limited`, `major_mismatch`.                              |
| `hello-ack` | `{ type: 'hello-ack', v }`                      | The room accepted the client's version.                                                                                    |

The relay validates the outer envelope's shape, its room ID and its major version, and
forwards the payload byte for byte. It never parses, logs or stores the payload. A per-socket
token bucket (300 frames burst, 60/s refill) protects the room from one flooding client; a
room accepts at most 30 sockets.

**The `welcome`/`presence` problem for reconnecting hosts.** A socket that reconnects gets a
_new_ opaque ID, so a host that lost its socket must treat itself as the first participant of a
fresh room (everyone else re-knocks). This is why a reconnect is a new join, not a resume.
Two details follow from it: a `presence` that names the host's own new ID arrives before the
host has adopted it, and a host must not read its own fresh socket as a peer that left; and a
peer the room lists is **not thereby admitted** — `presence` reports who shares the relay, and
the lobby admits from a knock alone (see the `identity` body in §3).

## 2. The envelope

Every peer-to-peer body — lobby knocks, admits, roster updates, chat, clock sync and WebRTC
signaling alike — travels inside one envelope:

```json
{
  "v": "0.1",
  "roomId": "r…",
  "from": "p3",
  "to": "p7",
  "seq": 12,
  "type": "relay",
  "payload": { "iv": "<12-byte nonce, base64url>", "epoch": 1, "ct": "<ciphertext+tag, base64url>" }
}
```

| Field     | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `v`       | `<major>.<minor>`; a minor mismatch is accepted, a major mismatch is refused with `major_mismatch`.                                                                                                                                                                                                                                                                                                                                                                                  |
| `roomId`  | The room this envelope belongs to; the relay refuses envelopes for another room.                                                                                                                                                                                                                                                                                                                                                                                                     |
| `from`    | The sender's opaque relay ID. Bound into the AAD, so it cannot be rewritten unnoticed.                                                                                                                                                                                                                                                                                                                                                                                               |
| `to`      | Optional recipient. Present = targeted, absent = for every peer in the room.                                                                                                                                                                                                                                                                                                                                                                                                         |
| `seq`     | Per sender, strictly increasing. Receivers de-duplicate by `(from, seq)` and keep the highest number seen per sender: a frame that arrives over both the data channel and the relay is delivered once, and an older number is treated as stale. **Consequence for a host:** a participant's own sends and the bodies the host sends to it share one sender identity, so a host must number every body it sends into the participant's stream or its frames will be dropped as stale. |
| `type`    | `relay` (application body) or `signal` (WebRTC negotiation).                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `payload` | `iv` (12-byte AES-GCM nonce, base64url), `epoch` (key epoch, ≥ 1), `ct` (ciphertext with the GCM tag, base64url).                                                                                                                                                                                                                                                                                                                                                                    |

## 3. Message bodies (inside the envelope)

| `type`                      | Fields                                     | Sent by                                | Meaning                                                        |
| --------------------------- | ------------------------------------------ | -------------------------------------- | -------------------------------------------------------------- |
| `knock`                     | `name`, `kind` (`browser`/`node`/`bridge`) | participant → host                     | Ask to join the room.                                          |
| `admit`                     | `peer`                                     | host → participant                     | Admitted; the participant may now offer a WebRTC connection.   |
| `deny`                      | `peer`                                     | host → participant                     | Refused.                                                       |
| `roster`                    | `entries: [{ peer, name }]`                | host → everyone                        | The admitted participants, in admission order.                 |
| `chat`                      | `body`                                     | anyone → host (fanned out by the host) | A line of conversation.                                        |
| `ping`                      | `id`, `t0`                                 | participant → host                     | Clock-sync probe; the host answers with `pong`.                |
| `pong`                      | `id`, `t0`, `t1`                           | host → participant                     | Echo of the probe with the host's receive time.                |
| `clock-ping` / `clock-pong` | `t0` / `t0`, `t1`                          | either direction                       | The same exchange with named fields, for peers that prefer it. |
| `resync`                    | `since`                                    | participant → host                     | Ask for anything after `since` (after a reconnect).            |
| `identity`                  | `peer`, `name?`                            | participant → room (broadcast)         | "This is the relay address my current socket answers on."      |

Every body carries `seq` and a `clock` stamp `{ offset, age }`: the sender's estimate of its
offset to the host and how old that estimate is. Receivers use it for ordering and later for
timers.

**The `identity` body** exists because the room gives every socket a new opaque address. A
participant that reconnects announces its new address (and the name it last knocked with) on
the new socket before it knocks again, as a **broadcast**: a frame addressed to the old hub
address would be refused by the room (`unknown_recipient`) before the host could read it. A
host that has lost that participant matches the name against exactly one member the room no
longer lists, adopts the new address and re-admits the participant; the hub's `admit` then
tells the participant which address to use from now on. A `ping` from an unknown sender has
the same effect for the reply, which is why a reconnected participant can answer the host's
clock probe immediately.

### 3.1 Flow bodies (the session engine, `topic: 'flow'`)

The engine's messages travel on the sealed `app` topic `flow`. Phase 2 defined commands,
events, snapshots, knocks and refusals; Phase 4 adds the resilience set (ADR 0026), which
carries the state host, its deputy and the rest of the room through a host loss.

| `type`                   | Fields                                                                           | Sent by                     | Meaning                                                                                                                                                                                                                                                                  |
| ------------------------ | -------------------------------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `flow-command`           | `command`, `payload`                                                             | peer → state host           | Run one command. `payload` is a `Command` object (see below), validated at the boundary.                                                                                                                                                                                 |
| `flow-event`             | `events: [SequencedEvent]`                                                       | state host → room           | Committed events, in seq order.                                                                                                                                                                                                                                          |
| `flow-snapshot-request`  | `afterSeq`                                                                       | peer → state host           | "Send me the state; I am behind."                                                                                                                                                                                                                                        |
| `flow-snapshot`          | `snapshot: { seq, at, state }`                                                   | state host → peer / room    | The whole state.                                                                                                                                                                                                                                                         |
| `flow-knock`             | `requested`, `name?`, `kind?`, `agent?`, `ephemeralKey?`, `via?`, `key?`, `sig?` | peer → state host           | A lobby fact (not a command). `agent: true` badges the peer as an agent and requests the scopes in `requested`. A knock-only frame carries its ephemeral P-256 public key and `via: 'knock'`. A key-group knock carries its `did:key` and the lobby challenge signature. |
| `flow-welcome`           | `welcome: { ephemeralKey, iv, ct }`                                              | state host → knocker        | The room key and epochs, encrypted to the knocker's ephemeral key and bound to both ephemeral public keys (ADR 0070 §2); the inner plaintext carries the knock's `knockedEpoch`.                                                                                         |
| `flow-refusal`           | `command`, `reason`, `detail`                                                    | state host → sender         | A command was refused; refusals are not events; `reason: 'lobby-full'` answers a knock past the pending cap.                                                                                                                                                             |
| `flow-replicate`         | `snapshot?`, `events`                                                            | state host → deputy         | The replication stream. A new deputy gets the snapshot once, then the events after it.                                                                                                                                                                                   |
| `flow-replica-ack`       | `throughSeq`                                                                     | deputy → state host         | "I hold everything up to here." **The commit rule: nothing is broadcast to the room until this arrives.**                                                                                                                                                                |
| `flow-replica-snapshot`  | `snapshot`                                                                       | deputy → state host         | What the replica already holds, when a new host asks.                                                                                                                                                                                                                    |
| `flow-replica-gap`       | `afterSeq`                                                                       | deputy → state host         | The stream skipped a number; resend after `afterSeq`.                                                                                                                                                                                                                    |
| `flow-identity`          | `previous?`, `peer`, `name?`, `secret?`, `key?`, `sig?`                          | rejoining peer → state host | "I am the person you knew as `previous`, now on this socket." The host records `identityChanged`. A key group answers with a `did:key` and a signature over the host challenge; a seat secret is refused once a key is bound.                                            |
| `flow-challenge-request` | `purpose?` (`knock`/`identity`/`bind`)                                           | peer → state host           | Ask for a single-use challenge nonce.                                                                                                                                                                                                                                    |
| `flow-challenge`         | `nonce`, `purpose?` (`knock`/`identity`/`bind`)                                  | state host → peer           | The nonce a key member signs as UTF-8 `nonce ‖ roomId ‖ peerId` (ADR 0069). A spent nonce is refused `key-required`.                                                                                                                                                     |
| `flow-election`          | `deputy`, `term`, `heartbeatAt`                                                  | state host → room           | Heartbeat: "I am alive, and this is my deputy." Silence past the window starts a takeover.                                                                                                                                                                               |
| `flow-handoff`           | `term`, `snapshot`                                                               | state host → deputy         | Voluntary handoff: the deputy becomes the state host for `term`.                                                                                                                                                                                                         |
| `flow-host-elected`      | `peer`, `term`                                                                   | promoted deputy → room      | "I am the state host now." Peers address their commands to `peer` and reconcile by seq.                                                                                                                                                                                  |

**Knock-only link (ADR 0070).** `/r/<roomId>#n=<knock key>` carries a 43-character base64url
key derived as `HKDF-SHA-256(room key, empty salt, info "libcon knock v1:" + knockEpoch, 32
bytes)`; `knockEpoch` is a non-negative integer in room state (starting at 0, incremented by
the `rotateKnockLink` command, `host:admit`). HKDF is one-way, so the knock key reveals nothing
about the room key. A holder of only the knock key may send exactly one frame type,
`flow-knock`, sealed under the knock key, carrying `name`, `requested` and an ephemeral ECDH
P-256 public key (`ephemeralKey`, 65-byte raw point, base64url). The state host ignores every
other frame sealed under the knock key and never broadcasts room content under it.

When a `host:admit` holder admits a knock-only knocker, the state host sends `flow-welcome`
sealed under the knock key. Its inner `welcome` is AES-256-GCM ciphertext encrypted with
`HKDF-SHA-256(ECDH-P-256(knocker ephemeral private, host ephemeral public))` (empty salt,
info `libcon welcome v1`) and AAD
`libcon-welcome|<length of roomId>:<roomId>|<knocker ephemeral public>|<host ephemeral public>`;
the plaintext is the JSON `{ roomKey, epoch, knockEpoch, knockedEpoch }`, where
`knockedEpoch` is the knock epoch under which the knock being answered was sealed.
Anyone else holding the knock key sees only that a welcome happened; only the ephemeral
private key holder reads the room key. The knocker additionally verifies
`knockKeyOf(roomKey, knockedEpoch)` equals the knock key it holds and that
`knockedEpoch <= knockEpoch` before switching to the room key: another holder of the same
knock link cannot forge a welcome with an attacker-chosen room key, and a refused forged
welcome does not consume the ephemeral key. The ephemeral key is single use: a welcome replay
is refused and a repeated knock with the same key is ignored. A denied knock gets nothing.
Rotation drops pending knocks from the old epoch at the door and in the engine lobby. The
state host keeps at most 20 pending knock-only knocks; a new one beyond the cap gets
`flow-refusal { command: 'flow-knock', reason: 'lobby-full' }` sealed under the knock key.
Room-key and seat knocks do not count against the cap. Test vectors for the knock key
derivation and welcome encryption are in [`knock-vectors.json`](knock-vectors.json). The
per-group identity derivation and challenge signature vector is in
[`identity-vectors.json`](identity-vectors.json) (ADR 0069).

**The commit rule.** An event enters the host's log, is replicated to the deputy, and is
broadcast to the room only after `flow-replica-ack` names it. A command from another peer is
answered after that acknowledgement; a command the state host ran in its own browser is
broadcast at once (its UI cannot block a click on a round trip) but stays uncommitted until
the acknowledgement arrives. A host that dies therefore never leaves the room with a change
the deputy does not also hold.

**Command payloads.** `flow-command.payload` is validated against the published `Command`
schema in [`schemas/message-body.schema.json`](schemas/message-body.schema.json): one object
per command type, discriminated on `type`. A malformed payload is refused with
`flow-refusal { reason: 'invalid' }` instead of reaching the engine; a well-formed command is
still validated against the session state (capabilities, step, artifact and so on) and may be
refused for any of the reasons in `spec/agent-interface/README.md`. Structure plans carried in
`start`, `proposeString`, `changeNext` and `proposeProcessChange` are validated by the plan
schema in this package (`structurePlanSchema`, also published as
[`../schemas/structure-plan.schema.json`](../schemas/structure-plan.schema.json)).

**Agent vocabulary (0.2).** Agent peers arrive with five more commands and five more events;
they ride the same bodies, so a peer that ignores them still interoperates. The commands are
`cluster` and `tag` (`organize`), `proposeString`, `acceptProposal` and `rejectProposal`
(`design`); `postNote` and `vote` now require `contribute`, and every other command names the
scope in `spec/agent-interface/README.md` §1. The events are `artifactsClustered`,
`artifactTagged`, `stringProposed`, `proposalAccepted` and `proposalRejected`. A member's
`capabilities` are the nine scope names, and `agent: true` on a member (and on its knock)
badges it and subjects it to the exclusion rules.

**Surface vocabulary (0.3).** A structure step may declare `surface` (component name plus the
artifact ids it reads) and an artifact may declare `held`; both travel in the plan and the
engine treats them as data. Two commands ride the same bodies: `release` (`facilitate`) and
`flagEntry` (`contribute`; on a notes artifact, the `noteId` of one's own live card), with the events `released` and `entryTagged` and the state list
`entryTags`. Holding is a view contract, not encryption: the room key remains the trust
boundary (ADR 0028), and a 0.2 peer that knows neither command simply renders its generic
panels. `spec/CHANGELOG.md` has the field list.

**Spotlight vocabulary (0.3).** A step declaring `roles: { round, pick: 'chosen' }` takes the
`spotlight` command (`contribute`; setting the client needs `facilitate`): `round`, optional
`client` and `consultants`. The event is `spotlightSet` and the state list `spotlights`. A
`without: 'spotlight'` grouping leaves the round's client and consultants out of every group;
everyone else in a group is an `observer`.

**Template-family vocabulary.** A position artifact (`kind: 'position'`) is placed with
`setPosition` (`contribute`): `artifactId`, `axis` and a `value` from 0 to 1. The event is
`artifactPosted`, and the stored text is one JSON object of that person's axes. A `writer:
'facilitator'` artifact refuses other members with `missing-capability`. A peer that knows
none of this sees the artifacts as ordinary values.

**Canvas-family vocabulary.** A links artifact (`kind: 'links'`) is joined with `link` (`contribute`):
`artifactId`, `from`, `to` (live cards of its `between` artifact) and `relation`. Each link is stored as
its own card (`artifactPosted`, text one JSON object of `from`, `to`, `relation`). A drawing artifact
(`kind: 'drawing'`) takes `draw` (`artifactId` and a `mark` string) and `undoMark` (`artifactId`). A peer
that knows none of this sees the artifacts as ordinary values.

**25/10 vocabulary (0.3).** A `rating` artifact (`kind: 'rating'`, `scale: 5`) is held and holds one value per rater per step: the value is one JSON object, `{noteId, score}`. `rate` (`contribute`) takes `artifactId` (the rating artifact), `noteId` and `score` (1 to 5), and emits `rated`. A step's `routing` (`of`, the notes artifact to deal from, and `round`) gives each rater one card per round, never their own and never one they already scored. `release` takes an optional `stepId`. A peer that knows none of this sees the held values as ordinary held text.

**Note-status vocabulary (0.3).** A notes artifact may declare `statuses` and `marker`. `markNote`
(`contribute`) sets or clears a note's `status` (a declared id, or `null`), with the event
`noteMarked`, and the note carries `status`, `statusBy` and `reason`. A step artifact's
`carryStatus` carries only the notes marked with a listed status, and `dropStatus` carries every
note except those marked with a listed status. A `template-board` surface may
name its `activeZone`. A peer that knows none of this sees the notes as ordinary cards.

**Station vocabulary (0.3).** A grouping may be `stations`, with `from` (a notes artifact whose live cards name the presenters, one station each) and `round` (1 to 7). The audience is dealt across the stations once; round `r` moves every audience group one station on from round `r-1`, so each group visits every station in as many rounds as there are stations. A presenter is the first member of their station's group. A notes artifact may `attachTo` a station card. A value attached to a card stays visible to that card's author in every step, even after the audience has moved on; other groups keep the usual group hiding. A surface may use `component: 'station-map'`.

**Custom structures and stored zones (0.4, ADR 0040).** `LsString.structures` carries up to six inline definitions (`x-` ids only). Plans carry `facilitatorNote` and their resolved `boards`, and hosts validate plans in `start`, `proposeString` and `changeNext` with `structurePlanSchema`. `moveNote` takes `{ artifactId, noteId, x?, y?, zone? }` and cards carry `zone`; the engine refuses undeclared zones. `FlowView.surface` carries the step's resolved `board` and optional `pages`; string files are version 0.2. The board markup contract is [`../boards.md`](../boards.md).

**Note ink and reply stacks (0.4, ADR 0041).** A notes `Artifact` gains optional `ink` (an
integer 0–5 indexing the six-colour participant palette; absent means the author's roster ink)
and `replyTo` (the `noteId` of the card it answers on the same notes artifact). `postNote`
takes optional `ink` and `replyTo`; `replyTo` must name a live card of the same artifact in the
same step the sender can see (not deleted or another person's held card; refusal `unknown-note`)
and a reply to a reply stores the root's `noteId`, so stacks are one level deep. `colorNote
{ artifactId, noteId, ink: number | null }` (`contribute`, accepted from the card's author or a
facilitator) sets or clears a note card's ink and emits `noteColored { artifact }`; `editNote`,
`moveNote`, carry-over and rejoin keep `ink`, while carry-over drops `replyTo` when its parent
does not reach the same target artifact. The summary view carries `owner`, `ink`, `noteId`,
`replyTo` and `badge` per card. Colour never encodes state. The engine keeps the rules; a peer
that knows none of this sees the notes as ordinary cards.

**Structure transitions.** When a structure ends, `finishStructure` emits `summarized { summary }`
and the room sits on the summary screen; `nextStructure` starts the entry after it. After the
last entry the summary is the closing one (`last: true`) and nothing follows it. While a
non-closing summary is showing,
`changeNext { entry, structure?, following? }` (`facilitate`) replaces the entry the summary
leads into (`stringIndex + 1`): `entry` is the new `StringEntry`; `structure` is its plan,
needed only when `state.string.structures` does not carry that id (a carried plan wins), and
`following` replaces the carry-overs of the entry after the new one (omitted, the engine keeps
only those the new structure still declares). It refuses with `invalid` (no summary, the
closing summary, a carry-over naming undeclared artifacts, a plan id mismatch, or an unknown
tempo step) or `unknown-structure` (no plan). The event `nextChanged { stringIndex, string,
prompt }` replaces the string and refills the summary prompt with the new next structure's
title.

**Process changes by consent (0.4, ADR 0054).** Additive commands and events on the same
`flow-command`/`flow-event` bodies. State gains optional `processChanges: ProcessChange[]`
(`id`, `by`, `at`, `kind` (`extend` | `skip` | `repeat` | `next-structure` | `other`), `where`
(`step` | `summary`), its scope, structured fields, `status` (`open` | `applied` | `withdrawn` |
`expired`), public `answers`, and `appliedAt`/`agreedBy`/`withdrawnAt`/`expiredAt`).
`proposeProcessChange { kind, minutes?, text?, entry?, structure?, following? }` (`contribute`)
records a question; `answerProcessChange { changeId, option: 'agree' | 'not-yet' | 'object' |
null }` (`contribute`, eligible humans only, never agents) records a named public answer; and
`withdrawProcessChange { changeId }` (`contribute`, proposer only) ends it. A structured change
applies only when every eligible human agrees (an objection cast while eligible keeps blocking
after removal or loss of `contribute`), through `processApplied { changeId, at, agreedBy }`
plus the effect it produces (`timerChanged`, the whole step skipped or structure finished,
`stepStarted` with `from: 'repeat'`, or `nextChanged`); `other` records the agreement with no
effect. Roster/capability commands re-tally open changes in the same command and apply those
now agreed; a rekey carries identities in `processChanges`. When an effect cannot run yet, the
answer is kept and `processBlocked { changeId, reason, detail, at }` records the reason while
the change stays open. Open changes expire when the step or summary changes. Events
`processProposed`, `processAnswered`, `processBlocked`, `processWithdrawn` and
`processApplied` are additive; a peer that ignores them still runs the plan.

**Prompt answers (0.4, ADR 0056).** Additive command `answerPrompt { target, answer }`
(`contribute`) and event `promptAnswered { entry, stepId, round, nodeId?, target, peer,
answer, counts, at }`, with an optional state list `promptAnswers` of `{ entry, stepId, round,
nodeId?, target, counts, answers }` cards. `target` is `'step'` (the step's prompt card) or
`'note:<id>'` (one card's reactions; at most 160 characters), where `<id>` is a note card's
`noteId`, `<artifactId>@<owner>` for a value without a note id, or `<artifactId>@<owner>#<n>`
for entry `n` (0-based) of a list value; an id the session does not hold is refused
`unknown-note`. `answer` is `'agree' | 'unsure' | 'disagree' | 'heart'` or `null` to withdraw.
A `step` answer belongs to the running step instance — the string entry, step id, round and
the sender's open cohort node. A card's answers follow the card: a note's for the whole
session (its card's `entry`/`stepId`/`round` name where it was last answered), a value's
until the next structure entry starts. One answer per peer per target: a new answer replaces
the old one, `null` withdraws, and a repeated answer or an empty withdrawal emits nothing. The
command follows `vote`/`postNote` authorisation (`contribute`, `agents-excluded`, gate and
cohort refusals, `no-session`/`invalid` outside a running step). The room sees `counts` only;
`answers` in the full state names who gave which, while redacted snapshots, exports and events
keep the counts and at most the viewer's own answer (every other `promptAnswered` is redacted
to `peer: ''` and `answer: null` so the log still replays the counts). A rekey carries a
person's answers to the new peer id; a departure or kick drops them and lowers the counts.
`FlowView.promptAnswers` is `{ target, counts, mine }[]`: the current step's `step` card and
every answered board card.

**Roles (0.3).** A step may declare `roles` (`round`, `pick: 'rotate'`): the client of each group
is derived from the group's member order, never stored. A step artifact with `hiddenFrom:
'client'` is not shown to the group's client in that step, and a client's write to it is refused
with `missing-capability`. Like `held`, hiding is a view contract; the room key stays the trust
boundary.

**Democratic-primitive vocabulary (0.3, ADR 0035).** Additive declarations, commands, events
and state from the technique study. A 0.2 peer ignores unknown commands, events and plan fields.
In 0.4, a string stored with an old `template` or `layout` field takes the current library plan
on read.

- **SVG boards (0.4, ADR 0040).** `surface.layout` and the six layout kinds are removed. A
  structure declares `boards: [{ id, title, svg, axes?, slots? }]` once (one board may serve
  several steps) and a step names one with `surface.board <id>`. A board's `svg` is at most
  48 KiB and all boards of a string total at most 192 KiB. `axes` are `{ id, label, low, high }`
  and `slots` are fixed text or `{ id, from: { artifact, rank } }` from an earlier `votes`
  artifact. Notes artifacts declare `zones: [{ id, label, prompt? }]`; `highlight` and
  `activeZone` name them. `template-board`, `axis-board`, `placement-board` and `topic-queue`
  require a board; `template-board` may declare `pages: true` for one page per zone.
- **Card placement.** Artifact kind `placement` (`of`, a notes artifact of the same step; `axes`,
  1–2) stores one owner's placements as text JSON `{ [noteId]: { [axis]: 0–1 } }` (three
  decimals). `scope: 'participant'` means each person places every card independently;
  `scope: 'group'` means the group places together. `placeCard` (`contribute`) takes
  `{ artifactId, noteId, values: { [axis]: number } | null }`: the given axes merge with that
  card's others, and `null` lifts the card from the sender's map. The event is `placed { artifact }`.
  The view shows each axis's spread (min/max, owners at each end), never only the mean.
- **Held ballots and reveal timing.** `held` on a step artifact is optional: absent, ballot kinds
  (`votes`, `choice`, participant-scoped `placement`) are held, and every other kind is not.
  `reveal: 'release' | 'step-end' | 'never'` says when held values open: `release` waits for a
  facilitator’s `release`; `step-end` opens them when the step is left (`advanceStep` and
  `finishStructure` emit one `released` per held artifact of the step being left), and a
  running step-end ballot refuses `release` (`invalid`); `never` is author-only and refuses
  `release` (`invalid`). A release that reveals a value records `{ stepId, artifactId }` in the
  state list `releases`, so later writes to that artifact in the step post unheld until the step
  is left: entering it again (`stepStarted` with `from` other than `round` or `repeat`) drops the
  step's `releases`, and its held artifacts are sealed again. Absent,
  `reveal` resolves to `step-end` for ballot kinds and `release` otherwise. The resolved values
  are written into the plan (`held: true`, `reveal: 'step-end' | 'never'`), so the engine
  applies no default of its own. Votes carry `held` like every other kind; a non-ballot sign-up
  declares `held: false`.
- **Same-artifact chaining.** A `notes` artifact may name itself in `attachTo`: each card then
  hangs on another card of the same artifact, or on none (a root), forming a chain or tree.
  `depth` (2–12, only with a self-attach) caps the chain length; a card cannot hang on itself or
  on one of its own descendants, and `postNote`/`editNote` refuse a deeper chain or a bad target
  (`invalid`/`unknown-note`).
- **String-level side boards.** `LsString.boards` carries up to three declarations
  `{ id, label, prompt? }` and the plan carries `LsStringPlan.boards`. A board note is an ordinary
  note `Artifact` with `stepId: '@board'`, `artifactId: <board id>`, a `noteId`, and optional
  `status: 'addressed'`. Board notes are visible to everyone including agents, never carried or
  swept by a step, appear in exports and are reviewed in Next Step. Four `contribute` commands
  work any time the room carries a string (before, during and after the run): `postBoardNote
{ boardId, text }`, `editBoardNote { boardId, noteId, text }` (author only), `deleteBoardNote
{ boardId, noteId }` (author only), and `markBoardNote { boardId, noteId, status: 'addressed' |
null }` (anyone: the group closes its own loops). Events reuse `artifactPosted`, `noteEdited`,
  `noteDeleted` and `noteMarked`. Shipped boards: `parking-lot`, `agreements`, `decisions`.
- **Categorical and consent choices.** Artifact kind `choice` (`of`, a notes artifact of the same
  step; `options` 2–8 `{ id, label }`; optional `consent: true`; ADR 0049) stores one person's
  choices as text JSON `{ choices: { [noteId]: { option, version, at } }, history: [{ noteId,
option, version, at }] }`; a legacy `{ [noteId]: optionId }` reads as version 1 with no
  history. `choose` (`contribute`, participant scope only) takes `{ artifactId, noteId, option:
string | null }`, emitting `chose { artifact }`; on a consent choice the current proposal
  version is stamped on the choice. When an amendment changes a versioned proposal's text,
  `Artifact.version` increments, verdicts on older versions stop counting, and their tally
  stays in `history` and in readable/export output (D5). `consent: true` fixes the options to
  `agree`, `not-yet` and `object`; a card is `agreed` only when every eligible person chose
  `agree` on the current version, `clarify` when a `not-yet` asks to be heard, `objected` for
  an objection, `awaiting` until every prior objector clears and the proposer confirms an
  amended version, `deferred` for an agreed defer strategy, `waiting` while someone has not
  answered (shown as "no answer yet", never as `not-yet` or consent), and `unanswered` with no
  answers. Prior objectors are owners whose latest cast on any version is `object` (a
  pre-reveal change to agree is not an objection; an amendment with no objection needs no
  confirmation); a cast made while its owner was eligible stays an objection if they later
  lose `contribute` or leave. A cast on a revisited consent step extends the newest record in
  `state.outputs`, keeping earlier verdicts and history.
- **Versioned proposals, two-sided resolution and the re-consent loop.** A `notes` artifact may
  declare `versioned`, `review`, `driver`, `rules` and `retires` (requires `versioned`);
  `postNote` accepts `review`, `driver`, `rule` and `retires`; `editNote` accepts
  `review`/`driver`/`rule`/`retires` and bumps `version` when a `versioned` card's text, rule
  or retires list changes. `confirmProposal { artifactId, noteId, version? }` (`contribute`, relayable,
  author only; `proposalConfirmed { artifact }`) is the proposer's side of the two-sided check.
  A step may declare `loop: { while: 'consent-unresolved', proposals, questions?, resolve?,
onlyUnresolved?, max? }` (`max` default 3): the engine routes a `not-yet` back to `questions`,
  any objection or unconfirmed amendment to `resolve`, and carries only unresolved proposals when
  `onlyUnresolved` is true; state `stepVisits` counts passes, and at `max` the loop stops,
  unresolved proposals stay unrecorded, and the round moves on to `decide`. A loop does not
  return to a step when the proposals' versions, statuses and answers are what they were when a
  loop last returned there (`stepVisits[].loopSeen`, a hash carried on `stepStarted`), so a
  pass that changed nothing goes on. A step may declare `skipWhenSettled: <artifact id>`: the
  engine goes past it when that earlier artifact has nothing left to settle (consent proposals
  none still open, or a red / amber / green survey with no red or amber answer), and the skip
  is recorded with `settled` set; the advance preview never names it. A step may declare
  `reworkLoop: { survey, back, max? }` (`max` 2–5, default 2): leaving it while its own unheld
  red / amber / green survey holds a red or amber answer returns to the earlier step `back`,
  at most `max` passes of the step, and `FlowView.nextLoop { stepId, title }` names that return
  before the press. `FlowView` exposes
  `consentLoop { max, passes }`. `recordDecisions { proposals, boardId? }` (`facilitate`,
  idempotent; only on a step declaring `recordDecisions: proposals` and while no consent choice
  over those proposals is held or gate-open) records agreed proposals as decisions with their
  review date (on the `decisions` side board when present, and in the step's `decisions` notes
  artifact); a proposal card's own versioned `retires: [{ boardId?, noteId }]` list is applied
  through `recordAgreedDecision` (no `retires` command argument), and `finishStructure` records
  agreed decisions for a structure declaring recording. A recorded decision card cannot be
  edited or deleted (`invalid`). A consent `choice` step with `async` or `cohort` tempo must use
  gate `silence: 'not-yet'`; another silence is a validation error at schema, plan,
  expanded-string and tempo-override levels. When a consent gate closes at its deadline under a
  room-agreed decision carrying `rule: 'lazy-consent'` (seeded from the ledger or recorded by the
  engine), a `lazyConsented { record: { entry, stepId, artifactId, nodeId?, peers, versions, at }
}` event is appended to state `lazyConsents`; those peers count as consent for the captured
  proposal versions only, and readable/export output says so (grouped once per step without
  held values; superseded lines always mark the old tally kept in the trail). Without that rule
  the consent gate stays open past its deadline and silence remains unanswered. Guest read-backs
  filter choices to the proposal's current version; `proposalConfirmed` is redacted like other
  artifact events.
- **Sentence composer and per-slot votes.** `notes` gains `prefix` (1–60), `slots` (2–6
  `{ id, label, prefix? }`) and `sentence` (1–300, `{slotId}` placeholders, every slot used once).
  `postNote` takes `slot` (required when the artifact declares slots); the value carries `slot`.
  A `votes` artifact may declare `perSlot: true`, applying `allocation` to each slot separately.
  `votes.allocation` may reach 100 and gains `step` (1–100, default 1; `allocation` and
  `maxPerEntry` are multiples of it): each dot is worth `step` points, so `{ allocation: 100,
step: 10 }` is ten $10 chips. On a budget (`step > 1`) a repeated `vote` on the same card adds
  another chip (up to `maxPerEntry` and the allocation) instead of taking the dot back;
  `vote { …, remove: true }` takes one chip back (`invalid` when none is placed there).
- **Routing actions and deals.** `routing` gains `action: 'rate' | 'build'` (default `rate`) and
  `deal: 'rotate' | 'shuffle'` (default `rotate`). `build` needs a notes artifact of the same step
  whose `attachTo` is `routing.of`; a note written there must hang on the card routed to the
  writer this round (`invalid` otherwise). `rotate` is the seat shift (round r hands the card r
  seats on); `shuffle` is a deterministic derangement per round seeded by the card ids and the
  round, so nobody gets their own card.
- **Commitment v2.** `commitment` gains `due?: boolean` and `joinable?: boolean`. `postNote` on a
  commitment takes an optional `due: 'YYYY-MM-DD'` (refused when the artifact does not ask for
  one); the value carries `due`. `joinCommitment { artifactId, owner, join: boolean, stepId? }`
  (`contribute`; not on one's own commitment) records the sender as a helper; event
  `commitmentJoined { stepId, artifactId, owner, helper, joined }`; state list `joins:
{ stepId, artifactId, owner, helpers }[]`.
- **Open seats.** `roles` gains `pick: 'open'` with `seats` (1–8), a single sitting (`round: 1`)
  and the whole room in one group. Nobody is chosen: `takeSeat {}` (`contribute`) takes a free
  seat, `leaveSeat {}` gives it up, and a facilitator may name `peer` in `leaveSeat` to free
  someone who is away (refused on a step with a `writer: 'role'` artifact). A full circle
  refuses `takeSeat` until somebody leaves; agents never take a seat (`invalid`). An open seat
  may declare `sameAs: '<stepId>'` (an earlier open-seat step of the structure): only a person
  who held that step's seat when it ended may sit (`invalid` otherwise). State list `openSeats:
{ stringIndex, stepId, seated: peer[], closed?: peer[] }[]`; events `seatTaken`, `seatLeft`
  `{ stringIndex, stepId, peer }` and `seatsClosed { stringIndex, stepId, seated }`. A
  departure from the roster frees the live seat and keeps `closed`.
- **Value-chain links.** `links` relations gain `depends-on`: `knows`, `influences`, `advises`,
  `depends-on`.
- **Builder metadata and recipes.** A structure definition declares `serves` (1–3 rungs of the
  stuck ladder: `connect`, `purpose`, `understand`, `problem`, `ideas`, `test`, `choose`,
  `commit`, `divided`) and `produces` (artifact ids, most important first). What a structure
  consumes is derived from the participant-writable, carried artifacts of its first step. The
  builder’s situation recipes live in `templates.ts`: `kickoff`, `retrospective`,
  `get-unstuck`, `risk-check`, `choose-ideas`, `team-agreements`, `hear-the-spread`,
  `peer-help`, `strategy-check`, `showcase`.
- **New structures.** `lean-coffee`, `impact-effort-map`, `consent-round`, `nine-whys`,
  `fishbowl`, `brainwriting-round`, `statement-builder` and `value-chain-map`; `next-step`
  reviews the side boards. Existing definitions change only in their boards and in ballots being
  held until the step ends.

**Rate limits.** The relay keeps a per-socket token bucket: a burst of 300 frames, refilled at
60 per second. The state host keeps one token bucket per peer (30 commands at once, refilling
at 5 per second) and answers `flow-refusal` with reason `rate-limited` when it is empty; a
refusal is not an event. The state host's own peer (the browser running the session) bypasses
the bucket, so a facilitator clicking rapidly is never refused.

**Migration.** Every replica watches `flow-election` heartbeats against the host's clock. On
silence past the window, plus the relay's own `presence` no longer listing the host (or the
grace period), the deputy promotes itself: it announces `flow-host-elected` and re-broadcasts
its snapshot. Peers follow, request a snapshot, and reconcile by `seq`; the star re-forms
around the new host without anybody re-joining. A snapshot from the current state host is
adopted at the replica's own `seq` too (`seq >=`); only a strictly older one is ignored, and
the current host's snapshot is authoritative when the two sides hold the same number but
different state. The Room Durable Object is untouched by all of this: it still sees opaque
peer ids and ciphertext, and its `presence` is the only signal it contributes.

A **rejoining peer** (a reload, a network change) sends `flow-identity` with the socket id it
had, then `flow-snapshot-request`. The state host records `identityChanged`, which moves the
member entry, their own notes and their group slot to the new socket, so a refresh keeps the
person's place; a claim sent before the tab has heard a heartbeat goes to the whole room,
because the host is the only peer that acts on it.

## 4. Signaling

`type: 'signal'` envelopes carry WebRTC negotiation between a participant and the host:

```json
{ "description": { "type": "offer" | "answer", "sdp": "…" }, "datachannel": { "label": "data", "ordered": true } }
{ "candidate": { "candidate": "…", "sdpMid": "0", "sdpMLineIndex": 0 } }
```

Signaling rides the encrypted relay like everything else, so a relay or TURN server that
handles the SDP never learns anything from it beyond its size.

## 5. Encryption

- The room creator generates 32 random bytes and puts them in the invite link's fragment
  (`/r/<roomId>#k=<key>`, base64url, 43 characters). Browsers never send a fragment, so the
  key never reaches a server.
- Each key epoch is derived with **HKDF-SHA-256** from the room key: input key material the
  32 raw bytes of the room key, **empty salt**, `info` the UTF-8 of
  `libcon/v0/aead|room:<length of roomId>:<roomId>|epoch:<n>` (`<n>` ≥ 1, decimal), 32 bytes
  of output.
- Every body is sealed with **AES-GCM-256** and a fresh random 12-byte nonce, 128-bit tag. The
  sealed payload is `{ "iv": <nonce, base64url>, "epoch": <n>, "ct": <ciphertext+tag,
base64url> }`.
- The envelope's routing metadata is passed as **additional authenticated data**: the UTF-8 of
  `libcon-envelope|` followed by the canonical JSON array
  `[v, roomId, from, to ?? null, seq, type]` — key order fixed as written, `to` as `null` on a
  broadcast. A relay that flips a sender, recipient or sequence number makes decryption fail.
- The same envelope is used on WebRTC data channels, so the threat model does not change
  when a path falls back to the relay or when TURN is involved.
- A **knock-only link** (`/r/<roomId>#n=<knock key>`) uses `knockKey = HKDF-SHA-256(room
key, empty salt, info "libcon knock v1:" + knockEpoch, 32 bytes)`; its frames are sealed
  with the same envelope scheme using the knock key in place of the room key. The welcome's
  inner ciphertext uses ECDH P-256 then HKDF-SHA-256 with info `libcon welcome v1` and
  AES-GCM-256 with 12-byte random nonce and the AAD described in §3.1. Vectors:
  [`knock-vectors.json`](knock-vectors.json).

## 6. What the relay can observe

The room ID (chosen by the creator), opaque peer IDs, frame sizes, timing and how many
sockets a room has. Not names, not message contents, not whether a frame is a chat line or
signaling.

## 7. Versioning

Semantic versioning with the rules in `spec/README.md`: minor versions add optional fields and
message types (unknown ones are ignored or answered with an error), major versions break.
The version is in every envelope's `v`, and the room checks the major version on every frame.

## 8. Schemas

| File                                                                   | Covers                                        |
| ---------------------------------------------------------------------- | --------------------------------------------- |
| [`schemas/envelope.schema.json`](schemas/envelope.schema.json)         | The sealed envelope and its routing metadata. |
| [`schemas/client-frame.schema.json`](schemas/client-frame.schema.json) | What a client may send to the relay.          |
| [`schemas/server-frame.schema.json`](schemas/server-frame.schema.json) | What the relay sends to a client.             |
| [`schemas/message-body.schema.json`](schemas/message-body.schema.json) | Every body type above.                        |
| [`schemas/signal-body.schema.json`](schemas/signal-body.schema.json)   | WebRTC signaling.                             |
