# 58. The room agrees its frame at the start of every session

Status: accepted (implemented 2026-12-28). Follows PRODUCT.md principle 6.

## Context

Silence can count as consent only inside a decision frame the group agreed to first. The
sources all set the frame before silence can mean anything:

- Butler and Rothstein's Formal Consensus is adopted through a statement of purpose.
- *Many Voices One Song* §5.4: "Before we start talking about agenda items, we consent to the
  agenda."
- Sociocracy 3.0 *Prepare for Meetings* agrees each item's driver, outcome, process and time.
- Robert's Rules allows general consent only under an adopted rulebook.

The research note on Confucian group dialogue gives the failure case: a Taipei meeting where
the agenda was dropped and silence passed for consensus.

libcon does not do this today:

- The LS string is chosen by whoever holds `design`. `acceptProposal` needs that capability,
  and in practice it is the facilitator or host.
- Only the Circle meeting starter (1 of 21) has the room consent to its agenda (ADR 0053). That
  consent covers topics inside one entry, not the string.
- ADR 0054 lets the room change the plan once it is running. Nothing asks the room to adopt
  the plan in the first place.
- A lazy-consent rule is active whenever an agreed decision or ledger entry carries it
  (`lazyConsentRuleOf`, ADR 0049 §3). A rule agreed months ago in another run therefore turns
  silence into consent today, without the people present having adopted it.

## Decision

### 1. A frame step opens every session

`startSession` no longer starts the first string entry. It opens a built-in **frame step**
(`state.frame`, not a structure in the library, so no string can leave it out). The step shows:

- **The plan:** the LS string with each entry's structure, invitation and time. It is the same
  diff view the design-mode proposal panel already renders, against an empty base.
- **How we decide:** the room's decision rule. Every consent step needs each eligible human's
  answer. Optionally, a **lazy-consent clause** with its scope ("absent members may object
  within 24 h", or "silence at an async gate's deadline counts"). The clause is never preset:
  the frame proposer adds it, or the room carries it forward under §3.
- **Capacity:** the one-tap capacity question from ADR 0059. It sits on this step so that
  every session asks it, even a string with no check-in.

Each eligible human (`consentEligiblePeers`) answers **Agree / Not yet / Object** with
`answerFrame { option }`. The tally reuses the ADR 0054 rule
(`processChangeTallyOf` semantics):

- The frame is **agreed** only when every eligible human's latest answer is `agree`.
- Silence stays "No answer yet" and never agrees. There is no countdown and no lazy consent on
  the frame itself.
- An objection cast while its author was eligible keeps blocking after they leave or lose
  `contribute`.
- Agents and guests never answer for themselves. A person who isn't in our interface answers
  through relay (ADR 0037): `answerFrame` is relayable, a relayed answer is checked as if the
  person had sent it, records `relayedBy`, and the activity log says who relayed whose answer.
  The MCP bridge gets `frame_status` and `answer_frame { option, onBehalfOf }`, which needs
  `relay` and refuses without `onBehalfOf`.

Changing the frame on this step:

- `not-yet` shows a clarifying-questions line under the frame.
- `object` asks for an amendment. The proposer amends with a design-mode `propose_string` or
  `setFrameRule`. A new frame version clears every answer, as a new proposal version does in
  ADR 0049 §1.

The first entry starts only when the frame is agreed. The facilitator's direct controls do not
skip the frame step. They keep their delegated authority over a running plan (ADR 0054)
because the room agreed that plan.

### 2. Async and cadence rooms

- In an async or cohort room the frame step runs as an async gate with `silence: 'not-yet'`
  (ADR 0036), so the steward's one nudge applies to it.
- A cadence run (ADR 0048) opens with the frame again, prefilled with the planned string and
  last run's clause. One tap ("Same as last time") agrees it. Any change from the last run's
  frame is shown as a diff.

### 3. Lazy consent belongs to the session that agreed it

`lazyConsentRuleOf(state)` returns a rule only when both hold:

- An agreed decision or ledger entry carries it.
- The agreed frame of **this session** includes that clause.

A ledger rule from an earlier run is shown on the frame as an offer ("Last time you agreed:
…") and is not active until this session's frame agrees it. The export names the clause under
which anyone was counted (unchanged from ADR 0049).

### 4. Changing the frame mid-session

A change to the string still goes through ADR 0054 process changes. Adding, removing or
widening the lazy-consent clause is a new process-change kind, `frame-rule`. It applies only
when every eligible human agrees. Narrowing or dropping the clause applies at once on any one
member's request: removing a silence-counts rule protects people and never needs consent.

## Consequences

- Every session gains one step of a minute or two. The record of what the room agreed to is
  the cost, and the trail (D5) shows who adopted the plan.
- Starter strings no longer need their own agenda consent to be governed. Circle meeting keeps
  its topic-level agenda consent (ADR 0053), which decides what goes into the string, not
  whether the room runs it.
- A one-person room agrees its own frame. A room with no eligible human (agents only) cannot
  start, which matches ADR 0054.
- Existing ledger lazy-consent rules stop applying on their own. Groups see them offered on the
  next frame. This is a deliberate behaviour change; release notes must say so.
- To test:
  - The first entry does not start before agreement.
  - Silence or a single answer never agrees.
  - Object and not-yet block.
  - Amendment clears answers.
  - A carried ledger rule stays inactive until this frame includes it.
  - Narrowing is immediate, widening needs consent.
  - Cadence prefill.
  - The async frame gate.
  - The facilitate, design and steward skills and the generated playbooks describe the frame
    step.
