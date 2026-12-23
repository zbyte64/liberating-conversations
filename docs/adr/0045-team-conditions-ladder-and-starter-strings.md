# 45. Team-conditions ladder and second-batch starter strings

## Context

The builder's question ladder (`STUCK_RUNGS`) asks where a group is stuck in its **work**:
connect, purpose, understand, problem, ideas, test, choose, commit, divided. That axis fits a
piece of work, but not a team asking how it is **operating** together — a question that comes
up between sessions and in long-running rooms, where roles, direction, support, health,
collaboration, communication and recognition are the things to ask about in order.

Separately, the library already carries structures that cover these situations (planning,
retrospectives, working agreements, peer help, showcase and reflection), but the builder only
offers starter strings shaped around the work ladder. A second starter set gives planners a
ready-made shape for a team retro, an alignment session, a blameless review of a failure and a
group story.

The engine stays structure-agnostic: these are data and browsing hints, not new engine
commands. Cross-run persistence does not exist in the string model, so a template can carry
only between neighbouring structures in one run.

## Decision

### 1. A second ladder, `TEAM_CONDITIONS`, with an optional `tends` field

The structure schema gains `TEAM_CONDITIONS` (seven ids, asked in order): `roles`,
`direction`, `support`, `health`, `collaborate`, `communicate`, `recognition`. A structure
definition declares the one to three unique conditions it tends in an optional `tends` array,
additive beside `serves`; an external definition may omit it. Shipped structures are tagged
where the fit is genuine, not everywhere, and every condition is tended by at least one
shipped structure.

The builder's design-mode picker offers **Where is the group stuck?** and **How is the team
doing?** as a toggle between two ladders, not as extra rungs in the first. Filtering by a team
condition ranks structures that name it first, mirroring the stuck-ladder picker, and the
condition names appear beside the glyph line (glyph and name always together, per DESIGN.md).

`tends` travels with the plan wherever structure metadata does: the plan schema, string-file
structure summaries, the web plan-to-definition reconstruction and agent-peer's
`planForString`; `libcon://catalog` lists it through `summarizeStructure`. The design and
steward skill docs describe the second ladder, and the steward uses it for check-ins between
sessions and async spans.

### 2. Four new starter strings in `TEMPLATES`

`packages/structures/src/templates.ts` gains four situation templates, using shipped
structures and invitation overrides only:

- **Team health check and retro** (`team-retro`): Team Pulse Check (ADR 0042) → Lean Coffee →
  15% Solutions, carrying the pulse's agreed next steps into the topics and the topics into
  each person's 15% move. It starts from the anonymous pulse so it does not repeat the existing
  Retrospective template.
- **Bring alignment** (`bring-alignment`): Nine Whys → Min Specs → Consent Round; purpose, the
  few principles it needs, then proposals tested for consent.
- **Blameless failure review** (`blameless-review`): What So What Now What → 15% Solutions,
  framed around a past failure and what kind of failure it was; the Now What cards seed each
  person's 15% move.
- **Tell our story** (`group-story`): Critical Uncertainties → Statement Builder; the room
  builds the futures it might face together, then assembles a who/what/why sentence that holds
  in every one. (Spiral Journal was rejected: its notes are private by design.)

Template titles name the situation, like the earlier templates; the structures show on the card.
Carry-overs exist only where the neighbouring structures collect matching real artifact ids.
The engine has no cross-run carry, so "last time's commitments" are not carried between runs.

## Consequences

- The change is additive in the schema and wire plans; old external definitions without
  `tends` stay valid. Structure plans for newly tagged structures now include `tends`, so plan
  comparisons and recorded fixtures that include full plans need the new field.
- No engine code path and no new structure definition is added; the engine still reads no
  ladder or team condition.
- The builder tests cover the second ladder's questions, filtering, ordering and labels, and
  the template tests build every template and check its carry-overs against real artifacts.
- Cross-run carry of commitments remains out of scope for the string model; a future cadence
  feature would be the place for it.
