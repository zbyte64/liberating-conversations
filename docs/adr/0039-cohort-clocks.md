# 39. Cohort clocks: a cursor per group inside a span of steps

## Context

ADR 0036 let a step run async, but the whole room is still on one step: when 1-2-4-All's pairs
run over a week, the pair that finished on Monday waits for the slowest pair before any
foursome can start. The structure's own shape says otherwise: a foursome needs only its two
pairs. The unit of async is the step, so a step's groups need their own clocks, and a step that
merges groups needs to wait only for the groups it merges.

## Decision

1. **A step may declare `tempo: { kind: 'cohort', gate }`.** Consecutive cohort steps in one
   structure form a **span**. A run may set it on a step through the entry's tempo override,
   like `async`.
2. **The span is a graph of (step, group) nodes, fixed when the span opens.** The engine
   computes every step's groups at once with the same grouping rules as today, so a merge
   combines whole groups from the step before. A node's inputs are the nodes of the previous
   step whose members it contains.
3. **Each node has its own gate** (deadline, quorum, all done, hand; `silence` as in ADR 0036),
   counted over its own members. A node opens when all its inputs have closed, receives what
   they carried, and on closing releases only its own held values.
4. **When the last step's nodes have all closed, the span ends** and the room continues with
   the next step as one room, carrying from the last step's groups as it does today. A
   facilitator can close any node by hand, or move everyone on, which closes every node in
   order and ends the span.
5. **The room's "current step" is a view inside a span.** Each person sees the step of their
   own node; facilitators and agents see the span as a list of nodes with counts, never content.
6. **Limits of this first form.** Cohort tempo is only for steps grouped `solo`, `pairs`,
   `groupsOf` or `merge`, with one round and no roles, routing or stations. People who arrive
   during a span join at the step after it. Groups are not re-formed around people who stall;
   a node's deadline or a facilitator's hand moves them on.

## Consequences

- 1-2-4-All can run its first three steps over days, with each foursome starting as soon as
  its own pairs are done, and its whole-room step held as a sitting.
- The wire is additive: a new tempo kind, span state, node events, an optional owner list on
  `released`, an optional node on `closeGate`, and a `not-yet-open` refusal.
- Writes are checked against the writer's own node, so one pair moving on cannot change what
  another pair is still writing.
- Troika Consulting's rotating roles, Impromptu Networking's roulette, and re-forming groups
  from whoever is ready remain open.
