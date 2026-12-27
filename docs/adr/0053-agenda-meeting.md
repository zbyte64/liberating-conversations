# 53. Agenda-driven circle meeting

Partly superseded by ADR 0062: a member's expansion answer may arrive by relay.

## Context

The sociocracy study (`research/catalog/sociocracy.md` §10, rec. 3) names the main structural
gap left in libcon: an LS string runs a fixed sequence chosen in advance, while a circle
meeting's middle is "one structure per consented agenda item". The room already has a topic
queue, `choice consent`, held ballots, side boards and design-mode proposals; what is missing
is the bridge between a consented agenda and the structures that follow it.

Two constraints shape the answer. First, D4: the facilitator holds process, never content, so
the mapping from a topic to its structure must be a **published rule** the engine derives from
the cards, not a facilitator's choice. Second, the expansion must be **visible and refusable**
before it changes the running string: an item that a member objects to, or that got no answer,
must not silently run. A time box that expires must likewise be an offer to the group, never an
automatic advance.

The `tactical meeting` starter has no new engine behaviour: it is an operational arc built from
the same primitives (checklist grid, score survey, notes, topic queue, joinable commitments).

## Decision

### 1. Topic cards carry an outcome tag and a time box

A `notes` artifact may declare `topic: true`. For its cards only, the card's **author** may set:

- `outcome: 'report' | 'explore' | 'decide' | null` — command `setTopicOutcome
  { artifactId, noteId, outcome }` (`contribute`), event `topicUpdated { artifact }`;
- `timeBoxMinutes: 1..120 | null` — command `setTopicTimeBox { artifactId, noteId, minutes }`
  (`contribute`), event `topicUpdated { artifact }`.

Both are refused for anyone but the card's author (`unknown-note`, as with the other own-card
gestures; a facilitator has no special right). Bad values are refused `invalid`. Topic cards are
`versioned: true`: changing the outcome, time box or text bumps the card's version (the author's
own edit also confirms that version), so every vote cast on the old version stops counting
(ADR 0049). The fields travel with the card across carries and into exports. `ArtifactView`,
`NoteCardView`, `BoardCard`, `FlowView` and the topic queue show the meta line
("Explore · 12 min"); untagged cards show the agenda's default outcome and time box; the
author's own card gets an outcome select and a minutes input in the queue. Topic commands are
also MCP tools `set_topic_outcome` and `set_topic_time_box`.

### 2. A published expansion rule on the agenda structure

A structure definition (and its plan) may carry `expands?: { topics, consent, routes,
defaultOutcome?, defaultMinutes?, minMinutes? }`:

- `topics` names a `topic` notes artifact; `consent` names a `choice` artifact with
  `consent: true` and `of: topics`;
- `routes` maps each outcome to a structure id: in the shipped `agenda` structure,
  `report → read-back`, `explore → 1-2-4-all`, `decide → consent-round`;
- `defaultOutcome` (default `explore`) and `defaultMinutes` (default `5`) cover an untagged card;
  `minMinutes?: { report?, explore?, decide? }` raises a topic's box to a floor for its route
  (the shipped agenda asks at least 5 / 10 / 15 minutes). The topic queue shows the defaulted
  values on untagged cards.

`plansFor` / `planForString` include the route structures' plans in `LsStringPlan.structures`
(and in string files and expanded strings), so the engine needs no library. New engine helper
`packages/engine/src/agenda.ts` derives the expansion deterministically:

1. Gather the live cards of `topics` written in this string entry, newest copy per card, in
   **write order** (`noteId` sequence), never a facilitator's order.
2. A card's status comes from `consentStateOf` (the rule shared with consent and role
   selection): **agreed** only when every eligible human agreed on the card's current version and
   nobody chose `not-yet` or `object`; lazy consent counts only when the room already agreed a
   lazy-consent rule and the proposal's deadline has passed. Silence, one answer or an agent's
   opinion never agrees a topic. Not-yet, objected, deferred, awaiting, waiting and unanswered
   cards are left out and counted in the proposal's `detail`.
3. Each agreed card becomes one `StringEntry`: `structureId = routes[outcome]`, `invitation =
   the card text` (trimmed, clamped to the 600-character invitation limit), `timeBoxMinutes =
   max(card's time box or default, minMinutes[outcome] or 0)` (clamped to 1–120),
   `run: 'full'`, `carryOver: []`. If the entry that originally follows the agenda had
   carry-overs, they move onto the first inserted item (the only item still adjacent to the
   agenda) and are removed from the original next entry; the detail line says so.

The shipped `agenda` structure has three steps: propose topics (topic queue with author-only
outcome/time box), clarify (questions attached to topics; the loop's return point for a not-yet)
and consent (existing `choice consent` over every topic card, looping back while unresolved).
A string entry may also carry `timeBoxMinutes` directly (1–120). At run time the engine scales
that entry's step durations proportionally so their total is approximately the box, each step
at least 30 seconds; the scaled duration seeds the timer and `startTimer` resets. The entry's
`FlowView.timeBox = { minutes, remainingMs, overrun }` carries the box to the UI (ticking
locally between flow events); when the box has run out the room is offered the choice to keep
going, shorten another item or move this one — the engine never advances by itself.

### 3. Visible, refusable proposal using the design-mode machinery

When the expansion's structure finishes on a summary screen that has a following entry,
`finishStructure` appends a `stringProposed` event carrying a `StringProposal` with
`kind: 'agenda-expansion'`, `base` (the string before), `entryIndex`, `detail` (how many
agreed/objected/unanswered topics) and the proposed string with the items inserted after the
agenda entry. No accepted topic that routes to a carried plan is dropped; the `detail` names
any missing route. No proposal is made when no topic is agreed or the agenda is the last entry.

The room sees this in the existing proposal panel (now rendered mid-session on the summary
screen): the diff against `base`, the detail line, the room's consent tally, **Agree** / **Not
yet** / **Object** buttons and **Run this agenda** / **Return to agenda**. The expansion is a
consent question of its own, reusing the same eligibility and lazy-consent rules as `choice
consent`: each eligible human answers agree / not-yet / object (or clears it) with
`answerExpansion { proposalId, option }` (`contribute`, event `expansionAnswered`; agents are
refused `invalid` and non-eligible senders too). The command has no MCP tool because agents can
never consent. Silence only counts under the room's agreed lazy-consent rule with a passed
proposal `deadlineAt`; an object or not-yet blocks, and the summary's **Next** and **Change
what comes next** are disabled while the proposal is open.

- `acceptProposal` accepts an `agenda-expansion` only while the session is on the matching,
  non-closing summary and the room's `expansionConsentOf` status is `agreed`; it re-derives the
  expansion from the latest cards, replaces the string and recomputes the summary prompt for the
  new next structure. Other proposals still only accept before the session starts.
- `rejectProposal` on an `agenda-expansion` removes the proposal and returns the room to the
  first step of the agenda entry that produced it (`reopenExpansionSourceEvents`) so the room can revise
  topics and consent again; the string itself is unchanged. Other proposals still reject in
  place.

Nothing changes before the room's consent and acceptance: the expansion is never a facilitator's
silent choice. The session keeps the planned string (`state.plannedString`, written at
`sessionStarted`); the next cadence run (`startNextRun` / `tickCadence`) and any reusable string
saved from the session start from that planned string, not from the accepted expansion
(`plannedStringOf(state)`).

### 4. Meeting structures and starter strings

New shipped structures (our own words; adapted ones credit S3 CC BY-SA 4.0 and *Many Voices One
Song* CC BY-SA 3.0 in `attribution`; the tactical-meeting pieces are our own operational
structures, carry our own attribution and make no licence claim):

- `check-in` — one short card per person, no replies (MVOS §5.1.1);
- `admin` — logistics notes (attendance, duration, minutes approved, information, next date;
  MVOS §5.1.2);
- `agenda` — topic cards with outcome/time box → clarify → `choice consent` over the whole
  agenda; declares the expansion rule above;
- `update-backlog` — a `side-boards` surface step that opens the Parking lot / Decisions boards
  (MVOS §5.2.4);
- `meeting-evaluation` — closing round in three `template-board` zones: More of / Less of /
  Keep doing;
- `read-back` — report item: read-back and short notes/questions, no decision;
- `checklist-review` — people × recurring-action `grid`, `own-row`;
- `metrics-review` — two-step score survey: answer, then read the spread;
- `progress-notes` — only progress since last time;
- `agenda-labels` — a short-label topic queue for a tactical agenda.

Two starter strings in `packages/structures/src/templates.ts`:

- **Circle meeting**: Check-in → ADMIN → Agenda (topic queue + tags + clarify + consent, then
  the per-item expansion) → Update backlog (side boards) → Meeting evaluation. Adapted from S3
  *Governance Meeting* / *Prepare For Meetings* CC BY-SA 4.0 and *Many Voices One Song* ch. 5
  CC BY-SA 3.0. Its side boards are `keep: true`, so kept items and open commitments wait for
  the next run.
- **Tactical meeting**: Check-in → Checklist review → Metrics review → Progress notes → Agenda
  labels → Next Step (triage; its commitments are joinable) → Check-in as closing round. No
  governance decisions.

`TemplateEntry` gains an optional `prompt` override (kept by `buildTemplate` and the builder)
for the tactical triage step. The web gains a `side-boards` surface component; the design and
facilitate skills explain the agenda expansion, the author-only topic fields, and the rule that
an agent never routes, reorders or re-times agenda items by judgement.

## Consequences

- All schema additions are optional (`notes.topic`, `expands`, `StringStep.timeBoxMinutes`,
  artifact `outcome`/`timeBoxMinutes`, proposal `kind`/`base`/`entryIndex`/`detail`); existing
  strings and sessions behave unchanged. The existing golden session export is unaffected
  because its notes carry no topic metadata and its string has no expansion.
- An expansion rewrites the running string in place (the entries the room did not reach yet
  shift right). The accepted string and the proposal's `base` are both in the JSON export
  (through the event log and snapshot); the Markdown export shows only the string that ran.
  An expansion at the closing summary is not offered; a meeting's agenda is expected in the
  string's middle. `state.plannedString` keeps the reusable planned string.
- Overrunning an item's time box never moves the room; the group decides whether to continue,
  shorten or move the item. Easiest follow-up if a group wants binding limits: a consent gate on
  the item, not an automatic advance.
- Tests cover the author-only topic commands and refusals, topic versioning and re-consent,
  carried metadata, the deterministic expansion (write order, consent status from
  `consentStateOf`, `minMinutes` floors, time box duration, carry-over moving), expansion
  consent and refusal, blocking Next/Change next, keeping route plans, objecting and accepting
  the proposal, the next cadence run from the planned string, the starter strings and their
  route plans, string-file / expanded / session-export round trips, the MCP topic tools, and
  the builder prompt preservation.
