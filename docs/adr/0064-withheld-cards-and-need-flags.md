# 64. Withheld cards, need flags and signs of escalation

Status: accepted (implemented 2026-12-29). From `research/NONVIOLENT_COMMUNICATION.md` §4.3–§6.5 and
`research/CHEAP_MODERATION.md` §3.1 and §4.5. Builds on ADR 0054 (process changes), ADR 0056
(counts, not names) and ADR 0063 (room rules). Model-based holds and signals are out of scope.

**Implementation note (2026-12-29).** All four sections are implemented. §1 landed with ADR
0063 (`Artifact.withheld`, `noteWithheld`/`noteReturned`, rule withholding, author view with
reason and Revise, the placeholder, agent redaction, ledger/export exclusion, `unknown-note`
replies and return by passing edit); this record adds the remaining return paths and §2–§4:

**Review follow-up (2026-12-29).** Within §1, carried copies keep `withheld` so a card stays
hidden when the board carries into the next step; shared JSON exports (through
`redactEventForViewer`) blank the earlier versions of a returned card for viewers other than
its author and for `viewer: null`, using `withheldHistory`; and agent-peer placeholders send an
empty `owner` beside the blank name, text and ink.

- **§2 Need flags.** `flagNote { artifactId, noteId, need: FlagNeed | null, relayFor? }`
  (`contribute`), `FlagNeed = safety | respect | on-topic | privacy`, state `flags: NoteFlag[]`
  and event `noteFlagged` (plus `noteFlagsCleared` for a `return-note` agreement). Only
  eligible humans may flag (an agent acting for itself is refused `invalid`); own cards
  (`invalid`) and cards the sender cannot see (`unknown-note`) are refused. Recorded decisions
  and ledger-carried rule/charter cards are refused too (`invalid`), so flags can never
  withhold a room's record out of the next ledger; if an older state already withheld one,
  `ledgerOf` still includes it. The flow view marks those cards `canFlag: false` and the web hides
  the flag control on them. One flag per person per card; `null` withdraws; a relay carries
  `relayedBy` (ADR 0062). The same-need threshold
  comes from the active `flags` room rule (`min`, default 2) and emits `noteWithheld { need }`;
  different needs do not add up. Before the threshold no count appears on the card or in
  `FlowView`; the facilitator console and `libcon://step` show per-step counts by need only,
  and views/redacted exports never name flaggers. The card returns on the author’s edit (which
  clears the card’s flags), when withdrawals fall below the threshold, or by a `return-note
  { noteId }` process change. The author may always delete.
- **§3 Heat and offers.** Pure `heatOf(state, now)` (`packages/engine/src/heat.ts`) returns
  `exchanges` (reply stacks where the same two authors alternated 4+ times), `withheld`,
  `flags` by need, `objections` (consent questions with two or more `not-yet`/`object` answers
  in their history), `overrun` seconds and `departures` (humans who left during the step). It
  is exposed as `FlowView.heat`, shown in the facilitator console and on `libcon://step`, and
  never acts. The console offers ready-made `replies-off` (new process-change kind; new event
  `repliesDisabled`, state `repliesOff`, refused replies `room-rule`, cleared when the step
  changes), `extend`, and an Empathy Circle `next-structure` only when a structure with that
  id exists in the library. ADR 0068 is not implemented, so the Empathy Circle offer is
  conditional and does not appear today.
- **§4 Graduated path.** Written into `libcon-facilitate` and the Moderation section of the
  privacy statement (`apps/web/src/routes/about`). Removal by consent remains ADR 0065’s.
- **Deviations worth knowing.** A flagger may withdraw or change their own flag even after the
  card is withheld (otherwise the withdrawal return path would be unreachable from their
  view). A `return-note` agreement also clears that card’s flags so it cannot re-withhold on the
  next flag. `objections` counts questions, not answers. Flags on side-board notes use the
  note id and board id and count toward the per-step heat reading when placed during that step.
  The engine has no model-based moderation.

## Context

Usual moderation removes a message. The NVC study sets a different goal: everyone can say what
matters to them and be heard, at a cost in energy they can sustain. Removal punishes, while a
private, explained pause gives the author a chance to try again. Three practices carry that
goal:

- **Hide, keep and explain.** Discourse hides a flagged post and lets an edit unhide it.
  Instagram's warning led about half of warned comments to be edited or deleted. Explanations
  lower repeat removals (Jhaver et al. 2019).
- **Flags that agree on a reason.** When Stack Overflow cut close votes from 5 to 3, closures
  without a shared reason went from 49 to 560 in 30 days. The final rule was 3 votes with at
  least 2 giving the same reason.
- **Watching the situation, not the person.** A bad mood raised the odds of trolling by 89%,
  and earlier troll posts in the thread raised them by 68% (Cheng et al. 2017). Glasl's stages
  1–3 can still be handled inside a session, but from stage 4 on a group needs repair.

The engine has no way to hide a card from others while its author keeps it. Its existing
words are taken: `held` means a value waiting for a reveal (ADR 0036), and "Set aside" is the
web copy for deleting your own card and a note status. This record uses **withheld**.

## Decision

### 1. A withheld card

A note or board note may carry `withheld?: { rule?: string; need?: FlagNeed; at: number }`.
Events `noteWithheld { artifactId, noteId, withheld }` and `noteReturned { artifactId, noteId,
by }` set and clear it. A card becomes withheld in two ways: a room rule with
`action: 'withhold'` (ADR 0063), or need flags reaching the room's threshold (§2). Nobody
withholds a card by hand. That includes the facilitator, who holds process and never content
(D4).

While withheld:

- **The author** sees their card, the reason (the rule's `text`, or "2 people asked for:
  respect") and a **Revise** action.
- **Everyone else, including the facilitator,** sees a placeholder in its place: "Withheld for
  the group". It carries no text, no name and no ink. A visible placeholder is more accountable
  than a silent gap. Showing no name avoids a pile-on.
- **Agents** don't see it at all (`redactForAgent`).
- **Ledgers and shared exports** leave it out: `isVisibleTo(state, card, null)` is false, the
  same rule held cards follow.
- **Replies** to it are refused `unknown-note`, as for any card the sender can't see.

A card returns when:

- its author edits it, and the edit passes the rule that withheld it (a rule-withheld card
  stays withheld if the rule still matches);
- for a flag-withheld card, its author edits it, which clears the flags on it, because they
  were about the old words;
- flags are withdrawn until they fall below the threshold;
- the room agrees a process change of the new kind `return-note { noteId }` (ADR 0054: every
  eligible human agrees, and silence never does).

The author may always delete their own card.

### 2. Need flags

`flagNote { artifactId, noteId, need: FlagNeed | null }` (`contribute`). `FlagNeed` is
`'safety' | 'respect' | 'on-topic' | 'privacy'`. A flag names what the flagger needs, not what
the author is. Rules:

- Only eligible humans may flag. A flag is refused on your own card, on a card you can't see,
  and from an agent acting for itself. A person's flag may arrive by relay (ADR 0062) with
  `relayedBy`.
- Each person holds one flag per card, and `null` withdraws it.
- When `min` distinct people (the `flags` rule, default 2) have flagged the same card with the
  **same** need, the state host emits `noteWithheld { need }`. Flags with different needs don't
  add up.
- Before the threshold, nobody sees a flag count on the card. The author isn't told and the
  board shows nothing, so a flag can't start a pile-on. The facilitator console shows only how
  many flags the step holds, by need.

The views never name flaggers. The `flow-event` stream carries `by`, as every event does. The
room key is the trust boundary (ADR 0028), and the UI and spec say so, as ADR 0056 does for
prompt answers.

### 3. Signs of escalation, as counts

`heatOf(state, now)` is a pure function over the current step that returns counts with no
names:

- `exchanges`: reply stacks where the same two authors have alternated 4 or more times;
- `withheld`: withheld cards;
- `flags`: open flags by need;
- `objections`: repeated `not-yet` or `object` answers on the same consent question;
- `overrun`: seconds past the step's time;
- `departures`: humans who left during the step.

The facilitator console and `libcon://step` show these counts. When `exchanges` or `withheld`
is above zero, the console offers ready-made process changes. Nothing changes until the room
agrees:

- `replies-off`, a new kind that turns replies off for the rest of the step;
- `extend`, to slow down;
- `next-structure` to an Empathy Circle (ADR 0068).

`heatOf` never closes a gate, moves a step, withholds a card or names a person.

### 4. Graduated, repair before removal

The intended path, written in the facilitate skill and the moderation section of the privacy
statement, is:

1. a withheld card with the group's reason;
2. a revision;
3. a slower step or `replies-off`;
4. a repair structure offered (ADR 0068);
5. removal only by consent (ADR 0065).

The engine enforces each step's own rules, not the order. A spam flood can go straight to
removal, and the removal record shows that repair was not offered.

## Consequences

- Moderation becomes reversible by default. A withheld card loses nothing, and its author
  hears why within the same second.
- The threshold and the same-need rule make one person's flag a signal, not a sanction. A
  group that wants a lighter touch raises `min`.
- Withheld placeholders are visible, so people can see moderation happening without seeing
  who or what. Whether a missing card would be calmer is still an open question (NVC study
  §8), and the field measures will say.
- `heatOf` is deterministic and auditable. It forecasts nothing, which loses the early
  warning a model might give, but it can't be wrong about a person.
- To test:
  - withholding by rule and by flags, with the same-need threshold;
  - the author's view, the placeholder view, agent redaction and ledger/export exclusion;
  - return by edit, by withdrawn flags and by `return-note`;
  - a rule-withheld edit that still matches staying withheld;
  - flags refused on own cards, unseen cards and from agents;
  - relayed flags;
  - no flag count before the threshold;
  - `heatOf` counts on fixtures;
  - `replies-off` applying and expiring with the step.
