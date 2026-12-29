# 76. Proposed: self-selected breakouts over a structure

Status: proposed. From `research/catalog/sociocracy.md` (*Open Space for Change*: "a
self-selected breakout grouping (pick a topic card to join, with `capacity`)") and the Breakout
Board in `docs/STRUCTURE_VISUAL_CATALOG.md`. Builds on ADR 0036 (gates), ADR 0039 (cohort
clocks), ADR 0044 (zone capacity) and ADR 0058 (frame). ADR 0077 uses the same surface past
the room cap.

## Context

Every grouping in libcon is assigned: `pairs`, `groupsOf`, `merge`, `rotatePairs` and `fold`
put people together by seeded shuffles and published rules. No grouping lets people go where
their interest is. Open Space's "law of two feet", Lean Coffee's topics, the Breakout Board and
the steward's sessions all want the same move: post topics, let each person pick one, and let
each topic's group work on its own.

Many structures already work in small groups and don't care how the group was formed: Drawing
Together, Troika Consulting, 1-2-4-All, Nine Whys, 15% Solutions, Impromptu Networking and
Brainwriting. If the room could split into self-chosen groups and run one of these in each,
breakouts would be a choice made per structure, not a structure of their own.

A large group needs the same move. Forty people can't all hear each other in one 1-2-4-All,
and past forty they can't even share a room (ADR 0002). Self-selected breakouts are how a big
room becomes many small ones.

## Decision

### 1. Breakouts are an option on a string entry

A string entry may declare:

```ts
breakouts?: {
  topics: 'anyone' | 'facilitator' | { from: ArtifactId };  // who posts topic cards
  capacity?: number;   // 2–40 people per breakout; default 40
  min?: number;        // fewest people a breakout runs with; default: the structure's minimum
  maxTopics?: number;  // 2–20; default 12
  gate?: Gate;         // when picking closes (ADR 0036); default: the facilitator's hand
}
```

`topics: { from }` takes topic cards from an earlier entry's notes artifact (for example Lean
Coffee's or 25/10's top cards), as `stations` takes them today. It's part of the entry, so the
frame step (ADR 0058) shows it in the plan, and a process change (ADR 0054) can add or drop it
like any other entry setting.

### 2. A pick step opens the entry

Before the structure's first step, the engine runs a built-in **pick step** (`@breakouts`). It
isn't a library structure, as the frame isn't:

- **Topics.** Topic cards are posted with `postBreakoutTopic { text }` (1–120 characters), by
  anyone or by the facilitator, depending on `topics`, up to `maxTopics`. A topic card belongs to
  its author as any card does. Its author doesn't host it and has no extra rights in it.
- **Picking.** Each person picks one topic with `pickBreakout { topicId }`, and may change it
  while the step is open. Each topic is a zone whose `capacity` (ADR 0044) is the entry's
  `capacity`. A pick into a full topic is refused `zone-full`, and every card shows `n / cap`.
- **Closing.** The step closes on its gate. The engine then forms the breakouts by a published
  rule:
  1. A topic with fewer than `min` pickers doesn't run.
  2. Its pickers, and anyone who didn't pick, go to the running breakout with the most room
     left, ties broken by topic order.
  3. If no breakout has room, the engine opens the largest unrun topic for them. If there is
     none, it opens an untitled breakout.

  `breakoutsFormed { breakouts: { id, topic, members }[] }` records the result. Who picked
  which topic is public. It is a choice made in the open, like moving a card.

Agents and guests follow the grouping rules they follow today: an agent is placed only where it
would be grouped, and a guest never is (ADR 0047).

### 3. Each breakout runs the structure as if it were the room

For every step of the entry:

- `all` means the breakout. `solo`, `pairs`, `groupsOf`, `merge`, `rotatePairs`, `fold` and
  `exact` are computed within each breakout, with the same functions and a seed that includes
  the breakout id.
- A step visible to the room is visible to the breakout only. People in other breakouts see
  counts, never content, as in the cohort overview (ADR 0039 §5).
- Every breakout is on the same step at the same time. The room keeps one cursor and one timer.
  Cohort tempo inside breakouts is left open.
- A late joiner sees the pick board with the topics that still have room, and joins one at the
  next step boundary (`placeLateJoiners`, scoped to the chosen breakout).
- The facilitator sees each breakout's count and progress, never its content. Facilitating is
  unchanged: a facilitator moves the whole room, not one breakout.

When the entry ends, the room is whole again. Each breakout's outputs carry into the next entry
grouped under their topic. The carry label gains `breakout`, so a harvest step (an `all` step
in the next entry, or the summary) shows "Accessibility · 4 people" above that breakout's
cards.

### 4. Which structures are compatible

The string validator accepts `breakouts` only on an entry whose structure has none of:

- an artifact with `consent: true`, `charter: true`, `roomRules: true` or `topic: true`. A
  breakout can't decide for the room, change its rules or expand its agenda;
- `roles.pick: 'derived'` (Selection Process chooses for the whole room);
- a `stations` grouping (stations are already a form of self-selection);
- `tempo: { kind: 'cohort' }`;
- a step whose grouping can't fit within `capacity` (for example `exact` with a larger size).

Anything else is refused `breakouts-incompatible` with the reason. The library marks which
structures pass, and design mode offers "Run in breakouts" only on those. Among the shipped
structures that includes Drawing Together, Troika Consulting, 1-2-4-All, Nine Whys,
15% Solutions, Impromptu Networking and Brainwriting Round. The test suite checks the list
against the validator.

`min` defaults to the smallest group the structure's steps need. Troika Consulting needs 3, so
its breakouts never run with 2.

### 5. The same surface past the room cap

The pick board is the surface ADR 0077's overflow board reuses. There, each topic is a room
instead of a group in a room. Below 40 people, breakouts are groups in one room with one state
host. Past 40, they are rooms. Nothing in this record makes a room bigger than ADR 0002 allows.

## Consequences

- People choose where they work. A group of 40 can run Drawing Together as five tables of
  eight on topics they posted, with no facilitator assigning anyone.
- A breakout is a group in the room, not a room. It shares the room's key, rules, frame and
  record. Everyone in the room could technically read every breakout's content: the scoping is
  by visibility rule, as for groups today, not by encryption.
- The published placement rule replaces the facilitator's judgement for small and unpicked
  groups (D4). The cost is that someone may land in a topic they didn't choose. They can see
  why, and they can pick again at the next breakout entry.
- The wire is additive:
  - `breakouts` on a string entry;
  - the `@breakouts` pick step;
  - `postBreakoutTopic` and `pickBreakout`;
  - `breakoutsFormed`;
  - a breakout id on groups and on carried values;
  - the refusals `breakouts-incompatible` and `zone-full` on picks.
- To test:
  - the validator's compatibility rule over every library structure;
  - topic posting under each `topics` mode and `maxTopics`;
  - pick capacity and changing a pick;
  - the placement rule for small topics, non-pickers and an overfull room;
  - every grouping kind computed per breakout;
  - visibility scoped to the breakout, and counts only elsewhere;
  - late joiners picking a breakout with room;
  - the carry grouped by topic;
  - a frame and a process change showing and changing the option.
