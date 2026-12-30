# 49. Consent Round v2, proposal versions and the async consent gate rule

## Context

The shipped Consent Round was propose → consent → rework. Compared with the sociocratic
sources it lacked clarifying questions, quick reactions, a term or review date, a way to amend
a proposal and consent again, and any rule for silence in an async gate. The catalog's
recommendation 1 and 5 ask for these, adapted democratically: the group decides, never a
facilitator or agent; silence never counts as consent unless the group itself agreed to that
rule; the visible record keeps what was cast before an amendment (D5).

## Decision

### 1. Proposal versions and the trail

`Artifact` gains `version?: number` on proposal note cards (absent means 1), plus
`confirmedVersion?: number`, `review?: 'YYYY-MM-DD'`, `driver?: string`,
`rule?: 'lazy-consent'`, `retires?: { boardId?, noteId }[]` and
`decision?: { proposal, version }` for a recorded decision. `notes` artifact declarations may
opt into `versioned`, `review`, `driver`, `rules` and `retires` (`retires` requires
`versioned`). `postNote` accepts `review`, `driver`, `rule` and `retires` when declared;
`editNote` accepts `review`/`driver`/`rule` (null clears) and `retires` and, on a `versioned`
notes artifact, **an edit that changes the text, rule or retires list increments `version`**. A
carried card keeps all of these fields. A loop that revisits a consent step starts its cast
from the newest record for the same entry, step, artifact and owner, so earlier verdicts and
the trail are never wiped by the first new cast.

A consent `choice` value is stored as `{ choices: { [noteId]: { option, version, at } },
history: [{ noteId, option, version, at }] }` (the legacy `{ [noteId]: option }` map still
reads as version 1). Each cast is stamped with the target card's current version and appended
to `history`. The published rule (`packages/engine/src/consent.ts`):

- a person's current verdict is their latest record for the card at the card's current
  version; a verdict on an older version no longer counts;
- `object` blocks; `not-yet` asks to be heard and sends the proposal back to questions;
- a proposal is **agreed** only when every eligible person (a non-agent, non-guest member
  holding `contribute`) has `agree` on the current version, or is counted by the room's lazy
  consent; unanswered stays "no answer yet" and is never agreed;
- prior objectors are owners whose latest cast on any version is `object` (a private change to
  `agree` before the reveal is not an objection; an amendment with no objection does not need
  confirmation). A proposal with a prior objector is **awaiting** until every prior objector
  has `agree` on the current version **and** the proposer has confirmed that version
  (`confirmProposal`), the two-sided check; a confirmed `defer` strategy settles an objection
  by deferring the proposal. A cast made while its owner was eligible keeps the objection
  active even if they later lose `contribute` or leave the roster, so one person cannot turn
  an objected proposal into an agreed one by changing the roster;
- earlier versions' tallies remain in the trail and are shown by the verdict board and the
  readable export.

`confirmProposal { artifactId, noteId, version? }` (`contribute`, relayable) is accepted only
from the card's author (or relayed on their behalf); a version mismatch is refused `invalid`
and another sender `not-owner`.

### 2. Consent Round v2 (same structure id)

`consent-round` is replaced in place (same id, so saved strings keep resolving to it;
existing saved sessions keep the plan they started with). Steps:

1. `propose` — proposals with `We propose that `, optional driver line, optional review date,
   and an optional `lazy-consent` rule tag;
2. `clarify` — questions attached to proposals; the proposal's author answers with a reply;
3. `reactions` — held reactions attached to proposals, revealed together;
4. `consent` — held `choice consent` (agree / not yet / object) with `reveal: step-end`;
5. `resolve` — amendments attached to proposals with a `strategy` choice (`modify`,
   `shorter-term`, `measure`, `defer`); the unheld verdict lets the objector clear; the
   proposer edits and confirms;
6. `reconsent` — held consent again on **only** amended/objected proposals;
7. `decide` — agreed proposals recorded as decisions, with their review date.

A step may declare `loop: { while: 'consent-unresolved', proposals, questions?, resolve?,
onlyUnresolved?, max? }`. `max` defaults to 3 and is published in the structure plan, shown
on the verdict board, and stated in the playbook. State tracks `stepVisits` (how many times
each step has started in an entry), and on leaving a looping step the engine reads the
published consent state (never a facilitator's judgement): any `clarify` goes back to
`questions`; any `objected` or `awaiting` goes back to `resolve`; otherwise forward — unless
the step has reached `max` passes, when it continues forward to `decide` with unresolved
proposals left unrecorded. A step with `onlyUnresolved` carries only proposals that still need
the loop (objected, clarify, awaiting, or an amended/once-objected proposal still waiting for
answers). `consent` and `reconsent` declare it; a `not-yet` there returns to clarifying
questions, a new objection returns to resolve.

A pass that changed nothing does not loop again: when a loop returns to a step, the engine
keeps a hash of every proposal's version, status and answers on that step's visit, and a later
loop does not return there while the hash is unchanged. Both loops share it, so the room is not
sent round clarify, reactions and consent again with nothing new to hear. `resolve` and
`reconsent` declare `skipWhenSettled: proposals`: when no proposal is objected, asking to be
heard, awaiting a confirmation or waiting for re-consent, the engine goes past them to
`decide`. The skip is named once it happened, never in the advance preview, since it turns on
answers held until the consent step ends.

A step may declare `recordDecisions: <proposals artifact id>`. When it starts, the engine
records every agreed proposal once (deterministic note id `decision-<noteId>-v<version>`):
onto the string's `decisions` side board through `recordAgreedDecision` (ADR 0051) when the
string has that board, and always into the step's `decisions` notes artifact. A decision
carries `review`, `rule` and `decision: { proposal, version }`; it is never written for a
proposal that did not reach consent. `finishStructure` also records agreed proposals for a
structure that declares `recordDecisions`, so finishing early cannot drop a decision the
group already made. `recordDecisions { proposals, boardId? }` (`facilitate`) does the same on
demand and is idempotent, but is allowed **only on a step that declares recording** and only
when no consent choice over those proposals is still held or gate-open (so a pre-reveal
snapshot cannot be frozen as a decision). Retirement targets come only from the consented
proposal card's versioned `retires` list: `decisionEventsFor` passes each new agreed card's
`retires` to `recordAgreedDecision`, so `statusBy` is that decision's author; there is no
`retires` argument on the command or MCP tool. A recorded decision (`Artifact.decision`) is
the group's record: its author can no longer edit or delete the board card, like a ledger
entry or a kept decision.

### 3. Async consent gates and lazy consent

A step with a consent `choice` artifact running `async` or `cohort` tempo **must** set gate
`silence: 'not-yet'`. The rule is validated in the structure step schema, the plan schema, the
string-expansion and tempo-override checks, and `planForString`, so no async/cohort consent
step can silently abstain. The UI names a person who has not answered **"No answer yet"** and
never displays or records them as a `not-yet` verdict.

Lazy consent is only an agreement the group itself consented to. An agreed proposal may carry
`rule: 'lazy-consent'`; recorded as a decision (or carried through the room ledger with that
rule) it is active while live and not `retired`. A bare board note with the flag is **not**
active; only a recorded decision or a ledger-seeded entry (`decision` or `ledger` provenance)
is. When the rule is active and a consent gate reaches its deadline, eligible people with no
answer count as consent **for that step and the proposal versions captured at the gate close**
(event `lazyConsented`, state `lazyConsents`). Their silence is recorded separately, never as
a personal `agree` and never as `not-yet`; the export says who was counted and under which
rule. Without the rule, gate `silence: 'not-yet'` keeps the gate open past its deadline until
the quorum is met, and unanswered stays unanswered.

## Consequences
 
- Existing strings naming `consent-round` run the new steps. Saved strings, builder drafts,
  expanded strings and saved sessions that still carry an entry tempo override for the removed
  `rework` step migrate it to `resolve` on read (and replace an old stored Consent Round plan
  with the current one, so the override lands on a real step). A string that overrides some
  other unknown step is still refused. Saved sessions otherwise keep the plan they started
  with.
- Old choice artifact values remain readable (legacy map = version 1). Old proposals without
  `version` are version 1. A legacy consent choice that does not match every eligible human's
  answer now reads `waiting`, not `agreed`.
- Exports show each consent tally, superseded tally, no-answer and lazy-consent line once per
  step (not once per person), always mark superseded tallies as kept in the trail, and read
  consent state without held values so an edit during a sealed ballot cannot leak sealed votes
  as a superseded tally. Guest read-backs filter choices to the proposal's current version.
  `proposalConfirmed` events are redacted like other artifact events.
- The headless Artifact page implements every Consent Round v2 phase (`propose`, `clarify`,
  `reactions`, `consent`, `resolve`, `reconsent`, `decide`) with the storage keys and
  `round` fields documented in the Steward reference; the MCP bridge also exposes
  `edit_note` (relayable) so the steward can relay the proposer's amendment.
- The engine stays structure-agnostic: versions, the two-sided check, the loop and lazy
  consent read only declared artifacts (`consent: true`, `of`, `attachTo`, `loop`,
  `recordDecisions`) and the room's decision/ledger notes.
- Tests cover proposal versions and the trail, the two-sided resolution, the re-consent loop
  and not-yet routing, the async silence validation, lazy consent at the deadline (with and
  without the rule), the verdict-board view-model, and the headless MCP simulation updated to
  the new steps. The MCP bridge gains `confirm_proposal` and `record_decisions`; the
  Facilitate/Design/Steward skills and the generated playbooks describe the new flow.
