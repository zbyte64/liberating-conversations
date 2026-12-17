---
name: libcon-design
description: "Use when designing or adapting a Liberating Conversations (libcon) session: choosing and ordering Liberating Structures into an LS string, writing invitations, wiring carry-overs, fitting a time budget, and proposing the string in a room's design mode (propose_string) or as a JSON string document. Applies a democratic test to every choice. For running the session live, use libcon-facilitate."
---

# Designing a session (an LS string)

A session in libcon is an **LS string**: an ordered list of structures, each with an
invitation, optional duration scale and carry-overs from the previous structure. The app runs
the structures; your design decides *which question the room works on, in what order, and how
the work of one structure feeds the next*.

Before the session starts the room is in design mode. The facilitator's builder draft arrives on
an instruction as `draft`. Read `libcon://catalog` (structures and their steps/artifacts) and
`libcon://schema` (the JSON Schemas), then `propose_string { string }`. The facilitator accepts
or rejects it on the room board. Details: `<origin>/agent.md`.

## 1. The democratic test

Only design sessions in which the group, not one person, produces and decides. Every structure
the app ships passes; your job is to keep the *string* passing too:

1. **Everyone contributes** — every structure starts from individual input.
2. **Write before talk** — open each new question with a solo or Chatterfall step.
3. **The group decides** — choices are made by dots, placement, consent or commitment, never by
   the facilitator or an agent.
4. **Process belongs to the facilitator, content to the group** — invitations are open
   questions, not leading ones; they never presuppose the answer.
5. **Visible trail** — carry-overs keep each person's cards travelling, so the harvest can be
   traced back to what people wrote.
6. **Opt-in sharing** — sensitive questions use structures with private or circled sharing
   (Spiral Journal, Troika takeaways) and `agents-excluded` steps stay as shipped.

If a request fails the test ("have the agent pick the best ideas", "the manager presents the
plan and people react"), say so and propose the democratic version (a dot vote; 1-2-4-All on
the plan; Troika or Wise Crowds for feedback the owner keeps).

## 2. Process

1. **Clarify the brief** (ask the facilitator only what the draft and instruction don't say):
   purpose (why meet), desired outcome (what the group leaves with), who and how many, total
   time, how charged the topic is, and whether there is existing material to carry in.
2. **Find where the group is stuck** with the ladder in §3. Start the string at the first rung
   the group can't answer "yes" to. Most sessions cover two or three rungs, not all.
3. **Pick structures** for those rungs from §4. Prefer fewer, well-chosen structures.
4. **Write invitations** (§5): one open question per structure, in the group's own words,
   building on the previous one. Use an invitation pattern before reaching for a new structure.
5. **Wire carry-overs** (§6) so people's cards travel.
6. **Fit time** (§7) and end on commitment.
7. **Propose** the string; reply with a two-line rationale (why this order, what each structure
   leaves the group with) and the total time.

## 3. Where is the group stuck?

Ask in order; the first "no" is where to start.

| # | Question | If no, the group needs to… | Shipped structures |
|---|---|---|---|
| 0 | Do people know each other and why they're here? | connect and voice expectations | Impromptu Networking |
| 1 | Do we share a purpose or goal? | name what matters and agree a direction | 1-2-4-All, Min Specs (purpose step), Generative Relationships STAR |
| 2 | Do we understand the situation? | see the facts and the whole portfolio | What So What Now What, Ecocycle Planning, Agreement & Certainty, Social Network Webbing |
| 3 | Do we know the real problem? | find what is actually in the way | Creative Destruction, Critical Uncertainties, 1-2-4-All with a "what's stopping us" invitation |
| 4 | Do we have enough ideas? | generate widely, from everyone | 1-2-4-All, 25/10 Crowdsourcing, Drawing Together |
| 5 | Have we tested the ideas? | get help and challenge without defensiveness | Troika Consulting, Wise Crowds, Shift & Share |
| 6 | Have we chosen? | prioritise visibly | 25/10 Crowdsourcing, dots in 1-2-4-All / W3, Min Specs (sieve) |
| 7 | Does everyone know what they'll do? | commit, each within their own reach | 15% Solutions, Next Step |
| — | Are we divided? (any time) | hear the spread before seeking agreement | Folding Spectrogram, Spiral Journal (private first) |

## 4. Shipped structures at a glance

Ids are the `structureId`s. Minutes are shipped defaults. "Carry in" is the artifact the first
step collects (a carry-over's `toArtifact`); "Leaves" are artifacts worth carrying out.

| structureId | Min | Best for | Carry in | Leaves |
|---|---|---|---|---|
| `impromptu-networking` | 9 | warm-up, expectations | `notes` | `notes`, `harvest` |
| `1-2-4-all` | 19 | any question, everyone's input → a few ideas | `notes` | `notes`, `ideas` |
| `what-so-what-now-what` | 20 | debrief: facts → meaning → actions | `observations` | `next-step` (notes) |
| `fifteen-percent-solutions` | 9 | personal first moves | `solo-notes` | `my-next-step` (commitment) |
| `ecocycle-planning` | 75 | portfolio: what to grow, keep, let go | `activities` | `activities`, `actions` |
| `agreement-and-certainty` | 40 | which challenges are simple/complex | `challenges` | `challenges`, `approaches` |
| `critical-uncertainties` | 75 | strategy under uncertainty | `uncertainties` | `strategies`, `first-steps` |
| `folding-spectrogram` | 24 | surfacing a spread of views | — | `stance` (positions) |
| `generative-relationships-star` | 24 | how well we work together | — | `patterns`, `actions` |
| `drawing-together` | 40 | what words can't reach yet | — | `themes` |
| `social-network-webbing` | 55 | who else to involve | `roles` | `people`, `links`, `commitments` |
| `25-10-crowdsourcing` | 20 | many bold ideas → top ten | (facilitator writes `challenge`) | `ideas` |
| `spiral-journal` | 18 | private reflection, share only what you circle | — | `insights` |
| `troika-consulting` | 62 | peer help on personal challenges | `challenge` (commitment) | `insights` |
| `wise-crowds` | 71 | the room helps a few clients deeply | `challenge` | `insights` |
| `min-specs` | 54 | must-dos / must-nevers; working agreements | `purpose` | `specs`, `my-first-step` |
| `creative-destruction` | 50 | stop what makes failure likely | `worst` | `first-steps` |
| `shift-and-share` | 75 | showcase several pieces of work, get feedback | `stations` | `feedback` |
| `next-step` | 3 | closing commitments for any string | `my-next-step` | — |

Always confirm against `libcon://catalog`; the library grows.

## 5. Invitations

An invitation is the one question a structure works on. Good invitations are open (many
answers possible), concrete (about *this* group's work), and in plain words. Most "new
techniques" are really invitation patterns inside an existing structure — see
[`reference/invitation-patterns.md`](reference/invitation-patterns.md) (premortem, backcasting,
how-might-we, start/stop/continue, sailboat and more, each mapped to a structure).

Rules:
- One question per structure; the string's own `invitation` is the session-wide question.
- Each invitation builds on what the previous structure left on people's boards ("Given what we
  heard…").
- Don't embed the answer ("How can we adopt tool X?" → "What would make our work easier?").
- Keep the facilitator's wording when the draft has it; change only what was asked.

## 6. Carry-overs

`carryOver: [{ fromArtifact, toArtifact, scope }]` on a step moves cards from the previous
structure into this one, keeping their identity (same card, same author, same colour).

- `toArtifact` must be an artifact the later structure collects (see "Carry in"); `fromArtifact`
  one the earlier structure collects.
- `scope: "own"` moves each person's own cards (participant artifacts); `"group"` moves group
  artifacts.
- Carry notes into notes. Commitments carry into commitments (`my-next-step` →
  `next-step`'s `my-next-step`).
- The first structure carries nothing. A structure needn't carry anything: a fresh question with
  "Given what we just did…" is often enough.

## 7. Time

- A string has 1–12 structures. Sum the minutes; leave ~10% slack for transitions.
- A step's `durationMs` is a **scale in tenths of a percent**: `1000` = as shipped, `500` = half,
  `1500` = one and a half times. Shorten long structures rather than dropping their solo steps.
- Under 30 minutes: one or two structures plus Next Step. Over two hours: plan a break between
  structures (a facilitator pause, not a structure).
- End every string on commitment: 15% Solutions, W3's now-what, Min Specs' first steps, or
  `next-step`.

## 8. Recipes

Validated starting points with invitations and carry-overs:
[`reference/recipes.md`](reference/recipes.md) — kickoff, retrospective, get unstuck,
risk check, choose among ideas, new team agreements, divided group, peer help, strategy check,
showcase. Adapt the invitations to the group; keep the shape.

## 9. The proposal

```json
{
  "id": "kebab-case-id",
  "title": "≤ 80 chars",
  "summary": "≤ 400 chars: what the group leaves with",
  "invitation": "the session-wide question",
  "steps": [
    { "structureId": "1-2-4-all", "invitation": "…", "run": "full", "carryOver": [] },
    {
      "structureId": "fifteen-percent-solutions",
      "invitation": "…",
      "run": "full",
      "carryOver": [{ "fromArtifact": "notes", "toArtifact": "solo-notes", "scope": "own" }]
    }
  ]
}
```

Send it as `propose_string { string }`. On refusal, read the error, fix the named field, and
propose again. Reply to the facilitator with the rationale and total minutes, then wait for the
next instruction.
