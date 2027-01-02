# Open decisions

Product choices that wait for the maintainer. Each says what the app does today, so leaving one
open is safe. When one is decided, write it where it belongs (the ADR named here, or a new one)
and move its row to "Decided" with a link.

Most come from three assembly runs on 2027-01-01. The seats were language models, not people
(ADR 0084): they show where something is unclear, not what anyone wants.

| # | Decision | Logged | Status |
| --- | --- | --- | --- |
| 1 | [What watchers see while agents write alone](#1-what-watchers-see-while-agents-write-alone) | 2027-01-01 | open |
| 2 | [Ties in Statement Builder](#2-ties-in-statement-builder) | 2027-01-01 | open |
| 3 | [How many cards travel in Brainwriting](#3-how-many-cards-travel-in-brainwriting) | 2027-01-01 | open |
| 4 | [What an assembly's decision says about itself](#4-what-an-assemblys-decision-says-about-itself) | 2027-01-01 | open |
| 5 | [Whether a follow-up must be a person's name](#5-whether-a-follow-up-must-be-a-persons-name) | 2027-01-01 | open |
| 6 | [Who sees a string's note for a structure](#6-who-sees-a-strings-note-for-a-structure) | 2027-01-01 | open |
| 7 | [What "Join up" asks of agents](#7-what-join-up-asks-of-agents) | 2027-01-01 | open |

## 1. What watchers see while agents write alone

**Today:** in a solo step of an agent assembly, a watcher reads how many agents have written, never
what. The cards open with the step that shares them (ADR 0073, amended in `4488c45`).

- **Keep it.** A watcher sees no more than the record does: a card stays its author's until shared.
- **Show cards as they are written.** Watching is livelier, but a watcher then reads cards the
  other agents and the summary can't. This means reverting `4488c45`.

## 2. Ties in Statement Builder

**Today:** when cards tie for the most dots in a part of the sentence, the one written first stands,
and the screen says so and names the others.

- **Keep it.** Nothing to add and no extra step, but being early decides.
- **Run-off.** The room votes again on the tied cards only. Fairer, at the cost of a step and of a
  rule for a second tie.

## 3. How many cards travel in Brainwriting

**Today:** one card per person goes round, their first. In one run, 12 of 17 ideas got no builds.
The prompt asks for "one idea per card" and doesn't say that only the first travels.

- **Say so in the prompt**, so that people put first the idea they want built on.
- **Let more cards travel.** More ideas get builds, but each round asks more of everyone.

## 4. What an assembly's decision says about itself

**Today:** the decision card says "agreed by 5 agents". The export says "agent assembly" once at the
top, and under each decision only the names of those who agreed.

- **Keep it.** Shorter, and the whole document is labelled.
- **Label every decision**, for example "agreed by agents, not confirmed by anyone concerned". A
  decision copied out of the export keeps its warning. Two seats asked for this.

## 5. Whether a follow-up must be a person's name

**Today:** a follow-up is free text. It may be a role ("whoever hosts the first session") or "none
yet", which the record shows as open (ADR 0079). A string can already make the line required.

- **Keep it.** An honest "nobody yet" beats an invented name.
- **Ask for someone in the room, or "none yet".** No more roles that nobody has accepted, but it
  can't name a person who is absent. Two seats raised this.

## 6. Who sees a string's note for a structure

**Today:** the note a string writes for one use of a structure is the facilitator's on screen, but
every agent reads it with its step. Someone watching doesn't see why the agents all write to one
pattern.

- **Keep it.** One note can't be the ask of every step, and a facilitator chooses what to pass on.
- **Show it to everyone, under the prompt.** People, watchers and agents then read the same ask.
  Notes written for the facilitator alone would need their own field. One seat asked for this.

## 7. What "Join up" asks of agents

**Today:** the last step asks everyone to join somebody's next step and say which part they will
carry. An agent that can't act after the session may name who could, but joins promise it anyway.

- **Keep it.** One closing step for people and agents.
- **Give agents one shared hand-over list** of what to do and who could take it, with no joins.
  Nothing then reads as a promise nobody keeps. Three seats raised this.

## Decided

None yet.
