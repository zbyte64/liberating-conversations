# Recipes

Starting strings for common situations. Each is a valid LS string (checked against
`lsStringSchema` and the shipped library's artifact ids). Adapt the invitations to the group;
keep the shape: open → diverge → converge → commit. Times are the shipped defaults before
scaling.

The builder ships every situation recipe below as templates (`TEMPLATES` in
`packages/structures/src/templates.ts`): **Kickoff**, **Retrospective**, **Get unstuck**,
**Risk check**, **Choose among ideas**, **New team**, **Divided group**, **Peer help**,
**Strategy check**, **Showcase**, **Decide together**, **Find our purpose**, **Team health
check and retro**, **Bring alignment**, **Blameless failure review**, **Tell our story**, **Proposal
forming**, **Picture forming** and **Focus-person review**. The
builder also offers string-level side boards (`parking-lot`, `agreements`, `decisions`), on by default in the
recipes: they carry across every step and are reviewed in Next Step. Start from a template when
it fits and adapt the invitations; pick the decision primitive deliberately (placement, held
vote, consent, budget chips).

The second-batch templates in brief (ids are their `TEMPLATES` entries):

- **Team health check and retro** (`team-retro`) — Team Pulse Check → Lean Coffee → 15%
  Solutions. Start from an anonymous pulse, talk through the next steps it suggests, then each
  person picks a change within their reach.
- **Bring alignment** (`bring-alignment`) — Nine Whys → Min Specs → Consent Round. Purpose,
  then the few principles it needs, then proposals tested for consent.
- **Blameless failure review** (`blameless-review`) — What So What Now What → 15% Solutions.
  Review a failure without blame, name what kind of failure it was, and choose one small change
  each; the Now What cards seed 15% Solutions.
- **Tell our story** (`group-story`) — Critical Uncertainties → Statement Builder. Build the
  futures the group might face, then assemble who/what/why into one sentence that holds in each.
- **Proposal forming** (`proposal-forming`) — Proposal forming. Consent to a driver sentence
  (looping back to the sentence on an unresolved consent), fill four information zones, write
  generative questions with ideas attached, let one to three volunteers take the tuner seats
  and draft through `writer: 'role'`, then consent to the draft inside the structure (looping
  back to the tuners on an unresolved consent).
- **Picture forming** (`picture-forming`) — Picture forming. Consented dimensions, ideas hung
  on each dimension, one or two synthesisers take the open seats and draft, then consent to the
  draft inside the structure. Both forming starters are one structure; do not chain a second
  Consent Round's open propose step after them.
- **Focus-person review** (`focus-review`) — Focus-person review. The focus person asks for
  the review and takes the single open seat to write their own cards first; reviewers (guests
  welcome) write held cards revealed together; the focus person sums up last in a seat bound to
  the self holder and drafts improvement-plan cards, then the room consents to the plan inside
  the structure. Never run it without the focus person asking.

---

## Get unstuck · ~31 min

The group keeps circling a problem. Find what is really in the way, then each person takes a
first move within their reach. Swap the opening for **Nine Whys** (`nine-whys`, 14 min) when
the block is about purpose or a stuck why-chain, or for **Lean Coffee** (`lean-coffee`, 37 min)
when the group should set the questions themselves (held dot vote, then a timed round per
topic with a keep-going poll).

```json
{
  "id": "get-unstuck",
  "title": "Get unstuck",
  "summary": "Name what is really in the way, choose the barrier that matters most, and leave with a first move each person can make without waiting.",
  "invitation": "What is really stopping us from moving forward, and what can we do about it ourselves?",
  "steps": [
    {
      "structureId": "1-2-4-all",
      "invitation": "What is really stopping us from moving forward on this? Name the barrier, not the symptom.",
      "run": "full",
      "carryOver": []
    },
    {
      "structureId": "fifteen-percent-solutions",
      "invitation": "Looking at the barriers we named, what is one thing you can do about them yourself, starting this week?",
      "run": "full",
      "carryOver": [{ "fromArtifact": "notes", "toArtifact": "solo-notes", "scope": "own" }]
    },
    { "structureId": "next-step", "run": "full", "carryOver": [{ "fromArtifact": "my-next-step", "toArtifact": "my-next-step", "scope": "own" }] }
  ]
}
```

## Risk check before launch (premortem) · ~53 min

For a purpose-level risk check, **Nine Whys** deepens what makes the failure matter before
Creative Destruction runs; keep the worst result concrete.

```json
{
  "id": "risk-check",
  "title": "Risk check before launch",
  "summary": "Imagine the launch has failed, find what we already do that would cause it, and stop those things with small first steps.",
  "invitation": "It is three months after launch and it went badly. What made it fail, and what are we doing now that would cause that?",
  "steps": [
    {
      "structureId": "creative-destruction",
      "invitation": "It is three months after launch and it failed badly. What is the worst result, and what are we doing now that would bring it about?",
      "run": "full",
      "carryOver": []
    },
    { "structureId": "next-step", "run": "full", "carryOver": [] }
  ]
}
```

## Choose among ideas · ~29 min

Many possible directions; let the room surface and rank bold ideas, then act on the strongest.
The facilitator writes the challenge (a how-might-we question works well) in 25/10's first step.
Use **Brainwriting Round** (`brainwriting-round`, 18 min) instead when ideas should build on
others silently: three routed build rounds, then 100 budget points in 10-point chips. Or use
**Impact & Effort Map** (`impact-effort-map`, 15 min) to place options independently on effort
× impact (held, revealed together) and dot-pick the quick wins. **Consent Round**
(`consent-round`, 13 min) fits when the room must agree on one proposal rather than rank many.
**Lean Coffee** (`lean-coffee`, 37 min) lets the group choose and timebox its own topics.

```json
{
  "id": "choose-ideas",
  "title": "Choose among ideas",
  "summary": "Everyone writes one bold idea, the room scores them blind, and each person picks a first move on the ideas that rose to the top.",
  "invitation": "How might we meet this challenge, and which ideas does the room back?",
  "steps": [
    { "structureId": "25-10-crowdsourcing", "run": "full", "carryOver": [] },
    {
      "structureId": "fifteen-percent-solutions",
      "invitation": "Your own idea is on your board. Given the ideas the room scored highest, what is one step you could take yourself this month?",
      "run": "full",
      "carryOver": [{ "fromArtifact": "ideas", "toArtifact": "solo-notes", "scope": "own" }]
    }
  ]
}
```

## New team: how we'll work together · ~90 min

**Statement Builder** (`statement-builder`, 12 min) turns the group's working agreement into
one sentence (who will what so that why, per-slot dots); **Consent Round** (`consent-round`,
13 min) checks that nobody objects to the resulting proposals (agree / not-yet / object).

```json
{
  "id": "team-agreements",
  "title": "New team: how we'll work together",
  "summary": "Meet each other, look honestly at how we collaborate, agree the minimum rules we all keep, and leave with commitments.",
  "invitation": "What do we need from each other to do our best work together?",
  "steps": [
    {
      "structureId": "impromptu-networking",
      "invitation": "What do you hope this team will be like to work in, and what are you worried about?",
      "run": "full",
      "carryOver": []
    },
    { "structureId": "generative-relationships-star", "run": "full", "carryOver": [] },
    {
      "structureId": "min-specs",
      "invitation": "What must we always do, and never do, to work well together?",
      "run": "full",
      "carryOver": []
    },
    { "structureId": "next-step", "run": "full", "carryOver": [] }
  ]
}
```

## Divided group: hear the spread first · ~46 min

**Consent Round** (`consent-round`, 13 min) is the decision after hearing the spread: cards
with `agree` / `not-yet` / `object`, where no objection means agreed, and objected cards are
reworked with attached notes. **Fishbowl** (`fishbowl`, 18 min) works when a few people need
to think aloud in an inner circle of open seats while the room observes and writes
observations; people take and free seats themselves.

For a contested question. Nobody argues for agreement until everyone has seen where people
stand and talked with someone far from them.

```json
{
  "id": "hear-the-spread",
  "title": "Hear the spread before deciding",
  "summary": "See where everyone stands on three statements, talk with someone who stands far away, then work out together what would let us move.",
  "invitation": "Where do we stand, and what would let us move forward together?",
  "steps": [
    { "structureId": "folding-spectrogram", "run": "full", "carryOver": [] },
    {
      "structureId": "1-2-4-all",
      "invitation": "Having heard people who stand far from you, what would let us move forward together?",
      "run": "full",
      "carryOver": []
    },
    { "structureId": "next-step", "run": "full", "carryOver": [] }
  ]
}
```

## Peer help · ~71 min

```json
{
  "id": "peer-help",
  "title": "Peer help on real challenges",
  "summary": "Warm up in rotating pairs, then help each other in trios: each person brings one challenge and keeps what they take away.",
  "invitation": "What challenge would you like help with?",
  "steps": [
    {
      "structureId": "impromptu-networking",
      "invitation": "What is a challenge you're carrying right now that others might help with?",
      "run": "full",
      "carryOver": []
    },
    { "structureId": "troika-consulting", "run": "full", "carryOver": [] }
  ]
}
```

## Strategy check · ~114 min as scaled (159 at full length)

**Value Chain Map** (`value-chain-map`, 30 min) is the strategy-map piece: components placed
by group on evolution × visibility to the user, linked with `depends-on` (adapted with
attribution from Simon Wardley's CC BY-SA 4.0 material).

Portfolio first, then the uncertain future, then personal moves. Long, so the two big structures
run at 70% (`durationMs: 700`); split across two sessions if the group needs the full time.

```json
{
  "id": "strategy-check",
  "title": "Strategy check",
  "summary": "Map everything we do on the Ecocycle, work out which futures we must be ready for, and each choose a first move.",
  "invitation": "What should we grow, keep, and let go of, given the futures we might face?",
  "steps": [
    { "structureId": "ecocycle-planning", "durationMs": 700, "run": "full", "carryOver": [] },
    { "structureId": "critical-uncertainties", "durationMs": 700, "run": "full", "carryOver": [] },
    {
      "structureId": "fifteen-percent-solutions",
      "invitation": "Given the strategies that hold up in every future, what is one thing you can start yourself?",
      "run": "full",
      "carryOver": []
    }
  ]
}
```

## Showcase and feedback · ~78 min

A **Fishbowl** (`fishbowl`, 18 min) can replace a plenary discussion after the station rounds:
open seats for the presenters, outer room observing and contributing insights.

```json
{
  "id": "showcase",
  "title": "Showcase and feedback",
  "summary": "Volunteers present their work at stations, small groups rotate through and leave feedback, and everyone names what they'll take forward.",
  "invitation": "What are we working on, and what would make it better?",
  "steps": [
    { "structureId": "shift-and-share", "run": "full", "carryOver": [] },
    { "structureId": "next-step", "run": "full", "carryOver": [] }
  ]
}
```

---

## Adapting a recipe

- **Shorter:** drop warm-ups before dropping solo steps; scale durations; end with `next-step`.
- **Charged topic:** put `spiral-journal` first (private, share only what you circle), or keep
  `1-2-4-all`'s solo step long; a **Consent Round** lets the group object without voting people
  down.
- **Large room (20–30):** prefer structures that run in parallel groups (1-2-4-All, W3, 25/10,
  Brainwriting Round, Shift & Share) over ones that spotlight a few people (Wise Crowds, a
  Fishbowl with 3–8 seats).
 - **Agents in the room:** solo and pair steps of 1-2-4-All and Impromptu Networking are
   `agents-excluded` by design; an agent facilitator keeps time there and works at the harvests.
   Agents never vote, place cards, choose, consent or take a seat; they may maintain the side
   boards (`parking-lot`, `agreements`, `decisions`), which everyone including agents can read.
- **Sources and bundles (ADR 0074):** declare `sources: 'optional' | 'required'` on a `notes`
   artifact to let (or require) each card to carry a `{ url?, cite? }` source — an `https` link
   only (≤500 chars, no credentials), a one-line citation (≤120 chars), or both — and declare a
   `links` artifact with `relations: ['part-of']` plus a `wholes` zone of its `between` notes
   artifact to bundle fragments many-to-many (at most 12 parts per whole, a part in any number
   of bundles; `bundle-board` surface). A source belongs to its card's author; bundling is the
   group's act (D4) — an agent never adds or changes a source on someone else's card or
   bundles as its own reading.
- **Side boards:** turn on the ones the session needs; they persist across every step and
  structure and are reviewed in `next-step` (open items first).
