# 61. Needs become criteria before proposals

Status: proposed (not implemented). Follows PRODUCT.md principle 8. Builds on ADR 0049 (consent
round), ADR 0051 (ledger governance), ADR 0036/0037 (async gates and personal links) and
ADR 0060 (need guesses).

## Context

Miki Kashtan's Convergent Facilitation turns a conflict into criteria. The facilitator
translates "each argument into a 'noncontroversial essence'". The group adopts those essences
as decision criteria before anyone writes a proposal. Proposals are then built to meet the
criteria.

In the Minnesota child-custody case, a deadlocked group produced a bill that passed 121–0 and
61–3. The practice reports this itself, and there was no control group.

Convergent Facilitation also criticises consent: "Consent looks for tolerance; integrating
dissent looks for creative ways to fulfill all needs." Its review phase "actively look[s] for
dissent".

Before joint meetings, the facilitator speaks with each party one to one. Nemawashi does the
same in East Asian organisations, but off the record, and it is criticised for fixing outcomes
in advance.

libcon's Consent Round starts with proposals, so objections arrive after the shape of the
answer is set. No structure asks the room what any proposal must honour.

## Decision

### 1. A criteria artifact and a recorded criteria board

- A `notes` artifact may declare `criteria: true`. Its cards are needs or criteria, stated
  without a strategy ("everyone can afford to attend", not "hold it online").
- Cards are `versioned` (ADR 0049).
- A consent `choice` over them (`of: <criteria>`) adopts each criterion separately. The tally
  rules are `consentStateOf`, so silence counts only under the room's frame (ADR 0058) and
  never while lazy consent is suspended (ADR 0059).
- A step may declare `recordCriteria: <artifact id>`, which works like `recordDecisions`.
  Agreed criteria are written once to a string-level `criteria` side board. The board's cards
  carry `decision` provenance, so their authors can no longer edit them (ADR 0051). With
  `keep: true` they carry through the room ledger to later runs and have review dates.

### 2. The Needs to Criteria structure

A new structure, `needs-to-criteria`. It is in our own words and adapted from Convergent
Facilitation. Kashtan is credited with a link to convergentfacilitation.org, and we make no
licence claim. Its steps:

1. **Sound.** Each person writes what matters to them about the topic. The step's `tempo` may
   be `async` with personal links (ADR 0037), so it can run before the meeting. Cards are
   `held` and revealed together at step end. This is a one-to-one sounding kept on the record:
   everything said ahead of time reaches the room, and no decision is taken ahead of time.
2. **Translate.** Each author turns their own cards into needs (`attachTo` their cards). A
   facilitator or agent may help only through a private need guess (ADR 0060). Nobody
   translates someone else's card in public.
3. **Merge.** Clustering is offered as a proposal (`cluster_artifacts`). Authors keep their own
   wording. A merged criterion is a new card that names its sources (D5).
4. **Adopt.** Held consent on each criterion: agree, not yet, or object. An objection here
   means "this need is real, but not ours to meet in this decision". Not yet returns the
   criterion to the Translate step.
5. **Record.** Adopted criteria go to the criteria board.

### 3. Criteria in the consent round

When the string's criteria board holds adopted criteria:

- The Consent Round's `propose` step shows them as prompt cards (ADR 0057). This is a read-only
  check: "Does your proposal meet each of these?"
- `object` and `not-yet` answers may name the criterion they say is unmet
  (`criterion?: noteId`). The verdict board groups objections by criterion. The `resolve`
  step's amendment shows which criteria the amendment addresses.
- The tally rule doesn't change. Naming a criterion helps with resolution but is not required.
  An objection that names no criterion still blocks.

### 4. Starter strings

- **Decide** becomes Needs to Criteria → Consent Round → Next Step.
- **Bring alignment** puts Needs to Criteria before its Consent Round.
- Circle meeting's agenda keeps `decide → consent-round` (ADR 0053). A topic author may choose
  a new `criteria` outcome, which routes to `needs-to-criteria` followed by `consent-round`.

## Consequences

- Decisions take longer: Needs to Criteria adds about 20–40 minutes, or one async gate. In
  return, objections arrive as needs the room has already adopted, not as surprises late in the
  process.
- Criteria persist in the ledger, so a recurring group doesn't re-argue its needs every run.
  Review dates keep them from hardening into rules nobody chose.
- Running the Sound step before the meeting gives the room what nemawashi aims for while
  avoiding its failure mode, because everything gathered reaches the room at the reveal.
- Agents can cluster as a proposal and offer private guesses. They never write, merge or adopt
  criteria. The facilitate skill says so.
- To test:
  - the `criteria` artifact and its validation;
  - per-criterion consent under the frame and suspension rules;
  - `recordCriteria` being idempotent and only recording agreed cards;
  - ledger carry and review;
  - criteria prompt cards on `propose`;
  - an objection that names a criterion, and one that doesn't, both still blocking;
  - verdict-board grouping;
  - the starter-string changes;
  - an async Sound step through personal links.
