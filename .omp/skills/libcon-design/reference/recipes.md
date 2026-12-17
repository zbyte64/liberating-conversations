# Recipes

Starting strings for common situations. Each is a valid LS string (checked against
`lsStringSchema` and the shipped library's artifact ids). Adapt the invitations to the group;
keep the shape: open → diverge → converge → commit. Times are the shipped defaults before
scaling.

The builder already offers two starter templates with the same shape:
**Kickoff** (Impromptu Networking → 1-2-4-All → 15% Solutions) and **Retrospective**
(What So What Now What → 15% Solutions). Start from them when they fit.

---

## Get unstuck · ~31 min

The group keeps circling a problem. Find what is really in the way, then each person takes a
first move within their reach.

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
  `1-2-4-all`'s solo step long.
- **Large room (20–30):** prefer structures that run in parallel groups (1-2-4-All, W3, 25/10,
  Shift & Share) over ones that spotlight a few people (Wise Crowds).
- **Agents in the room:** solo and pair steps of 1-2-4-All and Impromptu Networking are
  `agents-excluded` by design; an agent facilitator keeps time there and works at the harvests.
