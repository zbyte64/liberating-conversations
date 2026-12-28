# 59. Capacity before consent: a needs check-in that offers the room async time

Status: proposed (not implemented). Follows PRODUCT.md principle 7. Builds on ADR 0056 (one-tap
answers, counts only) and ADR 0058 (frame step). ADR 0067 (proposed) makes the six needs here
part of the shared `NEEDS` list.

## Context

Tired or depleted people go along with things, and the research gives three reasons:

- **Acquiescent silence.** Pinder and Harlos (2001) describe a silence that is "more or less
  involuntary" and that others misread as "inactive endorsement".
- **Survey satisficing.** Krosnick and Presser (2010) report "greater agreement, less detailed
  answers" in later survey items as people tire.
- **Ceremonial lazy consent.** A sociocracy lazy-consent case found "no objections, but also
  no real input", and concludes that consent is "only meaningful if one has a real capacity to
  say no".

Two other effects often cited for this are weak and are **not** relied on here: ego depletion
did not replicate, and the hungry-judges effect is contested.

The check-in (`check-in`, ADR 0053) asks "How are you arriving, and what is on your mind?" It
produces text that no step can read as a signal.

The NVC study (`research/NONVIOLENT_COMMUNICATION.md` §6.2) proposed a tappable
feelings-and-needs vocabulary. It left open what a "need: rest" tap should do, and warned that
an energy signal must never close a gate early.

Confucian practice grounds talk in material needs. The famine origin of the "have you eaten?"
greeting has no source, but Mencius 1A7 and Analects 13.9 put livelihood before teaching.

## Decision

### 1. One capacity question, on the frame step and the check-in

The frame step (ADR 0058) and the check-in step ask:

> **Do you have what you need to decide things today?**
> Yes · Mostly · I'm low

Below the answers is an optional short need row with pictograms: rest, food, time, quiet,
clarity and support. It uses the accessible-stage visual language (ADR 0057): glyph, name and
hue together, never colour alone.

Answers use the ADR 0056 machinery on a new target, `capacity`. Privacy:

- The room sees only counts: how many people answered each option and each need.
- Each person sees their own answer and can change it at any step. A small "I'm low" toggle
  stays in the participant's step drawer for the rest of the session.
- No view, export or agent resource names who is low.

The check-in's prompt changes to ask about needs as well as mood:

> One line: what do you need to be here today (rest, food, time), and anything on your mind.

### 2. "I'm low" offers the room a move to async

A tired person needs time, not a different counting rule. When an eligible human answers
`low` on a sync step, and no offer is already open on that step, the engine opens an ADR 0054
process change of a new kind, `go-async`:

- `by: 'capacity'`. The proposer is the room's capacity signal, never the person, and no view
  says who answered `low`.
- The change asks to run the rest of the current structure, or from the next consent step on,
  in `async` tempo. The proposal states each async gate's deadline, so people know when the
  gate closes and when the frame's lazy-consent clause (if the room agreed one, ADR 0058)
  would count silence.
- The room answers it like any process change: it applies only when every eligible human
  agrees, and one `not-yet` or `object` keeps the plan. Silence never agrees it.
- If the room keeps the plan, the offer expires with the step (ADR 0054). It reopens on a
  later step only if someone is still `low` there, so the question returns at most once per
  step.
- When it applies, the engine applies a tempo override to the affected steps: async gates
  with `silence: 'not-yet'` for consent steps (ADR 0049 §3), and personal links for people
  who leave the call (ADR 0037).

The frame's decision rule does not change. Lazy consent still acts only at an async gate's
deadline, under a clause this session agreed. Going async gives people the time to answer
before that deadline; it doesn't remove the deadline.

The export records the offer, the room's answers and the outcome, with no name for whoever
was `low`.

### 3. Low capacity suggests, never decides

The facilitator console and `libcon://step` show `capacity: { low, mostly, yes, needs }`, as
counts only. Besides the `go-async` offer, the console has ready-made process changes for a
pause (extend a step) and a shorter plan. No timer, gate, step or decision moves because of a
capacity answer. Only the room's agreement to a process change moves anything.

### 4. Relayed answers

A capacity answer is the person's own input, so it travels through relay like any other
(ADR 0037). Someone who answers "I'm low" in another channel (chat, email, a steward's
digest) has their answer relayed verbatim with `onBehalfOf`. Requiring them to open our
interface to say they are tired would defeat the relay.

- `answerPrompt` becomes relayable. A relayed capacity answer is checked as if the person had
  sent it and records `relayedBy`.
- The activity log says the relay happened, naming the person but not the answer ("Steward
  relayed Ana's capacity answer"). Everyone can answer capacity, so the line reveals nothing
  about the value. The counts stay anonymous.
- An agent never answers capacity for itself. It relays only an answer the person gave, and
  never infers one from silence, tone or a slow reply.

A steward agent reads the counts in `libcon://progress`. While anyone is `low`, it sends no
extra nudge.

## Consequences

- One tap puts the question of slowing down to the whole room. It doesn't change the room
  by itself. That keeps the decision with the group, and someone who is low no longer has to
  make the case for a pause alone.
- Going async lengthens the session, and silence can still count at a deadline the room
  agreed. The protection for a tired person is time and a stated deadline, not suspending the
  rule.
- Some people won't want to say they are low. Anonymous counts, the drawer toggle and the
  relay lower that cost. The question is offered, and skipping it counts as no answer, not
  as `yes`.
- The six-need list is a starting set. It should be tested with the accessible-stage audience
  (NVC study §8, open questions).
- To test:
  - counts-only redaction in views, exports and agent resources;
  - the drawer toggle on later steps;
  - a `go-async` offer opened by the first `low` on a sync step, with no name, at most once
    per step;
  - the offer applied only when everyone agrees, and expiring with the step;
  - tempo overrides keeping `silence: 'not-yet'` on consent steps;
  - a relayed capacity answer with `relayedBy` and an activity line with no value;
  - no answer ever inferred.
