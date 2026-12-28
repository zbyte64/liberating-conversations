# 68. Repair structures: Empathy Circle, Heard Seen Respected, Restorative Circle

Status: proposed (not implemented). From `research/NONVIOLENT_COMMUNICATION.md` §4.1, §4.3 and
§6.4. Builds on ADR 0029 (LS text reusable with attribution), ADR 0036/0037 (async steps,
personal links), ADR 0051 (review dates), ADR 0052 (speaking order) and ADR 0067 (taps).

## Context

Glasl's model says that once a conflict reaches images, coalitions and loss of face (stage 4
on), a group needs a repair process, not a decision process. The withheld-card path (ADR 0064)
and removal by consent (ADR 0065) both assume that repair is offered before anyone is removed,
but the library has no repair structure. Three practices fit the room's primitives:

- **Empathy Circle** (Edwin Rutsch): 3–7 people and turns of about 3 minutes. A listener
  reflects what they heard until the speaker feels heard, then becomes the speaker. There is
  no advice and no consensus goal.
- **Heard, Seen, Respected** (a Liberating Structure; `docs/STRUCTURE_VISUAL_CATALOG.md`):
  pairs tell stories of not being heard and listen without fixing. It builds the habit before
  conflict arrives.
- **Restorative Circle** (Dominic Barter): those who acted, those affected and the community.
  A pre-circle with each person, a circle of 3–15 people with a talking object, and a
  post-circle 2–4 weeks later. It's voluntary and aims for mutual understanding and agreements
  that can be checked.

Two gaps in the engine: a speaking round has no reflect-then-confirm turn (ADR 0052), and an
agent holding `facilitate` can still advance a step whose content it can't read. A step's
`agents-excluded` visibility blocks an agent's writes and reads, not its process commands.

## Decision

### 1. A reflect turn in the speaking order

`speakingOrder` gains `reflect?: boolean`. In a reflect round each turn has two phases:

1. **Speak.** The current speaker speaks and ends their turn with `endTurn` as today.
2. **Reflect.** The next person in the order reflects back what they heard. The speaker then
   answers `confirmHeard { heard: boolean }`. `true` makes the reflector the next speaker.
   `false` keeps the reflect phase open so the reflector can try again.

`TurnRound` gains `phase: 'speak' | 'reflect'` and `reflector?: string`. Only the speaker of
the reflected turn may send `confirmHeard`. A facilitator may move past a silent speaker only
after the per-speaker timer runs out, the same concession ADR 0052 makes. `passTurn` isn't
allowed in the reflect phase. The reflector may say "I didn't follow" aloud, and the speaker
says it again.

Nothing anyone says is recorded, as in every speaking round. The turn record counts reflect
attempts per turn, never content.

### 2. A structure may require human facilitation

A structure definition may declare `facilitation: 'people'`. While such a structure runs, the
engine refuses every `facilitate`-capability command from an agent (`agents-excluded`). An
agent facilitator in the room sees "A person facilitates this structure" and waits. The design
skill says to plan a human facilitator for these strings, and the string validator warns when
an agent-run string includes one.

### 3. The three structures

All three are written in our own words.

- `heard-seen-respected` reuses LS text under CC BY-SA with attribution and a link to
  liberatingstructures.com (ADR 0029).
- Rutsch and Barter are credited with links to empathycircles.com and restorativecircles.org.
  We make no licence claim, the same treatment as Convergent Facilitation in ADR 0061.

**Empathy Circle** (`empathy-circle`), about 20–30 minutes, 3–7 people per group:

1. A prompt step showing the one rule: reflect, don't advise.
2. A spoken round with `speakingOrder: { reflect: true, seconds: 180 }` in `groups` of up to 7.
   An optional `taps: true` notes artifact lets the reflector or speaker tap feelings and
   needs (ADR 0067) instead of speaking.
3. A short "What did you notice?" note step.

It's offered as a warm-up for public groups and as the response that `heatOf` suggests
(ADR 0064). Visibility is `group`, and agents are welcome to observe only if the room admitted
them.

**Heard, Seen, Respected** (`heard-seen-respected`), about 30 minutes:

1. Solo recall (2 minutes, no writing).
2. Pairs telling (10 minutes). `artifacts: none` and a `pair-card` surface: storyteller and
   listener, a swap at half time, the one listener prompt ("What happened next?") and a
   "respectful silence" state.
3. Pair reflection (7 minutes).
4. Optional quartets (5 minutes).
5. A plenary note step (5 minutes).

Steps 1–3 are `agents-excluded`. The `pair-card` swap is surface-only. The step timer is the
engine's, and the swap is drawn at its midpoint.

**Restorative Circle** (`restorative-circle`), `facilitation: 'people'`, with every step
`agents-excluded`:

1. **Pre-circle.** An `async` step through personal links (ADR 0037). Each person writes, for
   themselves, what happened for them and what they would want. The cards are author-only, and
   `taps: true` allows feelings and needs instead. At the circle each author may reveal their
   own card or keep it.
2. **Mutual comprehension.** A reflect round (§1) with no per-speaker timer and `noPass: false`.
3. **Self-responsibility.** A spoken round on "What was going on for you when you acted?"
4. **Agreements.** Commitments with due dates (ADR 0046), and one agreed entry recorded on the
   Decisions board with a review date 2–4 weeks out.
5. **Post-circle.** No step. The agreement's review date (ADR 0051) brings it back, and the
   steward offers a short post-circle string when it's due.

The structure's help text says that a Restorative Circle needs a trained facilitator and links
to practitioners. libcon offers the container, not the training. It's offered, never imposed:
a `remove-member` proposal records whether it was offered (ADR 0065), but no engine rule
requires it.

## Consequences

- Groups get a repair path before removal, built entirely from existing primitives plus one
  turn phase and one structure flag.
- `facilitation: 'people'` closes the gap where an agent could run a step it can't read. It's
  declared per structure, so ordinary `agents-excluded` steps keep today's behaviour.
- A Restorative Circle run badly can do harm. The help text, the human-facilitation rule and
  the "offered, never imposed" wording are the mitigations. Whether a public working group
  can run one without a trained facilitator is still open (NVC study §8).
- To test:
  - the reflect phase, `confirmHeard` authority and retries;
  - silent-speaker advance only after timeout;
  - no pass while reflecting;
  - rekey and leave mid-reflect;
  - `facilitation: 'people'` refusing agent process commands and the validator warning;
  - each structure's schema, visibility and timings;
  - the pre-circle's author-only cards and voluntary reveal;
  - the agreement's review date bringing the post-circle back;
  - attribution text.
