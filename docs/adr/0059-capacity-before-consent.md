# 59. Capacity before consent: a needs check-in and lazy-consent suspension

Status: proposed (not implemented). Follows PRODUCT.md principle 7. Builds on ADR 0056 (one-tap
answers, counts only) and ADR 0058 (frame step).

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

### 2. Any "I'm low" suspends lazy consent for the session

When any eligible human answers `low` at any point, the engine:

- emits `lazyConsentSuspended { reason: 'capacity', at }`, with no peer;
- sets `state.lazyConsentSuspended`.

`lazyConsentRuleOf` returns undefined for the rest of the session, even if the person later
changes their answer. The suspension is one-way within a session, so a tired person can't be
pressured into changing their answer to bring the rule back.

While the suspension holds:

- Consent gates fall back to `silence: 'not-yet'`, and unanswered stays "No answer yet"
  (ADR 0049).
- The frame and every consent step show one line: "Lazy consent is off for this session:
  someone is low on capacity." The line names nobody.
- The export records the suspension and its time.

### 3. Low capacity suggests, never decides

If at least one person is low, the facilitator console and `libcon://step` show
`capacity: { low, mostly, yes, needs }`. These are counts only. The console offers ready-made
ADR 0054 process changes:

- pause (extend a step);
- move the decision to async;
- shorten the plan.

No timer, gate, step or decision moves because of a capacity answer. The answer only removes
silence-counts-as-consent and makes these suggestions available.

### 4. Agents

Agents can read the counts in `libcon://step` and `libcon://progress`. Agents never answer
capacity for themselves or for anyone else: the bridge has no relay for it. A steward agent
treats suspension as a reason to send no extra nudge. It never treats suspension as a reason
to push.

## Consequences

- A single tap can switch off lazy consent for everyone. That is intended: protecting one
  tired member matters more than speed. A member could abuse it, but the only result is that
  everyone must answer, which costs time and not legitimacy.
- Some people won't want to say they are low. Anonymous counts and the drawer toggle lower that
  cost. The question is offered, and skipping it counts as no answer, not as `yes`.
- The six-need list is a starting set. It should be tested with the accessible-stage audience
  (NVC study §8, open questions).
- To test:
  - counts-only redaction in views, exports and agent resources;
  - the drawer toggle on later steps;
  - one-way suspension;
  - `lazyConsentRuleOf` undefined after suspension;
  - gates falling back to not-yet;
  - the step line naming nobody;
  - suggestions offered but never applied without consent;
  - no agent relay.
