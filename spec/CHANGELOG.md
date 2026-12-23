# Spec changelog

Versions are semantic (see [`README.md`](README.md)): minor versions add optional fields and
message types, major versions break. The current version is in [`VERSION`](VERSION).

## 2026-12-22 — anonymous survey redaction

No protocol or schema change; behavior and copy clarification (amends ADR 0042).

- **Per-peer redaction.** While the room's string contains an anonymous score artifact, the
  state host fans `flow-event` batches out per peer (as guest mode already does). Non-host,
  non-deputy members receive events through `redactEventForViewer` and snapshots/resyncs
  through `redactStateForViewer`: other people's raw `scored` records never reach them; they
  keep their own answers plus one synthetic aggregate record (`owner: 'anonymous'`, with the
  three-answer floor and a `respondents` count). Agents keep `redactForAgent`; the host and
  the standby (deputy) hold raw state, and a new deputy receives a full snapshot before
  taking over.
- **Copy.** "Anonymous — names are never shown, only totals. Only the host's device and its
  standby hold the raw answers." replaces the old "not a secret ballot" wording in the Team
  Pulse playbook, the score panel, the structure card and the schema note.

## 2026-12-22 — cadence

Additive, no version bump (ADR 0048).

- **String cadence.** `LsString.cadence?: { every: 'day' | 'week' | 'fortnight' | 'month',
  start: 'hand' | 'auto' (default 'hand'), asker?: 'rotate' }`. Runs carry `run` (1-based,
  absent = 1), `runs: [{ run, startedAt, endedAt? }]` and `asker?` in state; `sessionStarted`
  gains optional `run` and `asker`. `nextRunAt` is the finished run's `startedAt` plus the
  interval, with calendar months clamped to the target month's last day.
- **Commands and events.** `startNextRun {}` (`facilitate`; refused `no-cadence`,
  `run-not-finished`) starts the same string again in the same room, seeded with `ledgerOf`:
  kept entries and open commitments carry with owners intact, per-run working state resets
  (earlier outputs leave live state), `nudgedSteps` clears and `lastDigestAt` stays.
  `setAsker { peer }` (`facilitate`; event `askerSet { peer }`) names this run's human asker;
  with `asker: 'rotate'`, each run names the next human in join order, skipping agents and
  guests. With `start: 'auto'` a present state host starts the due run on its tick.
- **Views, web and tools.** `cadence: { every, start, run, nextRunAt, asker }` appears in
  `FlowView`, `libcon://contract` and `libcon://session`; activity reads "Run 3 started. Ada
  asks this time." The builder has Repeat, Start the next run and Rotate who asks; the room
  shows "Run 3 · every week", "<name> asks this time", and on the closing screen the next due
  date with "Start run N now". Local history is keyed per room and run; session exports carry
  `run`. The bridge adds `start_next_run` and `set_asker`.

## 2026-12-22 — room ledgers

Additive, no version bump (ADR 0046).

- **Ledger boards.** `SideBoard.keep?: boolean` marks a side board as a ledger board; the
  shipped boards stay ordinary by default. On a keep board, command
  `keepBoardNote { boardId, noteId, keep }` (`contribute`) lets the entry's **author** mark it
  kept (event `noteKept { artifact }`, `Artifact.kept`); anyone else, including a facilitator,
  is refused `not-owner`.
- **Commitments.** Command `markCommitment { stepId, artifactId, status: 'done' | 'dropped' |
  null }` (`contribute`, event `commitmentMarked { artifact }`) sets `Artifact.status` for the
  owner's own commitment; helpers may not mark. Open commitments (live, not done/dropped) and
  kept entries on keep boards are what a ledger holds.
- **Ledger file.** `spec/schemas/ledger.schema.json` is generated from
  `packages/structures/src/ledger.ts`: `{ format: 'libcon.ledger', version: '0.1', roomId,
  title?, exportedAt, boards: [{ id, label, prompt?, entries: [{ text, by: { name, peer? }, at,
  status? }] }], commitments: [{ text, by: { name, peer? }, due?, helpers: string[], at }] }`,
  with caps of 3 boards, 200 entries per board, 200 commitments and 2000-character text.
- **Seeding.** `start` accepts an optional `ledger`; seeded entries become `@board` cards with
  `ledger` provenance and `kept: true`, owned by their same-room peer when on the roster and by
  the `earlier` pseudo-owner otherwise. Imported text is read-only; its same-room author or a
  facilitator may delete it. Ledger boards absent from the string are added; exceeding three
  boards is refused `ledger-full`. Carried commitments live under `@ledger-commitment-<n>` as
  `@board` cards and are open to owner or facilitator done/dropped marks.
- **Bridge and tools.** `libcon://ledger` serves the current ledger over the agent's redacted
  view; `keep_board_note` and `mark_commitment` map the new commands; `start_session` accepts
  `ledger`; the CLI's `--ledger <path>` seeds a fresh session and rewrites the plain JSON file
  (mode 0600, atomic) from the redacted view while hosting. A host injects an unapplied seed
  into any `start` received while the session is fresh and does not overwrite the file before
  then.
- **Caps and privacy.** Board notes are refused past 2000 characters (`invalid`); keeping a
  201st entry on a board is refused `ledger-board-full`; `seedLedger` refuses over 200
  commitments or board entries (`ledger-full`); `ledgerOf` excludes held or author-only values
  and clamps to the schema caps. `exportedAt` is capped at `8.64e15` ms.

## 2026-12-22 — guest respondents

Additive, no version bump (ADR 0047).

- **Guest invite and consent commands.** `inviteGuest { name, seat, stepId, artifactId,
  readBack? }` (`host:admit`) invites a one-artifact guest respondent and emits `guestInvited`;
  `giveConsent {}` (relayable with `relayFor`) records consent as `guestConsented { peer, at,
  relayedBy? }`. Guests hold no capabilities and are restricted to writing on their one
  participant-scoped `score`, `choice` or `notes` artifact; other commands are refused
  `guest-scope`, writes before consent `guest-consent`.
- **External values and projections.** Guest-written `Artifact` values carry `external: true`
  and render as `<name> (guest)`. A `flow-guest` body carries the guest projection (ask, own
  values, consent, open, optional public read-back, no author names); guests never receive
  room events or state. `libcon://progress` lists `guests` separately from `members`.
- **Protocol and tools.** The protocol adds the `guest` peer/knock kind and the `flow-guest`
  body; the bridge adds `invite_guest` and `give_consent`.

## 0.4.0-draft — custom structures and SVG boards

Breaking (ADR 0040). `surface.layout` and its six layout kinds are removed. A structure
declares its boards once as `boards: [{ id, title, svg, axes?, slots? }]` and a step names one
with `surface.board`; `svg` is at most 48 KiB and a string's boards total at most 192 KiB.
Surface `highlight` and `activeZone` name zones declared on the step's notes artifacts. A
surface may declare `pages: true` (`template-board`) to lay cards out as one journal page per
zone. `axis-board`, `placement-board`, `topic-queue` and `template-board` require a board;
`network-map` and `chain-ladder` may use one or none.

- **Custom structures.** `LsString.structures` carries up to six inline definitions (`x-` ids
  only; library ids never start with `x-`). The schema and host plan schema
  (`structurePlanSchema`) validate definitions and plans in `start`, `proposeString` and
  `changeNext`. Plans carry `facilitatorNote` and the step's resolved board.
- **Zones and boards.** Notes artifacts declare `zones: [{ id, label, prompt? }]`; `moveNote`
  takes `{ artifactId, noteId, x?, y?, zone? }`, the engine refuses undeclared zones, and cards
  store their `zone`. A plan's `boards` travel in the plan, and exports read the stored zone.
  The board markup contract is in [`boards.md`](boards.md).
- **Agent and board tools.** The bridge exposes `libcon://board`, `generate_board` (authoring
  helper) and `place_in_zone` (`contribute`). A step's board also travels in `FlowView.surface`.
- **String files.** `STRING_FILE_VERSION` is `0.2`. Reading a `0.1` file (or any plan whose
  surface still names a removed `layout` or `template`) takes the current library plan for each
  library structure id. Snapshots of the largest allowed string still fit the 512 KiB envelope.

## 2026-12-22 — board layouts, eight choice options and zone capacity

Additive, no version bump (ADR 0044).

- **Board generators.** `generate_board` adds `rings`, `balance`, `story-arc` and `lanes`
  shapes (authoring helpers only; boards remain stored SVG).
- **Choice options.** `choice.options` accepts 2–8 unique options instead of 2–5.
- **Zone capacity.** Notes zones gain optional `capacity` (1–50). `moveNote` refuses a card
  moving into a full zone with reason `zone-full`; existing cards are never evicted.

## 2026-12-20 — note ink and reply stacks

Additive, no version bump (ADR 0041).

- **Note ink.** A notes `Artifact` gains `ink?: number` (an integer 0–5 indexing the six-colour
  participant palette; absent means the author's roster ink). `postNote` takes an optional
  `ink`; `editNote`, `moveNote`, carry-over and rejoin keep it. Command `colorNote { artifactId,
  noteId, ink: number | null }` (`contribute`, same authority as `editNote`) sets one of the
  sender's own cards or clears it back to the default with `null`; event `noteColored
  { artifact }` carries the whole card, so undo is another `colorNote` with the previous ink.
  Ink is refused on non-notes artifacts and outside 0–5 (`invalid`). Colour is a preference,
  never state: no rule infers meaning from it.
- **Replies.** A notes `Artifact` gains `replyTo?: string`, the noteId of the card it answers
  on the same notes artifact. `postNote` takes an optional `replyTo`, which must name a live
  card of the same artifact in the same step that the sender can see (not deleted and not
  another person's held card; refused `unknown-note` otherwise). Stacks are one level deep: a
  reply to a reply stores the root's noteId. Carry-over keeps `replyTo` only when the parent is
  carried into the same target artifact; deleting a parent leaves replies untouched as roots,
  and undoing the delete restores the stack.
- **Agent peer and summary.** `FlowSession` gains `NoteCardView.ink`/`replyTo`,
  `ArtifactView.ink`/`replyTo`, `saveNote` options `ink`/`replyTo`, `colorNote(artifactId,
  noteId, ink)`, `setPreferredInk(ink | null)` and `preferredInk` (stamped on new notes unless
  an explicit `ink` is given; never on lists, votes or commitments). `SummaryArtifactView`
  gains `owner`, `ink`, `noteId`, `replyTo` and `badge`, and builds one view per note card,
  list entry, vote candidate and consent verdict (assembled statements stay one view). The
  Markdown text helper indents a reply under its parent when both cards are listed.
- **MCP tools.** `post_note` and `summarize_step` accept optional `ink` (0–5) and `replyTo`
  (a live card on the same notes artifact).

## 2026-12-20 — change the next structure on the summary

Additive, no version bump.

- **Command `changeNext { entry, structure?, following? }`** (`facilitate`): while a non-closing
  summary is showing, replaces the entry the summary leads into (`stringIndex + 1`). `entry` is
  a `StringEntry`; `structure` is its plan, needed only when `state.string.structures` does not
  carry that id (a carried plan wins). `following` replaces the carry-overs of the entry after
  the new one; omitted, the engine keeps only those the new structure still declares. Refusals:
  `invalid` (no summary, the closing summary, a carry-over naming undeclared artifacts, a plan
  id mismatch, an unknown tempo step) and `unknown-structure` (no plan).
- **Event `nextChanged { stringIndex, string, prompt }`**: replaces state `string` and refills
  `state.summary.prompt` with the new next structure's title. The activity log reads "<actor>
  changed the next structure to <title>".
- **Agent peer and interface**: `changeNextCommand(state, structureId)`,
  `FlowSession.changeNext(structureId)` and `ResilientFlow.changeNext(structureId)` build and
  send the command from the library (default carry-over from the finished structure, repaired
  following carry-overs; no-op when not applicable). `SummaryView` gains `structureId` (the
  finished structure) and `next: { structureId, title } | null` (null on the closing summary).
  MCP tool `change_next { structureId }` (`facilitate`) runs that structure next, refusing
  mid-step, on the closing summary, or for an id not in the library.

## 2026-12-19 — cohort clocks

Additive, no version bump (ADR 0039).

- **Step `tempo`** gains `{ kind: 'cohort', gate }`: consecutive cohort steps in one structure
  form a **span** fixed as a DAG of (step, group) nodes when it opens. Each node opens when its
  inputs close, carries only their values, and closes by its own gate (deadline, quorum, all
  done, hand; `silence` as ADR 0036). Closing a node releases only its own held values
  (`released.owners?`); when the last level closes the room moves to the next step. A string
  entry's tempo override may set `cohort` only on eligible steps (`solo`, `pairs`, `groupsOf`,
  `merge`; one round; no roles, routing or stations), checked by the planner and schemas.
- **State, commands and events**: state `cohorts` (`CohortSpan | null`); events `nodeOpened`
  and `nodeClosed { nodeId, reason, abstained }`; `closeGate { nodeId? }` closes one open node
  (inside a span without `nodeId` is `invalid`); `advanceStep` closes every open node in DAG
  order and ends the span; `markDone` marks the sender's open node; writes are checked against
  the writer's node (`gate-closed`, or new refusal `not-yet-open`); late joiners sit out the
  span and join after it; agents see the overview. The host heartbeat tick closes due nodes.
- **Views**: `FlowView` follows the viewer's node (its `stepId`, `stepIndex`, `myGroup`,
  `groups`, step artifacts and `gate`); `gate` is the node's gate, `tempo` reads `'async'` on a
  span, and `FlowView.cohort` appends `CohortView | null`:
  `{ myNode, waitingFor: names[], nodes: [{ id, stepId, stepTitle, members: names, state:
  'waiting' | 'open' | 'closed', contributed, done }] }` — counts only, never content. A closed
  node's step stays readable; its next waiting node's other unclosed inputs are named in
  `waitingFor`. Agents and peers outside every node see the overview (`myNode: null`, no step
  content).
- **Agent interface**: `libcon://step` adds `cohort`; `libcon://contract` and
  `libcon://progress` follow the viewer's node (an agent gets the overview with counts, no
  content); MCP `closeGate` accepts `{ nodeId?, stepId? }`.

## 2026-12-19 — steward progress and reach ledger

Additive, no version bump.

- **Completion projection**: `progressOf(state, view, present)` in `@libcon/agent-peer` and MCP
  resource `libcon://progress` (HTTP `GET /resources/progress`):
  `{ stepId, stepTitle, visibility, tempo, gate, members: [{ peer, name, invited, present,
  contributed, done, nudged, lastDigestAt }] }`. Humans only, counts only (no text, ids,
  options or tallies); contributions are counted from the full state even on
  `agents-excluded` steps and for held values, so an agent can know *that* someone contributed,
  never *what*.
- **Reach ledger**: command `recordReach { peer, kind: 'nudge' | 'digest' }` (`facilitate`),
  event `reachRecorded { peer, kind, stepId, at }`; per-member state `nudgedSteps`
  (`{ entry, stepId }[]`, fresh when the same step id runs in a later entry) and
  `lastDigestAt`. Refusal reasons `already-nudged` (second nudge in the same step run) and
  `digest-too-soon` (less than 24 hours on the host clock); a nudge on a sync step (`invalid`)
  or a closed gate (`gate-closed`), or to a non-human target (`invalid`), is refused. Activity
  log entries: "Steward reminded Ada (step X)" and "Steward sent Ada a digest", no content.
- **MCP**: tool `record_reach { peer, kind }` (call before sending through a channel; do not
  send if refused).

## 2026-12-19 — durable peer

Additive, no version bump.

- **Agent interface**: resource `libcon://usage` (HTTP `/resources/usage`): the bridge's own relay
  traffic since start: `{ since, framesIn, framesOut, bytesIn, bytesOut, reconnects, saves,
  estimatedRequests }`, where `estimatedRequests` = connects + ⌈frames sent / 20⌉ (Durable
  Object billing; frames the relay sends are free).
- **Engine**: `identityChanged` for the state host's own member also moves `stateHost` to the
  new peer id, so a host that reconnects under a new socket stays the state host.
- **Bridge state file** (`--state`): `libcon.bridge-state` version 1; only room id, mode,
  saved-at and seq are in plaintext, the snapshot and log are sealed under the room key
  (epoch 1, AAD `libcon.bridge-state|<roomId>`). The key lives in a separate file.

## 2026-12-19 — personal links, proxy authorship, headless bridge

Additive, no version bump (ADR 0037). Headless mode is experimental.

- **Capability `relay`** (the tenth; capability lists now hold up to 10). In no default list.
- **Command `inviteMember { name, seat }`** (`host:admit`) and event `memberInvited { peer,
  name, seat }`: the member's peer id is `'m-' + seat.slice(0, 16)`, the roster entry carries
  `invited: true` until the seat is claimed. A flow knock whose `seat` matches an invited
  member is admitted without the lobby; `flow-identity` with `previous` set to the invited id
  and the member secret claims it.
- **`relayFor`** on `postNote`, `vote`, `choose`, `placeCard`, `markDone` and
  `joinCommitment`: written for that member, validated as theirs, owned by them; values and
  events carry `relayedBy`. Refused with `forOwner`, for an agent or banned target, and for an
  agent sender on `agents-excluded` steps.
- **Personal invite link**: `/r/<roomId>#k=<room key>&m=<member secret>`.
- **Agent interface**: resource `libcon://contract` (the step contract); tools `invite_member`,
  `member_for_code`, `vote`, `choose` and `place_card` (relay only: `onBehalfOf` required),
  and `onBehalfOf` on `post_note` and `markDone`.

## 2026-12-19 — per-step tempo and the reveal gate

Additive, no version bump (ADR 0036).

- **Step `tempo`** (optional): `{ kind: 'sync' }` (default) or `{ kind: 'async', gate,
  personalTimerMs? }`. A **gate** closes on `deadline` (ISO instant) or `afterMs` (from the
  step's start), `quorum` (contributors: a number, `'all'` or `{ allBut }`), `whenAllDone`, or
  a facilitator's `hand`; `silence: 'abstain' | 'not-yet'` decides whether a deadline closes a
  gate whose quorum is unmet. A string entry may override any step's tempo through
  `tempo: Record<stepId, Tempo>`.
- **Artifact `reveal: 'gate'`**: held until the step's gate closes; in a sync step it behaves as
  `'step-end'`.
- **Commands** `markDone { done, stepId? }` (any participant) and `closeGate { stepId? }`
  (`facilitate`); `advanceStep` on an open gate closes it first. **Events** `gateOpened`,
  `doneMarked`, `gateClosed { stepId, reason, abstained }`. State `gate`; rejection reason
  `gate-closed` for writes after the gate closed.
- **Agent view**: `libcon://step` adds `tempo`, `gate` and `personalTimerMs`; tools `markDone`
  and `closeGate`.

## 2026-12-19 — adaptive heartbeat

Additive, no version bump.

- **`flow-election.intervalMs`** (optional): how often the state host beats now. A host alone
  in the room sends no beats (it beats once when somebody arrives); with only agents present it
  beats every 30 s; with a person present it keeps the 250 ms live beat. A replica waits the
  announced interval beyond the default before counting the host as silent. Absent means the
  live beat.

## 2026-12-18 — declared carry-over inputs and step question

Additive, no version bump.

- **Private writing and release records (D6).** Artifact `reveal` gains `'never'` (with `held:
  true`): the values stay their author's alone — `release` refuses them, step end does not
  reveal them, a carry keeps them held, and they are omitted from `heldArtifacts`. A running
  `reveal: 'step-end'` ballot also refuses `release`; it opens only when its step is left.
  A release that reveals a value records `{ stepId, artifactId }` in state `releases` so later
  writes to that artifact in the same step post unheld (no silent re-sealing). The flow view
  adds `heldCounts: Record<artifactId, number>` (content-free) and omits `never` and `step-end`
  artifacts from `heldArtifacts`. One privacy predicate hides held, author-only and
  `carryStatus`-left-behind values from every reader but their author in the summary, Markdown
  and JSON exports (including event text) and history; JSON exports redact event payloads.
- **Structure `accepts`.** A structure definition may declare `accepts` (artifact ids, unique,
  at most 12): the earlier structures' produced outputs it is designed to receive in its
  opening step. The builder pre-wires a carry-over only when the previous structure produces
  an accepted id whose kind matches a consumed artifact (and slot shapes are compatible);
  otherwise the default is nothing.
- **Carry-over source and slot rules.** A string carry-over reads the previous entry's whole
  record (newest copy per card), so a source from an earlier step of that structure is no
  longer silently empty; the target must be declared on the receiving entry's opening step.
  Slotless cards are dropped when carrying into a slotted notes artifact.
- **Agent step view.** `libcon://step` adds `question` (entry invitation → string invitation →
  structure invitation) and `prompt` now always means the step how-to (entry prompt → step
  prompt), so an invitation no longer replaces the step instruction.
- **Composer card modes.** A `notes` step artifact may declare `multiple: true`: the composer
  always appends cards per person and lists the writer's cards. Absent means one answer per
  person, edited in place only when born in the running step; a carried card never overwrites.
  Drafts clear per structure/step/round. The Impromptu Networking harvest no longer declares a
  writable notes copy; Impact & Effort Map options, Consent Round proposals, Brainwriting
  ideas and Value Chain Map components declare `multiple: true`.
- **Chain ownership and read-only surfaces.** `postNote`/`editNote` refuse attaching into a
  participant-scoped self-attaching chain whose root belongs to someone else (`invalid`).
  `surface.readOnly` (client-only) draws a surface read-only; Nine Whys' share step uses it.
- **15% help.** The 15% Solutions consultation step declares a group-visible `help` notes
  artifact attached to `solo-notes`, so group members and facilitators see help offered on a
  brought card; kept-back cards stay the author's.

## 2026-12-17 — democratic primitives from a technique study

Additive, no version bump (ADR 0035). A 0.2 or 0.3 peer keeps interoperating: every new command,
event, state list and plan field rides the existing `flow-command` / `flow-event` bodies, and a
client that ignores them renders its generic panels. A string stored with the old `template`
field loads as the matching layout.

- **Board layouts.** `surface.template` and the hard-coded template enums are replaced by
  `surface.layout`: `grid` (`columns` 1–6, optional `rows` 2–5; cell ids `<row>-<column>`),
  `plane` (`x`/`y` axes, optional `quadrants`, `centre`, `axesFrom`), `spectrum`, `radial`,
  `chain` (`down`/`up`/`left`), or `scene` (`ecocycle`, `nested-corners`, `spiral` with fixed
  zone ids and data labels). `axis-board` takes a `spectrum`/`radial` layout,
  `template-board` a `grid`/`plane`/`scene`. Zone ids are what `highlight` and `activeZone` name.
- **Card placement.** New artifact kind `placement { of, axes: kebab[] /* 1–2 */ }`; a value is
  one owner's map, text JSON `{ [noteId]: { [axis]: 0–1 } }` (three decimals). `scope:
  'participant'` means everyone places independently; `scope: 'group'` means any member moves
  any card. Command `placeCard { artifactId, noteId, values: { [axis]: number } | null }`
  (`contribute`) merges the given axes or lifts the card with `null`; event `placed { artifact }`.
  The view shows each card's spread per axis (count, min/max and owners at each end).
- **Held ballots and reveal timing.** `held` is optional on step artifacts: absent, ballot kinds
  (`votes`, `choice`, participant-scoped `placement`) resolve to held and every other kind to
  unheld. `reveal: 'release' | 'step-end'` says when held values open; absent resolves to
  `step-end` for ballots and `release` otherwise. Walking off a step (`advanceStep` or
  `finishStructure`) emits one `released` per held `step-end` artifact of the step being left.
  Resolved values are written into the plan (`held: true`, `reveal: 'step-end'`). Votes carry
  `held` like every other kind; a non-ballot sign-up declares `held: false`.
- **Same-artifact chaining.** A `notes` artifact may name itself in `attachTo`; each card hangs
  on another card of the same artifact or on none (a root). `depth` (2–12, only with a
  self-attach) caps chain length; self-attachment, descendant loops and exceeds-depth writes are
  refused with `invalid`.
- **String-level side boards.** `LsString.boards` (0–3 `{ id, label, prompt? }`) travels in the
  plan as `LsStringPlan.boards`. A board note is an ordinary note `Artifact` with `stepId:
  '@board'`, `artifactId: <board id>`, a `noteId` and optional `status: 'addressed'`. Four
  `contribute` commands work at any time the room carries a string: `postBoardNote { boardId,
  text }`, `editBoardNote { boardId, noteId, text }` (author only), `deleteBoardNote { boardId,
  noteId }` (author only), `markBoardNote { boardId, noteId, status: 'addressed' | null }`
  (anyone). Events reuse `artifactPosted`, `noteEdited`, `noteDeleted`, `noteMarked`. Boards
  are visible to everyone including agents, never carried or swept, appear in exports and are
  reviewed in Next Step. Shipped boards: `parking-lot`, `agreements`, `decisions`.
- **Categorical and consent choices.** New artifact kind `choice { of, options: { id, label }[]
  /* 2–5 */, consent?: true }`; a value is one owner's map, text JSON `{ [noteId]: optionId }`.
  Command `choose { artifactId, noteId, option: string | null }` (`contribute`, participant
  scope only); event `chose { artifact }`. `consent: true` fixes the options to `agree`,
  `not-yet`, `object`; a card is agreed when nobody objects.
- **Sentence composer and slots.** `notes` gains `prefix` (1–60), `slots` (2–6 `{ id, label,
  prefix? }`) and `sentence` (1–300, `{slotId}` placeholders, every slot used once). `postNote`
  takes `slot` (required on a slotted artifact) and the value carries it. A `votes` artifact may
  declare `perSlot: true`, applying `allocation` per slot separately.
- **Budget votes.** `votes.allocation` may reach 100 and gains `step` (1–100, default 1;
  `allocation` and `maxPerEntry` are multiples of it): each dot is worth `step` points. On a
  budget a repeated `vote` stacks another chip; `vote { …, remove: true }` takes one back.
- **Generalised routing.** `routing` gains `action: 'rate' | 'build'` (default `rate`) and
  `deal: 'rotate' | 'shuffle'` (default `rotate`). `build` needs a notes artifact of the same
  step attaching to `routing.of`, and a note there must hang on the card routed to its writer
  (`invalid` otherwise); `shuffle` is a deterministic derangement per round seeded by the card
  ids and the round.
- **Commitment v2.** `commitment` gains `due` and `joinable`. `postNote` takes an optional `due:
  'YYYY-MM-DD'` (refused when the artifact does not ask for one); the value carries `due`.
  Command `joinCommitment { artifactId, owner, join, stepId? }` (`contribute`, not one's own
  commitment); event `commitmentJoined { stepId, artifactId, owner, helper, joined }`; state
  list `joins: { stepId, artifactId, owner, helpers }[]`.
- **Open seats.** `roles` gains `pick: 'open'` with `seats` (3–8), `round: 1` and grouping
  `all`. Commands `takeSeat {}` and `leaveSeat { peer? }` (`contribute`; a facilitator may free
  another's seat); events `seatTaken`/`seatLeft { stringIndex, stepId, peer }`; state list
  `openSeats: { stringIndex, stepId, seated: peer[] }[]`. A full circle refuses `takeSeat`,
  agents never sit (`invalid`), and a roster departure frees the seat.
- **Value-chain links.** `links` relations gain `depends-on`.
- **Builder metadata and recipes.** Structure definitions declare `serves` (1–3 of `connect`,
  `purpose`, `understand`, `problem`, `ideas`, `test`, `choose`, `commit`, `divided`) and
  `produces` (artifact ids, most important first); consumes is derived from the first step's
  participant-writable carried artifacts. Situation recipes ship in `templates.ts`.
- **New structures.** `lean-coffee`, `impact-effort-map`, `consent-round`, `nine-whys`,
  `fishbowl`, `brainwriting-round`, `statement-builder`, `value-chain-map` (plus the changed
  `next-step`, which reviews side boards).
- **Agent surface.** The MCP bridge adds `post_board_note`, `edit_board_note`,
  `delete_board_note` and `mark_board_note`, extends `post_note` with `attachedTo`, `slot` and
  `due`, and exposes `boards`, `sealed`, revealed-only `placements`/`choices`, `slotTallies`
  and `openSeats` in `libcon://step`. It adds no tool for `vote`, `choose`, `placeCard`,
  `takeSeat`, `leaveSeat` or `joinCommitment`: agents never sit, vote, place or consent.

## 2026-12-17 — a removed agent stops listening

Additive behaviour, no version bump. Once the room removes an agent (its peer is in `banned`),
`wait_for_instruction` (pending or new) and `reply_to_facilitator` fail with an error saying the
facilitator removed it, instead of waiting forever on a room that has shut it out.

## 2026-12-16 — facilitator-directed agents

Additive, no version bump. A 0.2 or 0.3 peer keeps interoperating: unknown app topics and
unknown tool names are ignored.

- **Facilitator ↔ agent channel.** The sealed `app` topic `agent` (`AGENT_TOPIC`), addressed
  peer-to-peer and never broadcast, carries `agent-instruction { id, text, name, at, draft? }`
  from a facilitator to an admitted agent, `agent-reply { id, text, at, inReplyTo? }` back, and
  `agent-read { ids }` receipts when the model picks instructions up. Text is capped at 4000
  UTF-16 code units, ids at 64 characters, and read receipts at 100 ids. `parseAgentBody`
  validates each payload; only a roster member who is not an agent and holds `facilitate` may
  instruct (`canInstruct`), and an agent answers every other facilitator (`instructorsOf`).
  Before the session starts `draft` carries the facilitator's builder LS string document, so
  an agent can help design with the existing `propose_string` path. The channel is not session
  state or an event: the engine never sees it, the activity log does not record it, and a
  refresh forgets the thread.
- **MCP tools.** `wait_for_instruction { timeoutSeconds? }` (1–300, default 50) long-polls
  event-driven for queued instructions (`{ instructions: [{ id, from, fromName, text, at,
  draft? }] }`, or an empty list with a `hint` to call again); `reply_to_facilitator { text,
  inReplyTo? }` answers the room's facilitators. The MCP server carries server-level
  `instructions` explaining read → wait → act → reply, design mode before the start, and
  `ask_group` as room-visible chat; delivered instructions also send an MCP logging
  notification (`logger: 'libcon'`).
- **Plain HTTP for curl.** `--http <port>` keeps `POST /mcp` and adds, on `127.0.0.1` only:
  `GET /` (plain-text usage), `GET /resources/<name>` (`session`, `step`, `artifacts`,
  `activity`, `catalog`, `schema`, `trace` as JSON), `GET /tools` (tool list with input
  schemas), and `POST /tools/<name>` (JSON arguments body; `200 { ok: true, result }` or HTTP
  4xx `{ ok: false, error }`). All of it runs through an in-process MCP client over
  `InMemoryTransport`, and `wait_for_instruction` long-polls unchanged.
- **Downloadable bridge and agent guide.** The web app serves the single-file Node 22 ESM
  bundle of the bridge at `GET /agent/libcon-bridge.mjs` and an origin-aware markdown guide for
  a vanilla LLM harness at `GET /agent.md` (invite-link privacy, requirements, MCP or curl
  setup, admission, the loop, design mode, tools/resources, etiquette). The guide links the
  `libcon-design` and `libcon-facilitate` skills, served as markdown under
  `GET /agent/skills/<skill>/<file>` with an install loop for harnesses that load skills.

## 2026-12-15 — run-through fixes

Additive, no version bump. A 0.2 or 0.3 peer keeps interoperating.

- **Timers run from the start of a step.** `sessionStarted` and `stepStarted` start the step's
  timer (`endsAt` is now plus `durationMs`); `extendTimer` accepts a negative `byMs` (within an
  hour either way, never zero), shortening a running timer no earlier than now and a paused one's
  remainder no lower than zero.
- **Redundant small-group steps are skipped.** A structure step may declare `skipWhenWhole: true`
  (a widening step: the next step's conversation in smaller groups). The engine skips such a step
  when its groups seat the whole human roster and the step after it does too, so a small room
  does not repeat a conversation with the same people. Agents do not count; the facilitator
  does. 1-2-4-All's pairs and foursomes and What, So What, Now What?'s three group steps declare it.
- **Flags on notes cards.** `flagEntry` on a notes artifact takes `entry` as the `noteId` of the
  sender's own live card; any other `entry` is refused with `unknown-note`.
- **View.** Dot counts carry `voters`; prior rungs carry `dots` on each entry.
- **Structures.** What-So-What-Now-What boards are notes; 15% Solutions' solo board is notes and
  its `share` step declares `my-next-step`. 15% cards are private while written alone (`group`
  visibility on the solo step); "bring to my group" is the card's `shared` status and the group
  step carries only shared cards (`carryStatus`).
- **View: a card a carry filter left behind stays its author's.** When a step's `carryStatus`
  leaves a card behind (an uncircled journal entry, a 15% card not brought to the group), no
  later step shows that card to anyone but its author and the facilitators, as the
  `carryStatus` declaration already promised. A prior notes rung counts a card carried
  into its step as that step's copy: the step's carry filter and visibility decide who reads it,
  and the entry carries the card's `status`. A note card's flags follow the card to any copy
  the reader may see. As before, this is a view contract: the room key stays the trust
  boundary (ADR 0028).

## 0.3.0-draft — Phase 7 (structure visuals)

Additive. A 0.2 peer keeps interoperating: every new field is optional, the new commands
ride the existing `flow-command` body and their events the existing `flow-event` body, and a
client that knows none of them simply draws its generic panels.

- **Facilitator-written artifacts.** An artifact may declare `writer: 'facilitator'`. Only a
  member holding `facilitate` may post, edit, move or delete on it, and the engine refuses
  anyone else with `missing-capability`.
- **Position artifacts.** A step may declare an artifact of kind `position` with `axes` (one to
  four unique ids, in declaration order). A person places themselves on an axis with
  `setPosition` (`contribute`), a value between 0 and 1 rounded to three decimals; the artifact
  stores one JSON object of the sender's axes, and a later write replaces that axis only. The
  view carries `position` and `axes` on the artifact.
- **Canvas family.** A step may declare a `links` artifact (`between`, a notes artifact of the same
  step, and one to three `relations` from `knows`, `influences`, `advises`). `link` (`contribute`) joins
  two live cards of that artifact under one relation; the pair and relation must be unique, and a link is
  its own card, so `deleteNote` unlinks it. A `drawing` artifact (participant scope, carried by no step)
  takes `draw` (one mark, with a per-page stroke and stamp limit and a per-sender ink allowance) and
  `undoMark`. A notes artifact may `attachTo` a links artifact. Surfaces gain `network-map` and
  `drawing-board`, with `drawingsFrom` (earlier drawings to show) and `weaveFrom` (earlier steps whose
  links to weave).
- **Fold grouping.** A grouping may be `fold`, with `from` (the position artifact whose
  axis orders the line), an optional `axis`, and `size` 2 or 4. The line is ordered by place
  (missing values count as 0.5), then folded in half.
- **Axis boards.** A surface may use `component: 'axis-board'` with a `template` from
  `AXIS_TEMPLATES` (`spectrum`, `star`); a step drawn on one must read a position artifact
  whose axes are that template's axes.
- **Scenario-matrix axes.** A `template-board` drawing `scenario-matrix` names `axesFrom`, the
  id of a votes artifact of an earlier step: the two most-dotted cards there label the axes.
  The view carries `axesFrom`.
- **More templates.** `BOARD_TEMPLATES` gains `agreement-certainty` and `scenario-matrix`.
  The shipped structures gain `agreement-and-certainty`, `critical-uncertainties`,
  `folding-spectrogram` and `generative-relationships-star`.
- **Notes that hang on another note.** A `notes` artifact may declare `attachTo`, the id of a
  different notes artifact in the same step. `postNote` takes an optional `attachedTo`, the
  id of a live card on that artifact, and the new artifact records it as `attachedTo`. A
  missing or unknown target is refused. Edits and moves keep the attachment; carry-over keeps
  it. Plans and views carry `attachTo` and `attachedTo` only when set.
- **Template boards.** A surface may use `component: 'template-board'` with `template` (the
  ids in `BOARD_TEMPLATES`, currently `ecocycle`) and an optional `highlight` list of that
  template's zone ids. The view names both. A template-board without a template, a template on
  another component, and a highlight outside the template are refused at load.
- **Ecocycle Planning** is a shipped structure (`ecocycle-planning`). A structure's
  `totalDurationMs` may reach two hours, since it is the sum of its steps.
- **Declared surfaces.** A step may carry `surface: { component, artifacts? }`, naming the
  view component it is drawn with (`merge-ladder`, `chatterfall`, `partner-card`, `w3-ladder`,
  `fifteen-card`) and the artifact ids that component reads. `component` is data the engine
  carries and never interprets — the same standing as `visibility` — so declaring a surface
  cannot change what the engine does, and a name a client does not ship falls back to that
  client's generic panels.
- **Artifact metadata in the plan.** Each artifact in a plan now records its `label` ("My
  15%") and, when the definition declares it, `held: true`.
- **Held submissions.** `postNote` into an artifact declared `held` stamps the value `held`
  (omitted otherwise). `release` (capability `facilitate`) takes `{ artifactId, stepId? }` and
  has one effect: a `released` event naming the step and artifact.
  - **Holding is a view contract**, like `agents-excluded`: the value is written and
    broadcast at once, every replica holds it, and the *view* shows it to its author alone
    until the `released` event clears the flag. The room key remains the trust boundary
    (ADR 0028); a held value is no more private on the wire than any other value.
  - `released` is idempotent: releasing an empty or already-released artifact is accepted and
    changes nothing, because a facilitator double-click must not produce a refusal.
  - A held value that is carried into a later step stays held.
- **Per-entry flags.** `flagEntry` (capability `contribute`) takes `{ artifactId, entry, tags }`
  and sets the flags of one entry of the sender's **own** list; the owner is always the sender,
  so there is no way to flag somebody else's line. State gains `entryTags`, keyed by
  (step, artifact, owner, entry); an empty `tags` list clears an entry's flags. The engine
  stores the strings and never interprets them: `control` and `share` are a convention between
  a definition's surface and its clients.
- **View.** `FlowView` gains `surface`, `heldArtifacts`, `trail`, `priorRungs`, `entryTags`,
  `GroupView.members` and `ArtifactView.held`; `ArtifactView.label` is the plan's label. A
  `priorRungs` entry written on a notes board also carries the note's optional `noteId`.
- **No new rejection reasons.** The two commands reuse `no-session`, `unknown-artifact`,
  `invalid`, `agents-excluded`, `no-core-group` and `missing-capability`.

- **Note status.** A notes artifact may declare `statuses` (one to four unique ids) and `marker`
  (`author` or `group`; it needs `statuses`, and absent means `author`). `markNote`
  (`contribute`) takes `{ artifactId, noteId, status, reason? }`: `status` is a declared id, or
  `null` to clear the note's `status`, `statusBy` and `reason`. The event is `noteMarked`. With
  `author` only the note's owner may mark it; with `group` the owner, a member of the owner's
  group, and anyone under a grouping of `all` may. Refusals reuse `unknown-artifact`,
  `unknown-note`, `missing-capability`, `invalid` and `agents-excluded`.
- **Carry filter.** A step artifact may declare `carryStatus`, a list of status ids. Only the
  notes marked with a listed status carry over. It needs `carry` of `own` or `group`, and it is
  for notes only.
- **Drop filter.** A step artifact may declare `dropStatus`, a list of status ids. Every note
  carries over except those marked with a listed status. It has the same refinements as
  `carryStatus`, and cannot be set together with it.
- **Active zone.** A `template-board` surface may declare `activeZone`, one of the template's
  zones: the quadrant that the step fills.
- **Spiral Journal.** `BOARD_TEMPLATES` gains `spiral-journal`, and the library gains the
  structure `spiral-journal`.
- **Spec sieve.** The surface `component` enum gains `spec-sieve`, the strike-and-keep list for
  Min Specs. No other field changes, and the library gains the structure `min-specs`.

- **Reckoning board.** The surface `component` enum gains `reckoning-board`, the three-column
  board for Creative Destruction. No other field changes, and the library gains the structure
  `creative-destruction`.
- **Roles within a group.** A step may declare `roles: { round, pick: 'rotate' }`: in each group
  the member at `(round - 1) % size` of the group's order is the client, the others are
  consultants, and a group smaller than the round waits. A step artifact may declare
  `hiddenFrom: 'client'`: its values in that step are not shown to the group's client, and the
  engine refuses the client a write to it. Carried into the next step, the values reach the
  client. The surface `component` enum gains `troika-seats`, and the library gains the structure
  `troika-consulting`.
- **Group visibility.** A `visibility: 'group'` step now shows a participant only their own
  values, their group members' and their group's: a solo step is private to its author.
  Facilitators still see every group, and values only a facilitator may write (`writer: 'facilitator'`) reach everyone.

- **Spotlights.** A step may declare `roles: { round, pick: 'chosen' }`; `round` 0 marks the step
  that chooses every round's client. The `spotlight` command (`contribute`; setting the client
  needs `facilitate`) names a round's `client` and up to three `consultants`, distinct people and
  none of them the client; `client: null` clears both. The state list `spotlights` and the event
  `spotlightSet` keep one record per string entry and round. A `groupsOf` grouping may declare
  `without: 'spotlight'`, leaving the round's client and consultants out of every group; everyone
  else in a group is an `observer`. The library gains `wise-crowds`, the surface `component` enum
  gains `spotlight-stage`, and a structure may now run up to 24 steps.

- **Held values carry only into a step that holds them.** A value still held when it carries into
  the next step stays held only if that step declares the same artifact `held: true`. Carried into a
  step that declares it unheld, it becomes shared: nothing there could release it. Before, a held
  value kept its hold across every carry. A structure whose held artifact is meant to stay private
  must declare it held in each step it carries through.

- **Stations grouping and station map.** A grouping may be `stations`, with `from` (the notes artifact whose live cards are the stations) and `round` (1 to 7; the grouping plan reports it). The audience is dealt across the stations once, and each round moves every group one station on, so every group visits every station. A presenter is the first member of their station's group. A notes artifact may `attachTo` a station card: such a value stays visible to the card's author after the audience has moved on. The surface `component` enum gains `station-map`, and the library gains `shift-and-share`.

- **25/10 Crowdsourcing.** A `rating` artifact kind (`scale: 5`, held) holds each rater's score for a step as one JSON value, `{noteId, score}`. Ratings are made with `rate` (`contribute`), refused for a card the rater authored, for a card already scored by that rater in an earlier round, and for an unknown or invalid score; each emits `rated`. A step may declare `routing: { of, round }`, which deals each card blind to one rater per round. `release` gains an optional `stepId` and refuses an artifact that is not held. The `card-mill` surface is added to the surface components.

## 0.2.0-draft — Phase 6 (agents)

Additive. A 0.1 peer keeps interoperating: the new fields are optional, the new commands and
events ride the existing `flow-command`/`flow-event` bodies, and an unknown scope or message
type is ignored.

- **Capability scopes.** The nine names every member's `capabilities` uses: `observe`,
  `contribute`, `organize`, `facilitate`, `design`, `host:admit`, `host:grant`, `host:kick`,
  `host:settings`. `postNote` and `vote` now require `contribute`; `facilitate` gates the
  session commands it always did.
- **Admission defaults.** A person's knock that asks for nothing is admitted with `observe,
  contribute, organize, design`: `facilitate` is granted by the host when it delegates the
  flow. A scopeless agent knock is still admitted with `observe, contribute`.
- **Kicks.** A knock carries `agent` (boolean, default `false`), `kind` (`browser`, `node`,
  `bridge`) and `name`; a flow knock carries the same three plus `requested`.
- **Agent interface.** [`agent-interface/README.md`](agent-interface/README.md) now specifies
  the raw peer protocol an agent implements and the MCP surface the reference bridge serves.
- **Rate limits.** The state host enforces 30 commands at once, 5 per second, per peer. The
  state host's own peer bypasses the bucket (a facilitator's own clicks are never refused).
- **Encryption, written out.** §5 of the protocol document gives the exact HKDF info string and
  AAD format, so an implementation needs no code import.
- **Commands/events.** `cluster`, `tag`, `proposeString`, `acceptProposal`, `rejectProposal`;
  `artifactsClustered`, `artifactTagged`, `stringProposed`, `proposalAccepted`,
  `proposalRejected`. Rejection reasons gain `agents-excluded`, `rate-limited` and
  `unknown-proposal`.
- **Step visibility.** A structure step declares `visibility` (`all`, `group`,
  `agents-excluded`), now carried in every plan.

## 0.1.0-draft — Phases 0–5

The first published draft: the sealed envelope and encryption, the message bodies (chat,
signal, app, presence, knock, admit, roster, ping/pong), the relay's frame contract, the flow
engine's commands and events (including resilience: replication, snapshots, election,
handoff), the structure and LS-string schemas, and the export format.