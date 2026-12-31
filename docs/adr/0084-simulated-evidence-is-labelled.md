# 84. Simulated runs are rehearsals: their evidence is labelled and never meets a trigger

Status: proposed. From building ADRs 0079–0081 on the `what-to-build-next` model assemblies
before any organizer saw them, and from the Probe-Based Innovation recipe, whose Behavioural
Probe step only real people can do. Extends ADR 0073 §6 ("Decisions stay in their kind of room")
from decisions to evidence, and builds on ADR 0074 (card sources) and ADR 0083 (triggers and
signals).

## Context

Most of the evidence this project acts on comes from simulated runs:

- model assemblies (`pnpm assembly`, ADR 0073), where agents decide;
- the usability harness, where an LLM drives browser contexts as people.

They are fast and they find real defects. Each fix for duplicate cards, missing follow-up
people and silent presence started as an assembly finding. But they can't stand in for what an
organizer does with a feature. Agents follow prompts, read every card and never get bored, give
up or bring a tenant who doesn't trust the tool.

ADR 0073 already labels assembly decisions ("agreed by an agent assembly") and keeps them from
binding people. Nothing labels the evidence. A signal card citing an assembly report looks like
one citing a call with an organizer. A trigger (ADR 0083) could be "met" by runs we generated
ourselves, and nobody would notice.

The organizer check in `research/outreach/organizer-check/` has no named person yet. That is the
condition this ADR guards against: a probe that never happens, replaced by simulated runs that
seem to answer it.

## Decision

### 1. Evidence carries its kind of room

A card's `source` (ADR 0074) gains `simulated?: true`. The author sets it, and it means "this
came from a simulated run". The engine sets it on carried and imported cards whose origin room
was an agent assembly (`assembly: 'agents'`), and on every card in the export of such a room.
Nobody but the author may clear it, and on an imported card nobody may.

Readable lines show "simulated" beside the cite. Exports of assembly rooms already open with
the assembly label, and their cards now carry the flag too.

### 2. A trigger is read on people's signals

Under Due for review (ADR 0083 §3), signals that bear on a trigger are counted apart:
"4 signals from people · 3 from simulated runs". The trigger line reads "Checked on 4 signals
from people". When there are none it reads "No signals from people yet: this trigger hasn't been
tested". A keep, adapt or stop proposal can still be made, and its decision card shows the same
line, so a stop or keep made on simulated evidence alone says so wherever it goes.

### 3. A trigger names who runs the real probe

A proposal that carries a trigger asks for a follow-up person (ADR 0079). "None yet" stays
allowed. Due for review shows "Nobody has taken this probe" until someone takes it with
"I'll follow it up", so an unrun probe is visible instead of silent.

## Consequences

- Simulated runs stay useful as rehearsals, for finding defects and wording problems, without
  being counted as proof.
- The flag rides on sources, so it travels wherever ADR 0074 sources travel: schema, carry,
  privacy, readable lines, views and spec. Engine tests cover import marking and the split
  counts.
- The assembly harness should mark its report-derived cards. Its review schema already names
  the run, so the cite and the flag can be filled in from it.
- Not done here: telling a person's card that was pasted from a simulated run apart from their
  own observation. Only the author knows, which is why the author sets the flag.
