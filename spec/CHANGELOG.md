# Spec changelog

Versions are semantic (see [`README.md`](README.md)): minor versions add optional fields and
message types, major versions break. The current version is in [`VERSION`](VERSION).

## 0.5.0-draft — sources on cards, and bundles that share their parts

Minor version bump (ADR 0074, ADR 0014). `postNote` is a non-strict object, so a state host
older than this version silently drops `source`; a client offers the field only when the
host's own plan for the artifact declares `sources`.

- **A second pass is sealed like the first.** Entering a step again, as a consent loop does, drops
  that step's `releases`: held answers and reactions written on the new pass stay with their author
  until they open together. Before, one release left the step open for every later pass, so each
  answer could be read before the next was given.
- **A tool refuses what it does not take.** Every MCP tool's input is closed, at every depth: an
  unknown field is an error naming it and the fields taken, where it used to be dropped while the
  call went through. `vote` also answers in points on a chip budget (`yourPointsOnCard`,
  `yourPointsPlaced`, `yourPointsLeft`); `choose` takes `noteFor` as well as `noteId`; `fold_note`
  reads `artifactId` from the card; a call giving one thing under two names with different values
  is refused. `unknown-artifact` names the artifact of the step that does take what was sent.
- **A question follows a folded card.** On `noteFolded`, cards of other artifacts attached to the
  folded card are attached to the target instead, and `Artifact.attachedFrom` (optional) keeps the
  first one. Before, a question asked about a proposal was lost when its author folded it.
  `fold_note` takes `withFolded`, and refuses without it when the card carries others' words.
- **A decision reads as one and says how it got there.** A recorded decision swaps the proposals'
  `prefix` for the one its `decisions` artifact declares ("We agreed that "). `Artifact.raised`
  (optional, decisions only) keeps each not yet and objection the room saw, with its reason, and
  whether the words changed after; a choice record gains `pass`. A follow-up set on the board later
  names who set it wherever it is shown.
- **Summary cards keep facts apart from words.** `SummaryArtifactView.details` holds `{ label, text
  }` entries for why, follow-up, review, what was raised and each folded card's author; `items` is
  the card's own words. A counted card no longer loses the authors folded into it.
- **Names that say what they mean to a reader.** A card view's `flagBlocked: true` is now
  `canFlag: false`. In `heard`, a reply's `label` is "Answer", not the label of the question.
- **Why a decision was made stays with it.** A proposal's `driver` is copied onto its recorded
  decision: the Decisions board's note, the step's decision card and the ledger entry
  (`LedgerEntry.driver`, 1–280 characters, optional). Before, it stopped at the proposal card.
- **A summary leads with its result.** `SummaryView.artifacts` holds one card per note, with every
  count on it, in this order: what the structure set out to make, what was counted or agreed
  (strongest first), then the rest. A card that hangs on another names it in `replyTo`. Questions
  and reactions on a proposal put to consent are in `notes`. The closing summary gives the
  session's decisions in `decided`, unless the structure it closes is the one that made them.
- **What was said before consent is read at consent.** A proposal put to consent carries `heard` in
  `ArtifactView`: the questions, answers and opened reactions earlier steps hung on it.
- **Decisions nobody follows up.** `FlowView` and `libcon://step` carry `openFollowUps` on the step
  that records decisions: how many were recorded, and which have a blank or `none yet` follow-up.
- **Refusals that say what to do.** `unknown-note` for a folded card names the card it was folded
  into; folding into a proposal already agreed says to take the card off instead.
- **Agent note tools.** `post_note` takes `attachTo` as well as `attachedTo`, and `vote` takes
  `noteId` as well as `noteFor`. `post_note` and `edit_note` put an artifact's sentence start
  (`prefix`) before an agent's own words when they lack it and return the kept `text`; they return
  a `note` when the text names cards by id, which people never see.
- **Sources.** A `notes` artifact gains `sources: 'optional' | 'required'`. `postNote` and
  `editNote` gain `source: { url?, cite? }` (`CardSource`; `editNote` takes `null` to clear).
  At least one field is present; `url` parses with `URL`, uses `https:`, carries no
  credentials and is at most 500 characters (stored as the parsed `href`); `cite` is 1–120
  characters of one-line plain text. A source on an artifact without `sources`, a missing
  source on a `required` artifact, and an agent naming a source on somebody else's card
  (`forOwner`) are refused `invalid`. `Artifact.source` belongs to the card's author: it is
  edited like the text (the author, or a relayer for them), travels through carries, and is
  dropped with the text wherever a held, author-only or withheld card is blanked. Readable
  lines append `(source: cite, host)`. No libcon component fetches a source.
- **Bundles.** `LINK_RELATIONS` gains `part-of` (`from` is the part, `to` the whole). A
  `links` artifact gains `wholes`, a zone id of its `between` artifact, valid only with
  `part-of` among its relations. With `wholes` set, a `part-of` link needs `to` inside the zone
  and `from` outside it; `moveNote` refuses to move a whole with parts out of the zone or a
  part into it. A whole holds at most 12 parts; a part may belong to any number of wholes. A
  link whose end was torn off is left out of readable lines, for every relation.
- **Surface.** `StepSurface.component` gains `bundle-board`, valid only in a step whose surface
  reads a links artifact with `wholes`.
- **`postNote.list` adds.** The entries of `list` join the ones the owner's list already holds
  (duplicates are dropped); they no longer replace it, so one member of a group cannot erase
  the others' entries. `entry` with `text` still rewrites one entry. Every added entry is at
  most 2000 characters and meets the room's content rules.
- **Watchers read every group.** In an agent assembly a person who watches reads the open cards
  of every group (ADR 0073 §3). What an agent writes alone opens to them when a later step shares
  it; until then `FlowView.writingAlone` gives `{ written, of }`, counts only. Held answers, and
  cards their author kept back, stay hidden from them. Nothing on the wire changes; a client that shows an
  agent "only your group reads this" has to name the people watching.
- **Whom a reply answers.** A notes `Artifact` gains `answers?: string`: the noteId of the reply a
  card answers, set by the host when `postNote.replyTo` names a reply, so the card stacks under the
  thread's first card (`replyTo`) and still says whom it speaks to. It is hidden, withheld and
  carried as `replyTo` is. Views give `answers: { noteId, ownerName }`. `answer_frame` returns
  `agreed` and the `tally`.
- **The step that really follows.** `FlowView.nextDetour` names the step an advance reaches by
  going past one with nothing left to settle. It is absent while the running step collects the
  answers that decide it, so it never hints at a sealed answer. The `statement` of
  `libcon://step` gives no `fit` counts during a second reading until that reading's own are
  released, and gives what members wrote beside the statement as `reasons`. The step contract no
  longer asks for statement cards once their vote is over, and a per-slot vote lists only cards
  that sit in a slot.
- **A rework reads as one.** A step that only runs when a later one asks for it (`reworkLoop.back`
  with `skipWhenSettled`) is `onRequest` in `FlowView.structureSteps` and is not one of the
  numbered steps: the step contract and the bridge's log say "step 3 of 3", "extra step before step
  3 of 3", then "step 3 of 3, again". `stepIndex` and `stepCount` still count every step of the
  plan. `FlowView.revisit` gives the visit number from the second on. On a second reading
  `FlowView.statementChanges` lists the slots the rework changed with what each said before, and
  the `statement` of `libcon://step` gives it as `was` on the slot.
- **Who joined a commitment.** The record of a commitment (summary, exports, `libcon.ledger`)
  names the helpers of the newest step of its structure, so a join made in a later step than the
  card was written in is no longer lost. When the last helper leaves, `commitmentJoined` with
  `joined: false` also drops the copies earlier steps of the structure carried forward.
- **Reads and replies that say the whole of it.** `libcon://tally` keeps the votes, choices and
  consent rows of the structure that just ended while no step runs, and `libcon://artifacts` then
  carries a `note` saying where the cards are. The state in `libcon://session` has `plannedString`
  only where the running plan differs from it. `vote` adds `slot` and `yourDotsInSlot` on a
  per-slot vote, and `post_note` answers `replaced: true` when a commitment took the place of the
  caller's earlier one. `decisionRuleText` names the consent rule only where a step asks for it.
- **What agents read.** `libcon://artifacts` and the `priorRungs` of `libcon://step` give a stored
  vote, choice, score, placement, link or grid as `value` (data) in place of JSON in `text`; a
  list keeps `entries` and has no `text`. `priorRungs` lists a card carried unchanged once and
  counts the rest in `carried`. `frame_status` and `libcon://step` gain `next` while the frame is
  open, and leave out `decisionRule` in an agent assembly. A replaced per-slot vote row in
  `libcon://tally` carries `replaced: true`. The wire format does not change.
- **Votes on other people’s cards.** A `votes` artifact gains `othersOnly: true`. A dot on a
  card its voter owns (their own card, or a group card whose group includes them) is refused
  `own-card`. Without the field, dots on own cards still work.
- **Votes on one artifact or zone.** A `votes` artifact gains `of` (a notes artifact of the
  step) and `ofZone` (a declared zone of `of`, which needs `of`). A dot on another artifact's
  card, or on a card outside the zone, is refused `invalid`; so is any dot on a links record.
  The plan, the view and the agent contract (`ofZone`, and an `over` list without links)
  carry them.
- **Next Step join pass.** Next Step gains a second step, `join`: once everyone has written,
  each person may join a next step that overlaps theirs instead of keeping two. A commitment's
  join records carry with the card into the next step of the structure. An agent-assembly
  bridge gains `join_commitment { artifactId, owner, join, stepId? }` (`joinCommitment`).
- **Rework rule.** A step gains `reworkLoop: { survey, back, max }` (`max` 2–5, default 2): on
  leaving it while its own unheld red / amber / green `survey` holds a red or amber answer, the
  engine returns to the earlier step `back`, at most `max` passes of the step. `FlowView` gains
  `nextLoop { stepId, title }` when the next advance would return, so the console offers "Next"
  (not "Finish") on a last step and the bridge's `advance_step` advances. Statement Builder
  uses it: a `rework` step (skipped when settled) reopens the pieces and adds a second per-slot
  vote, `rework-dots`. A slotted notes artifact is no longer read-only in a step that itself
  votes per slot. The newest per-slot vote with any dot decides the assembled sentence in the
  surface, the summary and the export (`slotDotCounts`).
- **Settled steps and the stalled loop.** A step gains `skipWhenSettled: <artifact id>`: the
  engine goes past it when that earlier artifact has nothing left to settle (consent proposals
  with none open, or a red / amber / green survey with no red or amber answer). A `SkippedStep`
  gains `settled`, and the view's `SkippedStepView` `settled: true`; `nextSkips` never lists
  such a skip. A consent loop no longer returns to a step when nothing changed since it last
  returned there (`stepVisits[].loopSeen`, carried on `stepStarted.loopSeen`). Consent Round's
  resolve and re-consent steps declare `skipWhenSettled: proposals`.
- **Vote allocation.** `vote.allocation` is the points that one call spends on the card (a
  multiple of the declaration's `step`, placed as that many dots, all or none); it no longer
  replaces the voter's budget, which is always the declaration's `allocation`. A vote without
  chips (`step` 1, no `maxPerEntry`) refuses more than one dot per call.
- **Routed cards.** `libcon://step` gains `routing` and `myCard` (the viewer's dealt card, or
  `null`), and a build round's `text` contract input carries `routedToYou`. A build on another
  card is refused `invalid` with the routed id in the detail (`… routed to you (n219)`), as is
  a rating of a card not routed to you. A new card on a routed artifact (`routing.of`) during
  a routed step, or tearing one off (`deleteNote`), is refused `invalid`, so the deal stays
  fixed for the round; edits to a dealt card's text are still allowed.
- **Why a proposal stayed open.** On a step with `recordDecisions`, an `ArtifactView` proposal
  card that was not recorded carries `openBecause: { status, agree, notYet, objects, noAnswer,
  reason }`: counts only, and a one-line `reason` in the verdict board's words ("2 agents have
  not answered yet; silence is not consent."). A recorded proposal carries none.
- **Assembly grouping.** In an agent assembly, a member without `contribute` (the
  facilitator-only host, ADR 0073 §3) is no longer seated in pairs, small groups or a rotation's
  circle; it consults alone, as a non-deciding member does, except on an `all` step.
- **Vote refusals name the mismatch.** A `vote` whose `noteFor` card is on the step but under
  another artifact or owner is refused `unknown-artifact` naming that field
  (`n287 belongs to p1, not p2`; `n230 is a card of builds, not ideas`), and a missing card
  reads `no card n999 on ideas in this step`.
- **Review dates are today or later.** `postNote`, `editNote`, `postBoardNote` and
  `setBoardReview` refuse a review date before today (`the review date 2026-05-31 has passed;
  today is 2026-12-30`). An edit of a proposal whose kept review date has passed must set a new
  one (or `null`) in the same call, so an agreed text and its recorded review date cannot drift.
  In an agent assembly an agent may set the review date of a board entry it owns.
  `libcon://step` carries `today` (the reader's UTC date), and the web date fields start there.
- **Reasons with not yet and object.** `choose` gains `reason` (1–500 characters), valid only
  with a consent `not-yet` or `object`. It is sealed with the ballot; once open, the consent
  card state carries `reasons` by member, `ChoiceCardView` carries `reasons: [{ peer, option,
  reason }]`, `libcon://tally` consent rows carry `reasons`, and the verdict card shows them.
- **Focused consent passes.** When a consent loop returns to questions or resolve, the pass up
  to the looping step carries only proposals not yet agreed or deferred; agreed proposals stay
  agreed and are recorded as before. `libcon://tally` gains `stillOwed`: the reader's own
  unanswered proposals at their current version, shown even while the ballot is sealed.
- **Agent reads.** `frame_status` lists the string's `plan` and `invitation` before the frame.
  A contract `vote` input carries `chip` (points per chip) and an others-only vote leaves the
  reader's own cards out of `over`; a refused allocation names the chip size and the points
  left. A contract `place` input carries the open placements' `spread`. The MCP `vote` tool
  reads `forId` and `forOwner` from the `noteFor` card. `editNote` on a commitment says to
  write it again (a commitment's new text replaces the old). Brainwriting Round's budget is
  others-only.
- **Reasons through the round.** A proposal's `ArtifactView` carries `consentReasons` on every
  step of its consent round once the ballot is open (never while the running step holds it), so
  the questions and resolve steps show what would let each member agree.
- **Helpers say their part.** `joinCommitment` gains `part` (1–200 characters, only when
  joining); `CommitmentJoin` gains `parts` by helper, the `commitmentJoined` event carries
  `part`, a new join with a part replaces it and leaving drops it. `ArtifactView` gains
  `helperParts`; the web shows each helper's part and lets a helper set it.
- **Guests and dealt cards.** `GuestAsk` gains `dealt: true` for a notes artifact the step
  deals (`routing.of`); the guest page then shows no composer and no tear.
- **Tally by structure.** `read_resource` takes `structureId` for `tally` only and returns
  `{ structureId, entries }` for that structure's entries so far.
- **Impact & Effort notes.** The reveal and choose steps gain a `map-notes` artifact ("What the
  map shows") for remarks on the spread, and the priority dots take only `options` cards.
- **Batch placement.** The MCP tool `place_cards { artifactId, placements: [{ noteId, values }],
  onBehalfOf? }` (1–60) runs `place_card` once per entry and returns
  `{ placed, refused: [{ noteId, reason }] }`. A contract `place` input carries
  `range: { min: 0, max: 1 }`: every axis value is a fraction of its axis.
- **Assembly wording.** A step gains `assemblyPrompt` (1–600 characters): the prompt an agent
  assembly shows in place of `prompt`, for a step whose words assume people speaking in a live
  room. People rooms ignore it.
- **Who follows a decision up.** A `notes` artifact gains `followUp: 'optional' | 'required'`
  (ADR 0079). `postNote` and `editNote` gain `followUp` (1–120 characters, one line; `none yet`
  in any case is stored as `none yet`; `editNote` takes `null`), refused on an artifact that
  doesn't declare it; a `required` artifact refuses a card without one and a clear. A changed
  follow-up makes a new proposal version. `Artifact`, `LedgerEntry` and board notes gain
  `followUp` and `followUpBy`; an agreed proposal's follow-up is copied onto its decision. New
  command `setBoardFollowUp { boardId, noteId, followUp: string | null, relayFor? }`
  (`contribute`, recorded decisions and kept entries only; the agent rule of `setBoardReview`),
  emitted as
  `noteReviewed`, and MCP tool `set_board_follow_up`. Consent Round's proposals declare
  `followUp: 'optional'`.
- **Folding a duplicate.** New command `foldNote { artifactId, noteId, into, relayFor? }`
  (`contribute`, ADR 0080) and event `noteFolded { artifact, into }`: the author folds their
  own card into another live card of the same notes artifact on a step with `visibility:
  'all'`; held, author-only, withheld and dealt cards are refused. The folded card leaves like
  a torn card; `Artifact.folded: FoldedCard[]` (`{ owner, noteId, text, source? }`) on the
  target keeps its words, carries with it and is blanked with it, and readable lines add "also
  written by …". MCP tool `fold_note`. Consent Round's questions step and Impact & Effort's
  placement step ask for folds.
- **Who was there.** `SessionState` gains `departures: [{ peer, name, seat?, at }]` (the last
  100 deciding members who left or were kicked while a structure ran, ADR 0081). A recorded
  decision (board entry and step `decisions` card) gains `presence: { agreed, silent?, left?,
  notDeciding? }` by display name: who agreed, whose silence the lazy-consent rule counted, who
  left after the structure began and isn't back, and who was in the room without a say (guests
  excluded). `LedgerEntry`, board notes and `ArtifactView` carry it; readable board lines end
  with `[Agreed: … · Left before the decision: …]` and add `follow-up: …` to the tags.

## 2026-12-29 — catalogue names, assembly labels and the client half of ADR 0072

Additive for conforming peers, no version bump (ADR 0071, ADR 0072, ADR 0073 §6).

- **Charter name.** `Charter` gains `name` (1–60 characters, the catalogue's validation), so a
  listed group's public name is a consented charter field; the `found-a-working-group` string
  offers it in its first sitting beside `aim`.
- **Assembly label.** `CatalogueEntryInput`/`CatalogueListing` gain `assembly: boolean`, carried
  in the signed entry and listing so `/groups` labels an agent assembly and never ranks it with
  people's rooms.
- **Client half.** A listed group's state carries its Ed25519 catalogue keypair (generated by the
  state host when a `visibility: 'listed'` decision is recorded, dropped on `hidden`, sealed with
  the room state and redacted from agents); the web client publishes only the charter-built
  entry, refreshes it every 60 seconds while a human is online, withdraws on `hidden` or when the
  last human leaves, and exposes `/groups`, the in-room listing panel and the privacy statement.

## 2026-12-29 — per-group keys from a passkey

Additive for conforming peers, no version bump (ADR 0069). New vector file
`spec/protocol/identity-vectors.json`; command and flow additions.

- **Identity crypto.** A group's key is an Ed25519 `did:key:z…` (multicodec `0xed01`, base58btc
  `z`) derived on the device: PRF input `"libcon/identity/v1/" + groupId`, then
  HKDF-SHA-256 with info `"libcon ed25519 seed v1"`. A challenge signature covers UTF-8
  `nonce ‖ roomId ‖ peerId`; fallback export wraps the 32-byte seed with PBKDF2-SHA-256
  (600,000 iterations; older files import) and AES-GCM. The fixed derivation and signature
  vector is in `protocol/identity-vectors.json`.
- **Flow and commands.** `flow-knock` and `flow-identity` gain optional `key` (`did:key`) and
  `sig`; `flow-identity`'s `secret` is now optional and at least one of `secret` or `key` is
  required. New host → peer `flow-challenge { nonce, purpose? }`, peer → host
  `flow-challenge-request { purpose? }` (`knock`/`identity`/`bind`), and command `bindKey {
  key, sig, oldKey?, oldSig? }`. A knock-only visitor receives a challenge under the knock key
  and re-sends its signed `flow-knock`. `SessionMember`,
  `PendingKnock`, `RemovalRecord` and ledger `by`/`LedgerPerson` gain optional `key`; the
  ledger's `by.key` restores ownership in the same group. New process-change kind `rebind-seat`.
- **Refusal and views.** Refusals gain `key-required` (missing key, bad signature, spent
  nonce, or the closed seat-secret path after `bindKey`). A key already on the roster is refused
  `invalid`; a hash-only knock into a key group never binds a key. Keys are replicated in the
  roster and redacted from agent snapshots, views and per-recipient event copies, and an agent
  snapshot has an empty lobby; a short fingerprint appears beside a name only when two members
  share it.

## 2026-12-29 — a working group's charter

Additive for conforming peers, no version bump (ADR 0071). Structure schema gains `charter` on
notes artifacts; string entries gain optional `starterCards`; new `charter.schema.json`; ledger
schema gains `charter`.

- **Charter fields.** `Charter` is a closed union on `field`: `aim` (1–280 characters),
  `visibility` (`hidden | listed`), `joinRule` (`invite | knock`), `size` (2–40 human members),
  `identity` (`names | keys`), `agents` (`none | observe | steward | facilitator`), `languages`
  (1–3 BCP 47 tags), `nudges` (`offer | off | person`) and `oneSeatPerModel: true` (valid only
  in an agent assembly). `postNote`/`editNote` accept `charter` only on a versioned notes
  artifact declaring `charter: true`; `postBoardNote` refuses it; `markBoardNote` cannot retire
  a charter card. `LedgerEntry` gains optional `charter`. Refusals gain `invite-only`,
  `group-full`, `agents-not-allowed` and `over-charter`. `SessionState.assemblyOptions` is
  removed: `oneSeatPerModel` and the `agents` ceiling are charter fields.
- **Frame and exports.** The frame carries `charter` (fields in force with review dates) and
  `adoptedCharter`; the flow view carries `charter` values and `charterFields`; the Markdown
  export lists the charter; MCP gains read-only `libcon://charter`.
- **Starter cards.** A string entry may carry `starterCards` (notes cards the state host posts
  when the entry opens), and the `found-a-working-group` starter string prefills its membership
  charter and starter-rule proposals. The frame and the room rules display them as described in
  ADR 0063/0071; charter fields stay in force before the frame is agreed and are adopted by it.

## 2026-12-29 — need flags, returns and heat counts

Additive for conforming peers, no version bump (ADR 0064 §2–§4).

- **Need flags.** New command `flagNote { artifactId, noteId, need: FlagNeed | null, relayFor? }`
  (`contribute`) where `FlagNeed` is `safety | respect | on-topic | privacy`; `null` withdraws
  the person's flag. One flag per person per card. When `min` distinct people (the active
  `flags` room rule, default 2) name the same need the host emits `noteWithheld { withheld: {
  need, at } }`; different needs do not add up, and no flag count is shown before the
  threshold. New event `noteFlagged { artifactId, noteId, peer, need, previousNeed?, stepId, at,
  relayedBy? }`, state `flags: NoteFlag[]` and `noteFlagsCleared { artifactId, noteId, at }`.
  Flaggers' names and relay stamps are redacted from exported snapshots and events; the raw
  flow-event stream still carries its sender `by` (the room key is the trust boundary).
- **Returns and replies-off.** New process-change kinds `replies-off` (replies refused for the
  rest of the running step; new event `repliesDisabled { stepId, at }`) and `return-note {
  noteId }` (returns a withheld card by room consent). An author's edit clears that card's
  flags; withdrawn flags below the threshold return the card.
- **Heat counts.** `heatOf(state, now)` reports `exchanges`, `withheld`, `flags` by need,
  `objections`, `overrun` and `departures` for the running step; `FlowView.heat` and MCP
  `libcon://step` carry them. MCP gains `flag_note` (relay-only, requiring `onBehalfOf`) and
  `propose_process_change` accepts `noteId`.
## 2026-12-29 — room rules as consented data, and withheld cards

Additive for conforming peers, no version bump (ADR 0063, ADR 0064 §1). Structure schema gains
`roomRules` on notes artifacts; new `room-rule.schema.json`; ledger schema gains `roomRule`.

- **Room rules.** `RoomRule` is a closed shape of nine kinds (`length`, `links`, `repeat`,
  `words`, `replies`, `rate`, `slow-mode`, `flags`, `removal`), with the group’s own `text`
  and, for content kinds, `action` (`refuse | withhold`). `postNote`/`editNote` accept
  `roomRule` only on a versioned notes artifact declaring `roomRules: true`; `postBoardNote`
  refuses it; `markBoardNote` cannot retire a rule card. `LedgerEntry` gains optional
  `roomRule`. `postNote` with `replyTo` under `replies: 'reflect'` marks the card `reflection:
  true`; `'off'` refuses the reply. Refusals report reason `room-rule` with the rule’s `text`
  as detail. `SessionSettings.removal` is removed: removal by consent is the `removal` room
  rule (`hearingHours` 1–168, default 24).
- **Withheld cards.** `Artifact` gains `withheld?: { rule?, need?, at }`; new events
  `noteWithheld { artifactId, noteId, withheld }` and `noteReturned { artifactId, noteId, by }`.
  A withheld card is visible to its author (with the reason) and to no one else, is excluded
  from ledgers and shared exports (`isVisibleTo(state, card, null)` is false), and refuses
  replies with `unknown-note`; an author edit that passes the withholding rule returns it.
- **Tools and exports.** MCP gains read-only `libcon://rules` (the rules in force); the
  Markdown export lists rules in force with who agreed each and its review date; the flow view
  carries `roomRules` and `replyMode`.
## 2026-12-29 — knock-only invite links

Additive for conforming peers, no version bump (ADR 0070). No structure schema change.

- **Knock-only link.** `/r/<roomId>#n=<knock key>` where `knockKey = HKDF-SHA-256(room key,
  empty salt, info "libcon knock v1:" + knockEpoch, 32 bytes)`. Room state gains
  `knockEpoch` (starts 0, carried in snapshots) and the command `rotateKnockLink {}`
  (`host:admit`), emitting `knockLinkRotated { epoch }`. `FlowView.knockEpoch` and the
  `FlowSession`/`FlowHost` `onKnockLinkChanged` hook expose rotations.
- **Knock frames and welcome.** `flow-knock` gains optional `ephemeralKey` (87 base64url
  characters, a raw P-256 public point) and `via` (`knock | key | seat`). New `flow-welcome`
  body: `{ welcome: { ephemeralKey, iv, ct } }`, sealed under the knock key; its inner
  ciphertext carries `{ roomKey, epoch, knockEpoch, knockedEpoch }` encrypted to the knocker's
  ephemeral key with ECDH P-256, HKDF-SHA-256 (`libcon welcome v1`) and AES-GCM-256, bound to
  the room and both ephemeral public keys. The knocker accepts a welcome only when the delivered
  room key derives its knock key at `knockedEpoch` and `knockedEpoch <= knockEpoch`, so another
  knock-key holder cannot forge one; a welcome is single use and a knock-key holder cannot read
  one addressed to another ephemeral key. Rotating the knock link drops pending knocks from the
  old epoch at the door and in the engine lobby. `flow-refusal { command: 'flow-knock', reason:
  'lobby-full' }` answers a knock past the 20 pending knock-only cap; the page shows the busy
  notice but keeps knocking with backoff (any link holder can seal that refusal). The relay
  refuses an envelope whose `from` is not the sending socket's peer ID. Vectors are published in
  `spec/protocol/knock-vectors.json`.
- **Tests and clients.** The engine lobby records `PendingKnock.via` (`knock | key | seat`).
  Web invite panel offers "Copy knock-only link" to `host:admit` holders and strips `n` with
  `k`/`m`/`g`; the knock form notes the name is readable by link holders; the bridge parses
  `#n=` links and can join (and has a `rotate_knock_link` host tool).

## 2026-12-28 — removing a member by consent and seat-bound bans

Additive for conforming peers, no version bump (ADR 0065). Ledger schema gains optional
`removals`.

- **Removal process changes.** `proposeProcessChange` accepts kinds `remove-member`,
  `renew-removal` and `lift-removal` with `member`, `repair` (`declined | held | not-offered`)
  and `review` (`YYYY-MM-DD`), and an optional `relayFor` for a human's proposal. Removal
  changes are room-scoped, exclude the person concerned from their tally, and wait for their
  `respondToRemoval { changeId, text }` or a hearing window (`SessionSettings.removal.hearingHours`,
  1–168, default 24).
- **Events.** New `memberRemoved`, `removalResponded`, `removalRenewed`, `removalLifted`,
  `memberSuspended` and `suspensionLifted`; `sessionStarted` carries same-room ledger
  `removals`. A kick in a room with `removal.mode: 'by-consent'` becomes a suspension and a
  removal question; otherwise it is unchanged.
- **Ledger and views.** `Ledger` gains an optional `removals` array (`name, seat?, key?,
  review`), seeded only in the same room id; `FlowView.processChanges` exposes the member,
  repair, review, response, hearing end and waiting state; `dueForReview` includes removals
  seven days before their review date.

## 2026-12-26 — expansion, process-change and prompt answers can be relayed

Additive for conforming peers, no version bump (ADR 0062). No structure schema change.

- **Relayable answers.** `answerExpansion`, `answerProcessChange` and `answerPrompt` accept an
  optional `relayFor`, under the ADR 0037 rules (`relay` capability, human member target).
  An agent may not relay a prompt answer on an `agents-excluded` step; process-change and
  expansion answers are about the process and, like `giveConsent`, are not stopped by the
  exclusion. Agents still never answer for themselves.
- **`relayedBy` on answers.** `expansionAnswered`, `processAnswered` and `promptAnswered` carry
  `relayedBy`, and stored expansion and process-change answers keep it. A redacted
  `promptAnswered` drops it with `peer` and `answer`.
- **MCP.** New `answer_process_change` and `answer_expansion` tools (both require
  `onBehalfOf`); `answer_prompt` gains an optional `onBehalfOf`.

## 2026-12-25 — prompt answers react to one note card

Breaking for prompt-answer targets, no version bump (ADR 0056 amended). No structure schema
change.

- **Note targets replace zone targets.** `answerPrompt.target` is `'step'` or `'note:<id>'`
  (at most 160 characters). `<id>` is a `noteId`, `<artifactId>@<owner>` for a value without a
  note id, or `<artifactId>@<owner>#<n>` for one entry of a list value. `'zone:<id>'` is refused
  `invalid`, and an id the session does not hold is refused `unknown-note`.
- **A card's answers follow the card.** A note's answers are one card for the whole session,
  whichever step they are given in, and survive step changes, the summary and the next
  structure entry. A value's last until the next entry. The `step` card still clears with its
  step instance. `FlowView.promptAnswers` and `libcon://step` list every answered board card
  next to the current step's card.

## 2026-12-24 — structure plans share one schema in the protocol

Additive for conforming peers, no version bump. No structure schema change.

- **Plan schema in the protocol package.** `structurePlanSchema` and every subschema it needs
  (`artifactId`, boards, zones, grids, expansion, tempo/gate, team conditions, visibility) now
  live in `@libcon/protocol` (`plan.ts`, `structure-schema.ts`). `@libcon/structures` imports
  them for its definition schema; the duplicate plan-schema file and hand-written engine plan
  types are gone. The engine's `StructurePlan`, `StepPlan` and nested plan types are derived
  from the protocol schemas, and the command payloads now validate real plans in `start`,
  `proposeString`, `changeNext` and `proposeProcessChange`. Host plan checks keep their
  semantic rules (library-plan equality, duration scale, board budgets). The published
  `structure-plan.schema.json` keeps its URL and shape; its source is the protocol package.
- **Consumers.** Structures no longer re-exports the moved schemas or types; packages and the
  web app import them from `@libcon/protocol`.

## 2026-12-24 — flow commands are validated at the boundary

Additive for conforming peers, no version bump. No structure schema change.

- **Command payloads.** `flow-command.payload` is now the discriminated `Command` schema
  (`type` plus the command's fields) instead of an opaque record, and the public JSON Schema
  in `spec/protocol/schemas/message-body.schema.json` publishes it. A malformed command is
  rejected at the wire boundary and answered with `flow-refusal { reason: 'invalid' }` rather
  than reaching the engine. Structure plans carried in `start`, `proposeString`, `changeNext`
  and `proposeProcessChange` remain opaque objects until the plan schema moves into the
  protocol package.
- **MCP tools.** Bridge tool input schemas reuse the protocol command field schemas; tool
  names, descriptions and accepted inputs are unchanged.

## 2026-12-23 — a facilitator may recolour any note

Additive, no version bump (ADR 0041, amended).

- **Note recolour authority.** `colorNote { artifactId, noteId, ink }` (`contribute`) sets or
  clears the ink of any live note card when the sender is the card's author or holds
  `facilitate`; `null` still returns the card to its author's roster ink. The step and artifact
  kind (`notes`), writer refusal, `agents-excluded` and ink-range checks are unchanged, and a
  participant who does not hold `facilitate` is still refused `unknown-note` on somebody
  else's card. The web board shows an always-reachable colour control on every posted note and
  reply for its author and for facilitators.

## 2026-12-23 — one-tap prompt answers

Additive, no version bump (ADR 0056). No structure schema change: answers ride the existing
flow bodies and state.

- **Prompt answers.** `answerPrompt { target, answer }` (`contribute`) gives, changes or
  withdraws the sender's own one-tap answer on the running step instance's prompt card:
  `target` is `'step'` or `'zone:<id>'` (non-empty, at most 80 characters); `answer` is
  `'agree' | 'unsure' | 'disagree' | 'heart'` or `null` to withdraw. One answer per peer per
  target; a new answer replaces the old one and a repeated answer or empty withdrawal emits
  nothing. It follows `vote`/`postNote` authorisation (`contribute`, `agents-excluded`, gate
  and cohort refusals, `no-session`/`invalid` outside a running step). The answer is scoped
  to the step instance: string entry, step id, round and the sender's open cohort node. Event
  `promptAnswered { entry, stepId, round, nodeId?, target, peer, answer, counts, at }`; optional
  state list `promptAnswers: { entry, stepId, round, nodeId?, target, counts, answers }[]`,
  cleared when the step changes. The room sees `counts` only: redacted views, snapshots,
  exports and events keep the tallies and at most the viewer's own answer (others are
  `peer: ''`, `answer: null`), a rekey carries a person's answers to the new id, and a
  departure/kick drops them and lowers the count. `FlowView.promptAnswers` is
  `{ target, counts, mine }[]` for the current step; `FlowSession.answerPrompt` and
  `ResilientFlow.answerPrompt` wrap the command.
- **MCP and resources.** Bridge tool `answer_prompt { target, answer }` (`contribute`) sends
  the agent's own answer; `libcon://step` carries `promptAnswers` (counts and the agent's own
  answer).

## 2026-12-22 — process changes by consent and the range-of-tolerance figure

Additive, no version bump (ADR 0054; catalog §10 smaller notes). No structure schema change:
the process-change vocabulary rides the existing commands and events, and the figure is a web
view.

- **Process changes.** Any member or agent may `proposeProcessChange { kind, minutes?, text?,
  entry?, structure?, following? }` (`contribute`): `extend` the current step by 1–60 minutes,
  `skip` or `repeat` the current step, `next-structure` on a non-closing summary (composed
  exactly as `changeNext`), or `other` free text (1–600 characters) that applies nothing
  automatically. Only eligible humans answer `answerProcessChange { changeId, option: 'agree' |
  'not-yet' | 'object' | null }` (`contribute`; agents and non-eligible senders refused
  `invalid`, every answer public with its name). A change is agreed only when every eligible
  human's latest answer is `agree`; object/not-yet keeps the plan, silence never agrees and
  there is no countdown. An objection cast while its owner was eligible keeps blocking after
  removal or loss of `contribute` (ADR 0049 §11). Roster/capability commands re-tally open
  changes in the same command and apply any that are agreed there. On agreement the engine
  emits `processApplied { changeId, at, agreedBy }` attributed to the room's agreement and
  applies the structured change (timer change, skip leaving the whole step rather than a
  round or consent loop, repeat step, next structure, or nothing for `other`); if the effect
  cannot run yet, the answer is kept and `processBlocked { changeId, reason, detail, at }`
  surfaces why while the change stays open. `withdrawProcessChange { changeId }` lets the
  proposer withdraw (`not-owner` otherwise). Rekey carries `by`, answers and `agreedBy` to
  the new peer id. Open changes expire when the step or summary changes. Events:
  `processProposed`, `processAnswered`, `processBlocked`, `processWithdrawn`,
  `processApplied`; optional state list `processChanges`; `FlowView.processChanges` (with
  `blockedReason` and `canWithdraw` for an agent proposer's own question) and
  `FlowSession.proposeProcessChange` /
  `answerProcessChange` / `withdrawProcessChange`; the web renders a compact panel with the
  proposed change, its cost, answers by name and Agree / Not yet / Object. Direct facilitator
  timer, step and `changeNext` controls are unchanged.
- **MCP and exports.** Bridge tools `propose_process_change`, `process_change_status` and
  `withdraw_process_change`; there is no answer tool because agents never consent.
  `libcon://step` carries `processChanges`; `libcon://process` serves the open questions and
  trail. The Markdown export gains a "Process changes" section; the JSON event log records
  proposed, answered, applied, withdrawn and expired steps.
- **Range-of-tolerance figure.** On steps with a `choice` `consent: true`, the verdict board
  adds a "What can I live with?" disclosure opening an original token-coloured SVG figure
  (a small preference inside a larger tolerance, three overlapping tolerance regions and their
  overlap) with `role="img"`, an `aria-label` and the text alongside: object only when a
  proposal would harm the aim. Non-consent choices do not show it.

## 2026-12-22 — open-seat binding, self-contained consent and guest zones

Additive, no version bump (ADR 0055).

- **Seat binding.** An open-seat `roles` declaration may carry `sameAs: '<stepId>'` naming an
  earlier open-seat step of the same structure. When an open-seat step ends, `seatsClosed
  { stringIndex, stepId, seated }` is recorded (and copied into `OpenSeats.closed`; live
  `seated` is unchanged, departures clear only `seated`, rekeys remap both). `takeSeat` refuses
  anyone not in the referenced step's closed holders (`invalid`); leaving the referenced step
  (`advanceStep`/process skip through `sameAsSeatLeaveRefusal`) is refused while the later-bound
  seat is empty; `leaveSeat { peer }` by a facilitator is refused on steps declaring a
  `writer: 'role'` artifact (`invalid`). Plans and string files preserve `sameAs`;
  `structurePlanSchema` validates the same four `sameAs` rules; `closedSeatsOf(state,
  stringIndex, stepId)` reads the record, and `OpenSeatsView.only` carries the bound holders to
  the room ("Only <name> can sit here").
- **Guest zones.** `postNote` accepts an optional `zone` for a zoned notes artifact (must be a
  declared zone, honours capacity, stored on the card). `GuestAsk` exposes `zones`; the guest
  page offers a column picker with the zone prompt, shows each card's column label, and sends
  `zone` with `postNote`.
- **Structures.** `proposal-forming`, `picture-forming` and `focus-review` now carry their
  consent gate inside the structure (`choice consent` over the draft/plan with a `loop` back to
  the draft/sum-up step, max 3, versioned edits and author confirmation); the starter strings
  are one-structure strings. `proposal-forming`'s driver is versioned and read-only in its
  consent step (looping back to `driver-sentence`), and `driver-sentence` uses the
  `statement-builder` surface over prior slot dots while its driver card stays writable.
  `picture-forming`'s dimensions consent loops back to `dimensions`. `focus-review`'s sum-up
  seat binds to `self` with `roles.sameAs` and its reviewers step notes the guest read-back and
  room-title practice. The focus review is still documented as run only at the focus person's
  request.

## 2026-12-22 — proposal forming, picture forming and focus-person review

Additive, no version bump (catalog recommendations 9–10). No schema change: the three new
built-in structures compose declarations that already exist (`roles.pick: 'open'`,
`writer: 'role'`, `held`/`reveal`, `attachTo`, `zones`, `readOnly`, `choice consent`,
`votes` with `perSlot`, `option` `versioned`/`review`/`driver`/`rules`).

- **`proposal-forming`** (starter string `proposal-forming`: proposal-forming → consent-round):
  three-slot driver sentence (conditions → effect → relevance) with per-slot votes and a
  consent choice on the assembled sentence; a four-zone information board (`constraints`,
  `resources`, `other-information`, `open-questions`); held generative questions; held ideas
  attached to those questions; one to three open tuner seats whose seated holders alone write
  `proposals` (`writer: 'role'`, versioned, review/driver/rules), with the board carried
  read-only. The starter string carries `proposals` into `consent-round`.
- **`picture-forming`** (starter string `picture-forming`): held dimensions with a consent
  choice that the list is complete, held ideas attached to each dimension, and one or two open
  synthesiser seats whose seated holders alone write `proposals`; the starter string carries
  them into `consent-round`.
- **`focus-review`** (starter string `focus-review`, a sibling of Peer Appreciation): a single
  open focus-person seat writes `self-feedback` (did-well / could-improve, held and revealed at
  step end), reviewers write held `feedback` revealed together (guests may be invited to
  `feedback` on the `reviewers` step), the focus person takes the single open seat again to sum
  up last (`sum-up`) and draft improvement-plan `proposals`; both are role-scoped writes. The
  starter string carries `proposals` into `consent-round`.
- New structure ids appear in the catalog, plan summaries and per-structure playbooks; the
  design and facilitate skills describe the open-seat and role-writer boundaries, and the
  focus review is documented as run only at the focus person's request. No engine, protocol or
  wire changes.

## 2026-12-22 — agenda-driven circle meeting

Additive, no version bump (ADR 0053).

- **Topic cards.** A `notes` artifact may declare `topic: true`; its cards gain optional
  `outcome: 'report' | 'explore' | 'decide'` and `timeBoxMinutes: 1..120`, set by the card's
  author alone: `setTopicOutcome { artifactId, noteId, outcome }` and `setTopicTimeBox
  { artifactId, noteId, minutes }` (`contribute`, events `topicUpdated { artifact }`; others
  refused `unknown-note`, bad values `invalid`). Topic cards are versioned: a tag, box or text
  edit bumps `version` (the author's edit also sets `confirmedVersion`), so earlier votes stop
  counting. The fields carry across steps and appear in `ArtifactView`/`NoteCardView` and
  exports as meta.
- **Expansion rule.** `StructureDefinition`/`StructurePlan.expands?: { topics, consent,
  routes: { report, explore, decide }, defaultOutcome?, defaultMinutes?, minMinutes? }`;
  `notes.topic` and `artifactPlan.topic`; `StringStep.timeBoxMinutes?: 1..120` (also on the
  plan entry). Route structure plans are included by `plansFor`/`planForString` in the plan,
  string files and expanded strings. New engine `expansionTopicsOf` and `deriveExpansionProposal`
  derive agreed topics from `consentStateOf` (every eligible human agreed on the current
  version, no not-yet or object; silence agrees only under the room's lazy-consent rule with a
  passed deadline) in write order, one entry per topic with its text as invitation, its
  outcome route, and its time box raised to the route's `minMinutes` floor (1–120);
  objected/not-yet/unanswered topics are left out.
- **Proposal, consent and refusal.** On finishing an `expands` structure with a following
  entry, `finishStructure` appends `stringProposed` with a `StringProposal` (`kind:
  'agenda-expansion'`, `base`, `entryIndex`, `detail`). New command `answerExpansion
  { proposalId, option: 'agree' | 'not-yet' | 'object' | null }` (`contribute`, event
  `expansionAnswered { proposalId, peer, option, at }`) records each eligible human's answer;
  agents and non-eligible senders are refused `invalid`. Engine `expansionConsentOf` exposes
  the tally; `acceptProposal` accepts an expansion only on the matching non-closing summary
  with status `agreed` and recomputes the summary prompt; `rejectProposal` on an expansion
  removes it and returns to the agenda's first step, leaving the string unchanged.
  `nextStructure` and `changeNext` are refused while an expansion is open. A `timeBoxMinutes`
  entry scales its step durations to the box (minimum 30 s per step); `FlowView.timeBox` /
  `libcon://step` `timeBox: { minutes, remainingMs, overrun }` offers the room a choice on
  overrun and never auto-advances. `SessionState.plannedString` (also `plannedStringOf(state)`)
  keeps the string as planned before any expansion; `startNextRun` / `tickCadence` and reusable
  strings start from it. An expansion proposal is attributed to the expansion rule
  (`EXPANSION_RULE`), not to the facilitator who finished the structure, in the view and
  activity log; its `byName` is "the expansion rule".
- **Structures and templates.** New structures `check-in`, `admin`, `agenda`, `update-backlog`,
  `meeting-evaluation`, `read-back`, `checklist-review`, `metrics-review`, `progress-notes`,
  `agenda-labels` and a `side-boards` surface; the `agenda` expansion routes `report →
  read-back`, `explore → 1-2-4-all`, `decide → consent-round`. Starter strings `circle-meeting`
  and `tactical-meeting`; `TemplateEntry.prompt?` is preserved by `buildTemplate` and the
  builder. MCP adds `set_topic_outcome` and `set_topic_time_box`; the web topic queue shows and
  edits the author's meta (untagged cards show the agenda's default values), the mid-session
  proposal panel shows the expansion diff with agree/not-yet/object answers, and an overrun
  time box shows an offer to the group. There is no MCP tool for expansion consent: agents are
  never eligible to answer.

## 2026-12-22 — role-scoped writer, person cells and Selection Process

Additive, no version bump (ADR 0050).

- **Role-scoped writer.** `StepArtifact.writer` gains `'role'`: only the step's role holders
  may write the artifact — the group client of a rotate step, the spotlight client of a
  chosen step, the seated people of an open-seat step, or the derived holder of `pick:
  'derived'`. A `role` writer requires the step to declare `roles`. `hiddenFrom` gains
  `'role'`: the step's role holders cannot see or write it (the nominee steps aside for the
  room's consent; consent eligibility resolves the hidden derived holder from the step's
  `roles.from` latest values, so a loop keeps the right nominee out). The shared helper is
  `roleHoldersOf(state, step)`. `roles.seats` minimum drops from 3 to 1. Artifact
  declarations gain `readOnly?: true`: a carried artifact stays visible and inspectable but
  every write or choice on it is refused `invalid`, and the flag round-trips through plans,
  string files and summaries.
- **Person cells.** `gridColumnSchema.cell` gains `'person'`: the value is a human peer id
  from the room roster; `setCell` refuses agents, guests and non-members, and allows self.
  Grid views gain `people`, `writer` and `writable`; `tallyPersonColumn(grid, column, values)`
  counts a person column across rows with self-nomination flags; readable output names the
  person.
- **Derived roles.** `roles: { round: 1, pick: 'derived', from: { artifact, column, fallback? } }`
  computes the holder from the revealed values of a person column by the published rule
  (`SELECTION_RULE`): most nominations; a tie goes to a self-nominee among the tied; still
  tied, a deterministic lot seeded by room, string, artifact and column ids (including
  fallback ids; the step id is deliberately absent so every step of one selection picks the
  same person). Candidates are active humans (agents, guests, banned and departed members are
  dropped). The fallback grid supplies a row's first nomination when the primary grid (a
  change round) has none for that row; `setCell` remaps people-row keys and person cell values
  when a person's socket id changes. `derivedSelectionOf(state, step)` returns the counts,
  tie, holder, method and lot. `FlowView`, `libcon://step` and the web `SelectionPanel` show
  the rule, tally and holder (`selection`, `roleHolders`, omitted for agents on an
  `agents-excluded` step); there is no facilitator or agent pick.
- **Structure.** The library gains `selection-process` (28 min, our words; credited in
  `attribution` to SoFA *Many Voices One Song* CC BY-SA 3.0 and S3 *Role Selection* CC BY-SA
  4.0): role and term → qualifications (notes + consent choice) → held nominations grid
  (people rows, `own-row`, person Nominee + text Why) → read (qualifications and consent ride
  along visible and `readOnly`) → held change round (same columns) → frozen proposal shown →
  held consent hidden from the nominee with a `consent-unresolved` loop back to the change
  round → nominee answers last (`writer: 'role'`: accept / not yet / object, carried consent
  `readOnly`) with a `due` term commitment → result. The role card is `versioned: true`,
  written on the board in step 1, then carried `readOnly` into every later step and pinned at
  the top of the board; carried grids are frozen `readOnly` without a writer. The published
  selection rule uses plain words ("still tied: drawn by lot, and the screen says so").
- **Web and docs.** `grid-board` selects a person from the roster and shows who writes a
  restricted grid; `StepComposer`, `ArtifactPanels`, `GridBoard` and `VerdictBoard` show
  restricted artifacts read-only with copy naming the writer; `verdict-board` hides a consent
  choice from the role holder with "you step aside". The generated schemas and playbooks are
  refreshed; the design and facilitate skills describe selection as a building block and
  forbid an agent from proposing a person.

## 2026-12-22 — speaking-order companion

Additive, no version bump (ADR 0052).

- **Step declaration.** A structure step may declare `speakingOrder?: { noPass?: boolean,
  seconds?: number }` (seconds 5–3600), carried through the plan and string file; the room
  shows a pre-armed spoken round on that step.
- **State and events.** State gains an active `turn` and per-run `turnRounds`. The order is
  derived, never chosen: human members present only (agents, guests and invited-but-unclaimed
  members never enter), listed in admission order; each round starts after the previous
  round's starter in that order (or at the first human present when that starter is gone) and
  alternates direction. `turn` records `{ id, stringIndex, structureId, stepId, order, index,
  direction, starter, seconds?, turnEndsAt?, noPass, passes, startedAt }`; a completed
  `TurnRecord` adds `endedAt` and `ended: 'finished' | 'stopped'`. Events:
  `turnStarted { turn }`, `turnAdvanced { turn }`, `turnEnded { record }`. Joins append to
  the order, leaves remove the person, and a current speaker's departure hands the turn to
  the next unspoken person (or ends the round stopped); rekeys follow the person. Starting a
  new step, showing a summary or starting a new run ends/clears live rounds.
- **Commands.** `startTurnRound { seconds?: number | null, noPass?: boolean }` (`facilitate`;
  omitted seconds take the step's declaration, null clears), `endTurn {}` (the current
  speaker, or a facilitator only when the per-speaker timer has run out),
  `passTurn {}` (the current speaker, refused in a `noPass` round),
  `stopTurnRound {}` (`facilitate`) and `setTurnSeconds { seconds: number | null }`
  (`facilitate`). Refusals: `no-speakers`, `turn-active`, `no-turn`, `not-your-turn`,
  `turn-untimed`, `turn-not-silent`, `turn-no-pass` (and `invalid` for bad seconds).
- **Views, exports and tools.** `FlowView`, `libcon://step` and the step's plan include
  `speakingOrder` and the active `turn` (client-local `remainingMs` when timed);
  `libcon://turn` serves the active turn, the step declaration and completed rounds; the
  Markdown export lists each round's order, passes, seconds and outcome with no content.
  Bridge tools: `start_turn_round`, `end_turn`, `stop_turn_round`, `set_turn_seconds`; plain
  HTTP serves `/resources/turn`.

## 2026-12-22 — ledger governance: review dates, retired entries and board zones

Additive, no version bump (ADR 0051).

- **Side-board fields.** Board notes gain optional `review` (`YYYY-MM-DD`, compared in UTC),
  `reviewBy` (the peer/name who set it, like `statusBy`), `status: 'retired'` (beside
  `'addressed'`), `statusBy` and `rule: 'lazy-consent'`; `SideBoard.zones?` (1–12 `Zone`s)
  declares pipeline columns. Commands `setBoardReview { boardId, noteId, review, relayFor? }`
  (event `noteReviewed { artifact }`), `moveBoardNote { boardId, noteId, zone }` (`zone-full`
  or `invalid` refusals), `postBoardNote` accepts `review` but refuses `rule`, and
  `markBoardNote { boardId, noteId, status, relayFor? }` accepts `'addressed' | 'retired' |
  null`. Retire, restore and re-date are `contribute` group marks open to admitted humans;
  agents must relay a named person with `relayFor` (else `not-owner`), restoring into a full
  zone is `zone-full`, and a card carrying `rule` refuses any `markBoardNote` status change.
  Text, Keep and delete stay author-only.
- **Due for review.** `dueForReviewOf(state, now)` returns `{ boardId, noteId, review }[]` for
  kept, visible, non-retired keep-board notes at or past their review date. The host records
  them in state `dueReviews` via event `reviewsDue { entries }`, evaluated at a run start
  (`start` with a ledger, `startNextRun`) and on the state-host tick. `FlowView.dueForReview`,
  `libcon://progress` `dueForReview` (ids and dates) and `libcon://ledger` `dueForReview`
  expose them; the web side-boards sheet shows the section, a badge count and actions to set a
  new date or retire.
- **Ledger and preset.** `LedgerEntry` carries `review?`, `reviewBy?`, `status?: 'addressed' |
  'retired'`, `statusBy?`, `zone?` and `rule?` (attribution as `LedgerPerson`); `LedgerBoard`
  carries `zones?`; schema validation requires real calendar dates for `review`/`due` and entry
  zones declared by the board; `ledgerOf`/`seedLedger` round-trip the fields and retired
  entries stay in the ledger as record. `ledgerOf` exports `rule` only for consent decision
  cards or ledger-carried rule records. `GOVERNANCE_BOARD` / `SIDE_BOARD_PRESETS` add a
  "Governance backlog" keep-board preset with zones Driver → Requirement → Proposal → Decision
  → Review. `recordAgreedDecision` turns an agreed decision into board events with a review
  date, `reviewBy`, optional retirements, a cap check (`ledger-board-full` at 200 kept entries),
  `kept` only on keep boards, and acceptance of a removed `by` that still owns a record card;
  `recordDecisions { proposals, boardId? }` uses each newly agreed proposal card's own
  versioned `retires` list (from a notes artifact declaring `retires: true`) on the consent
  path (the only way to retire a rule card), preflights the batch cap and sets `reviewBy` on
  step decisions. `keepBoardNote` refuses unkeeping a decision card. MCP adds
  `set_board_review` and `move_board_note`, extends `post_board_note`/`mark_board_note`
  (including `onBehalfOf` relay), and `libcon://progress`/`libcon://ledger` include due
  entries; session Markdown tags entries `retired by X` / `review YYYY-MM-DD` / `review set by
  X`.

## 2026-12-22 — Consent Round v2 and the async consent gate rule

Additive, no version bump (ADR 0049).

- **Proposal versions and retires.** A notes artifact may declare `versioned`, `review`,
  `driver`, `rules: ['lazy-consent']` and `retires` (`retires` requires `versioned`).
  `Artifact` gains `version?` (absent means 1), `confirmedVersion?`, `driver?`, `retires?`
  (`{ boardId?, noteId }[]`) and `decision?: { proposal, version }`; `review?` and `rule?`
  apply to proposal cards too. `postNote` takes `review`, `driver`, `rule` and `retires` where
  declared; `editNote` takes `review`/`driver`/`rule` (`null` clears) and `retires`, and bumps
  `version` when the text, rule or retires list of a `versioned` card changes. Choice values store
  `{ choices: { [noteId]: { option, version, at } }, history: [...] }` (legacy maps read as
  version 1); a verdict on an older version stops counting while the old tally stays in the
  trail. A cast on a revisited consent step extends the newest record in `state.outputs`, so
  loop re-entry keeps earlier verdicts and history. Prior objectors come from the latest cast
  per owner/version; a pre-reveal change to agree or an edit with no objection no longer
  forces `awaiting`/confirmation, and an objection cast while its owner was eligible stays
  active if they later lose `contribute` or leave.
- **Two-sided resolution and commands.** `confirmProposal { artifactId, noteId, version? }`
  (`contribute`, relayable; the card's author only) → `proposalConfirmed { artifact }`. A
  proposal that met an objection is resolved only when every prior objector chose `agree` on
  the current version and the proposer confirmed it; a confirmed `defer` strategy settles it as
  deferred. `recordDecisions { proposals, boardId? }` (`facilitate`, idempotent; allowed only
  on a step that declares `recordDecisions` and only when no consent choice over those
  proposals is held or its gate is open) → kept board `artifactPosted` decisions through
  `recordAgreedDecision`, each using the proposal card's own versioned `retires` list (no
  `retires` command/MCP argument), with `decision` provenance and optional `review`/`rule`,
  plus step `decisions` notes. `finishStructure` records agreed decisions for a structure that
  declares recording. Steps may declare `loop: { while: 'consent-unresolved', proposals,
  questions?, resolve?, onlyUnresolved?, max? }` (published re-consent loop; `max` defaults to
  3, shown on the verdict board and in the playbook; state tracks `stepVisits`, and at the
  bound unresolved proposals stay unrecorded and the round continues to `decide`). Editing or
  deleting a recorded decision card is refused `invalid`.
- **Async consent gates and lazy consent.** A consent `choice` step with `async` or `cohort`
  tempo must use gate `silence: 'not-yet'`; the step, plan, expanded-string and tempo-override
  checks and `planForString` reject any other silence. A person who has not answered is shown
  as **no answer yet**, never as a `not-yet` verdict. An agreed decision carrying `rule:
  'lazy-consent'` (recorded by the engine or seeded from the ledger) is the room's rule; when
  a consent gate closes at its deadline under it, a `lazyConsented { record: { entry, stepId,
  artifactId, nodeId?, peers, versions, at } }` event is appended to state `lazyConsents` and
  those people count as consent for the captured proposal versions only. Readable/export
  output says so and groups each consent line once per step without held values; superseded
  lines always mark the old tally kept in the trail. Without the rule the gate stays open past
  its deadline and silence stays unanswered.
- **Consent Round v2.** The shipped `consent-round` (same id) now has steps `propose` (driver,
  review, rule, retires) → `clarify` → `reactions` (held) → `consent` (held) → `resolve`
  (amendment notes, strategy choice modify/shorter-term/measure/defer, confirmation) →
  `reconsent` (unresolved only, looping at most 3 passes) → `decide` (recorded decisions with
  review date). The verdict board shows versions, old tallies, no-answer and lazy-consent
  names, the loop bound, and an edit control for the proposer on versioned proposals; its
  view-model is `apps/web/src/lib/surfaces/verdict-view.ts`. An objection/awaiting card keeps
  tallies and the viewer's own answer from consolidated consent state after the first resolve
  pass. Old strings naming `consent-round` run the new steps; saved strings, expanded strings,
  builder drafts and saved sessions that override `rework` migrate it to `resolve` on read.
- **MCP and skills.** `post_note` accepts `review`, `driver`, `rule` and `retires`; `edit_note`
  is added (`contribute`, relayable; accepts `review`, `driver`, `rule`, `retires`); `choose` explains
  not-yet and no-answer; `confirm_proposal` and `record_decisions` are added; `record_decisions`
  has no `retires` argument; `libcon://step` carries `lazyConsentRule` and consent cards'
  `version`, `noAnswer`, `lazyConsent`, `superseded` and `confirmed`; `libcon://contract` choose
  inputs carry `consent` and `lazyConsentRule`. The Facilitate, Design and Steward skills, the
  headless Artifact page (all v2 phases with contributions for questions/replies, reactions,
  consent/reconsent versions, amendments/strategies, edits, confirmations and decisions), and
  the generated playbooks describe the new flow. `proposalConfirmed` is redacted like other
  artifact events, and guest read-backs filter choices to the proposal's current version.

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