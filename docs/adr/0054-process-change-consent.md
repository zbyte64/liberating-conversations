# 54. Process changes by consent and the range-of-tolerance figure

Partly superseded by ADR 0062: a member's process-change answer may arrive by relay.

Proposed new kinds:

- `replies-off` and `return-note` (ADR 0064);
- `remove-member`, `renew-removal` and `lift-removal`, which are room-scoped and exclude the
  person concerned (ADR 0065);
- `rebind-seat` (ADR 0069).

## Context

The sociocracy study (`research/catalog/sociocracy.md` §10) names two smaller gaps left after
the agenda and Consent Round work. The first is process changes: an LS string runs a fixed plan,
and a facilitator can extend a timer, advance a step or change the next structure directly. When
the group itself wants to bend the plan (more time on this step, skip it, repeat it, another
structure next, or some other process agreement), that should be a consent question, not a
facilitator's silent decision. The second is the range-of-tolerance idea behind consent: a
person's preference is a small region inside the larger region they can live with; a group's
tolerance regions overlap in what they can all accept. Consent asks for that larger region, and
an objection belongs only to a proposal that would harm the aim.

Two boundaries shape the answer. D4: the facilitator holds process and never content, and an
agent's proposal is still only a proposal. Silence never agrees: a process change applies only
when every eligible human has answered agree, with no default-accept countdown. And the
figure is a functional diagram in our own drawing, never a copy of the MVOS book diagram, and
follows DESIGN.md: tokens only, no brand hue, amber reserved for "now".

## Decision

### 1. Process changes: commands, answers and application

State gains an optional `processChanges: ProcessChange[]` trail (absent on states that never
proposed one, so existing snapshots and the golden export are unchanged). Each record carries
`id` (`proc-<seq>`), `by`, `at`, `kind`, `where` (`step` or `summary`), the scope it was asked
on (`stringIndex`, `structureId`, `stepId?`, `stepIndex?`, `round?`), its structured fields
(`minutes?`, `text?`, `entry?`, `structure?`, `following?`), `status`
(`open | applied | withdrawn | expired`), `answers: { peer, option, at }[]`, and when it ended
`appliedAt`, `appliedBy: 'room-agreement'`, `agreedBy`, `withdrawnAt` or `expiredAt`.

Commands (all `contribute`, so any member or agent may ask):

| Command | Effect |
|---|---|
| `proposeProcessChange { kind, minutes?, text?, entry?, structure?, following? }` | Proposes a change for the current step (or the showing summary for `next-structure`). Kinds: `extend` the current step by 1–60 minutes; `skip` the current step; `repeat` the current step; `next-structure` on a non-closing summary, validated and composed exactly as `changeNext` (same `entry`/`structure`/`following` shape); `other` free text (1–600 characters) that applies nothing automatically. Refused `invalid` outside the matching state (no running step, closing summary, bad minutes/text, an unextendable/non-timed step, a cohort span for `repeat`) and with `changeNext`'s own refusals for `next-structure`. |
| `answerProcessChange { changeId, option }` | One eligible human (`consentEligiblePeers`: not an agent, guest or banned member; holds `contribute`) answers `agree`, `not-yet` or `object`; `null` clears their answer. Agents and non-eligible senders are refused `invalid`. Nothing is hidden: every answer is visible with its name. An objection cast while its owner was eligible keeps blocking after the objector is removed or loses `contribute` (the same rule as ADR 0049 §11). |
| `withdrawProcessChange { changeId }` | Only the proposer (`not-owner` otherwise) may withdraw an open change; the plan is unchanged. |

Events: `processProposed { change }`, `processAnswered { changeId, peer, option, at }`,
`processWithdrawn { changeId, at }`, `processApplied { changeId, at, agreedBy }` and
`processBlocked { changeId, reason, detail, at }`. None has a deadline or lazy-consent rule.
The published tally (`processChangeTallyOf`) is `agreed` only when at least one eligible human
exists and every eligible human's latest answer is `agree`; an eligible-or-removed objector's
`object` or an eligible `not-yet` wins over agreement; silence stays `unanswered`/`waiting`
and never agrees. When an answer makes the tally `agreed`, the same command emits
`processApplied` (attributed to the room's agreement, `agreedBy` names all eligible humans)
and then the engine effect for the structured kind. If that effect cannot run yet (for
example an unseated stations step or a reserved open seat), the answer is still kept and a
`processBlocked` event records the reason on the open change; nothing is applied, the change
stays open, and a later answer or roster change retries it. Roster and capability changes
(`admit`, `inviteMember`, `inviteGuest`, `grant`, `revoke`, `kick`) re-tally open changes in
the same command and apply any that are agreed there, so an "agreed but open" state is
unreachable; a rekey (`identityChanged`) carries `by`, `answers[].peer` and `agreedBy` to the
new peer id.

- `extend` emits `timerChanged`, extending the running or paused step timer by the requested
  minutes (or starting an extended timer if the timer was stopped mid-question).
- `skip` closes an open gate and leaves the whole current step: it does not take another
  round (`transitionFromStep` runs with `skipWholeStep`) and does not return through the
  consent loop; the next step starts, or on the last step the structure finishes instead. It
  honours `sameAsSeatLeaveRefusal` (ADR 0055) before leaving.
- `repeat` emits a fresh `stepStarted` (`from: 'repeat'`) for the same step, keeping the work
  already collected and starting a fresh timer/round 1; refused inside a cohort span.
- `next-structure` applies `changeNext`, so the summary prompt and string change exactly as a
  facilitator's direct change would.
- `other` emits no effect events; the applied record is the room's agreement.

A process change expires when the step (or summary) it was asked on changes: the reducer marks
open changes expired on `stepStarted`, `summarized`, `nextChanged`, and accepted/rejected
proposals; a new run clears them. Direct facilitator controls (`extendTimer`, `skipTimer`,
`advanceStep`, `nextStructure`, `changeNext`) stay as they are: the facilitator already holds
delegated process authority, so the consent check is the preferred path when the group asks for
a change beyond the plan, not a lock on the console.

### 2. Web panel and view

`FlowView.processChanges` lists the open changes for the running step or summary, newest
first: kind, proposer (with agent badge), one-line label and cost, the answers so far by option
as names (`agree`, `notYet`, `objects`, `noAnswer`; never hidden ballots), the viewer's own
answer, a `blockedReason` when an agreement cannot apply yet, and whether this viewer may
answer or withdraw (an agent proposer may withdraw their own question; agents never answer).
`FlowSession.proposeProcessChange`, `answerProcessChange` and `withdrawProcessChange` wrap the
commands (a `next-structure` proposal is built with `changeNextCommand` from the room's
state). `FlowPanels` renders a compact `ProcessChangePanel`: the label, cost, a one-line status
(with the blocked reason when present), answers so far with names, outline Agree / Not yet /
Object buttons that invert when pressed, Withdraw for the proposer, an agent note that only
people answer, and a small disclosure to ask for a change. The disclosure offers only the
kinds the engine will accept on this view (`processChangeOptionsFor`): extend only on a sync,
extendable step with a timer; repeat outside a cohort; next-structure only on a
non-closing summary with no open agenda expansion; `other` while a session runs. Everyone sees
the question and the plan stays until every eligible human agrees.

### 3. Range-of-tolerance figure on consent steps

`VerdictBoard` gains a disclosure labelled "What can I live with?" when the step has a
`choice` artifact with `consent: true` (the view-model exposes `rangeOfTolerance`, `null` for
non-consent choices). It opens `RangeOfTolerance.svelte`: a small SVG drawn in our own hands —
three people's tolerance ellipses overlapping, each with a smaller preference circle inside,
and the overlap marked "Where we can agree", with labels "What I'd choose", "What I can live
with" and "Where we can agree". The SVG uses `currentColor` and the neutral sheet/field tokens
only (no brand hue, no amber), has `role="img"` with an `aria-label` plus a `<title>`, and the
same meaning is written alongside in the caption: a preference sits inside tolerance,
tolerance regions overlap where the group can agree, and object only when a proposal would
harm the aim.

### 4. MCP, exports and skills

The MCP bridge adds `propose_process_change { kind, minutes?, text?, structureId? }`,
`process_change_status { changeId? }` and `withdraw_process_change { changeId }`. Agents may
propose and read; there is deliberately no tool for answering a process change because agents
are never eligible to consent. `libcon://step` includes `processChanges`, and a new
`libcon://process` resource serves the open questions plus the trail with names and statuses.
The Markdown export gains a "Process changes" section (proposed by, answers by name, blocked
reason when open, and applied by the room's agreement / withdrawn / expired); the JSON event
log already records every proposed, answered, blocked, applied, withdrawn and expired step.
The activity log records the proposal, answers, withdrawal, blocked reason and the room-agreed
application; the effect events that follow `processApplied` (the step move, summary or next
structure change) are credited to `room-agreement`, never to the last person who answered.

`libcon-facilitate`'s heuristic now names `propose_process_change` and
`process_change_status` instead of `ask_group` (plain chat) for process changes, and explains
that the agent never answers, that one objection or not-yet keeps the plan, and that the
facilitator's direct controls remain for delegated process authority but the room's consent
check is the preferred path when the group asks to change the plan.

## Consequences

- Process changes are additive commands and events on the existing `flow-command`/`flow-event`
  bodies; a peer that ignores them still runs the plan. No structure schema changes: the rules
  read only the running state and the `changeNext` validation already in place.
- A change proposed by an agent is only a question: every eligible human must agree and any
  objection or not-yet keeps the plan; silence never agrees and there is no countdown. An
  agent's own proposal still waits for the room's answer.
- `other` deliberately changes nothing in the engine; it records that the room agreed to a
  process statement so people can act on it, without minting a hidden command.
- The range-of-tolerance figure adds no state and no wire field; it is a view on consent
  choices and can be omitted without changing the consent tally rules. Its wording is our own
  and its drawing is original.
- Tests cover each kind's application and refusals, the all-eligible-humans rule with
  object/not-yet/silence, an objection staying blocking after removal, a kick or revocation
  completing agreement in the same command, rekey remapping, withdrawal, expiry on step and
  summary changes, skip leaving the whole multi-round or looping step, an effect that cannot
  run keeping the answer and the change open with the reason, activity attribution to the
  room, the view-model names/cost/options, the MCP tools and resource with no answer tool, the
  Markdown trail and the range-of-tolerance disclosure appearing on consent choices only.
