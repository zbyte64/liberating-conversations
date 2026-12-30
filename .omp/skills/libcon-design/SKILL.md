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

Every session then opens with the **frame step** (ADR 0058): the room agrees the plan, the
decision rule (every consent step needs each eligible person's answer; silence never agrees) and
any optional lazy-consent clause before the first structure runs. While the frame is open a
`propose_string` still amends the plan, and the proposer/design holder can add or remove the
lazy-consent clause; a new frame version clears every answer. A rule carried from an earlier run
is only an offer until this session's frame includes it. After the frame, changing the plan goes
through ADR 0054 process changes (`next-structure` / `frame-rule`), never a silent rewrite.

In an **agent assembly** (ADR 0073) agents are the deciding members and people watch: the
frame opens with "This is an agent assembly. Agents decide. People watch." and only agents
answer its consent. Design for held answers: set `reveal: 'gate'` on note steps whose cards
should be read together rather than one by one, so no agent reads another's card before
writing its own; consent and choice steps already default to held in an assembly. Never put a
step with `visibility: 'agents-excluded'` in an assembly string (it is refused at the frame),
and never rely on relay: agents answer their own frame and choices.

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

Ask in order; the first "no" is where to start. Every shipped structure declares the rungs it
serves (`serves` in its definition) and produces (artifact ids, most important first); the
builder uses the same ladder, suggests what goes next from what the last structure produces,
and pre-wires the carry-over. `libcon://catalog` lists the structures with their steps and
artifacts; `libcon://schema` has the definition schema.

| # | Question | If no, the group needs to… | Shipped structures |
|---|---|---|---|
| 0 | Do people know each other and why they're here? | connect and voice expectations | Impromptu Networking, Lean Coffee (for a talk-first round) |
| 1 | Do we share a purpose or goal? | name what matters and agree a direction | 1-2-4-All, Nine Whys, Statement Builder, Min Specs (purpose step), Generative Relationships STAR |
| 2 | Do we understand the situation? | see the facts and the whole portfolio | What So What Now What, Ecocycle Planning, Agreement & Certainty, Value Chain Map, Social Network Webbing, Fishbowl (hear an inner circle think aloud) |
| 3 | Do we know the real problem? | find what is actually in the way | Creative Destruction, Critical Uncertainties, Nine Whys, 1-2-4-All with a "what's stopping us" invitation |
| 4 | Do we have enough ideas? | generate widely, from everyone | 1-2-4-All, 25/10 Crowdsourcing, Brainwriting Round, Drawing Together, Lean Coffee |
| 5 | Have we tested the ideas? | get help and challenge without defensiveness | Troika Consulting, Wise Crowds, Shift & Share, Impact & Effort Map (see where ideas land) |
| 6 | Have we chosen? | prioritise visibly | 25/10 Crowdsourcing, Lean Coffee (held dot vote), Impact & Effort Map (placement), Consent Round, Brainwriting Round (budget chips), dots in 1-2-4-All / W3, Min Specs (sieve) |
| 7 | Does everyone know what they'll do? | commit, each within their own reach | 15% Solutions, Next Step, Consent Round (what all can live with), Focus-person review (development plan) |
| — | Are we divided? (any time) | hear the spread before seeking agreement | Folding Spectrogram, Consent Round, Spiral Journal (private first) |

Agents never vote, place cards, choose, consent or take a seat; a string that needs those moves
leaves them to the group, and the agent keeps the side boards. In a selection, an agent never
proposes or names a person; the proposal is derived from the room's nominations.

### 3a. How is the team doing?

A second ladder for team operating conditions (ADR 0045), asked in order the same way: the
first condition the team cannot answer "yes" to is where the work starts. Every structure that
tends a condition declares it in `tends` (up to three); `libcon://catalog` lists it, and the
builder's **How is the team doing?** picker filters by it.

| # | Condition | Question to ask | Structures that tend it |
|---|---|---|---|
| 0 | Roles | Do we know who does what and who decides? | Social Network Webbing, Next Step, Min Specs |
| 1 | Direction | Do we share a direction and know what matters most? | Agreement & Certainty, Critical Uncertainties, Ecocycle Planning, Impact & Effort Map, Nine Whys, Statement Builder |
| 2 | Support | Can we ask for help and get it? | Troika Consulting, Wise Crowds |
| 3 | Health | Can we be honest, disagree and recover without blame? | Creative Destruction, Fishbowl, Folding Spectrogram, Generative Relationships STAR, Spiral Journal, What So What Now What |
| 4 | Collaborate | Does our work fit together across people and teams? | Consent Round, Generative Relationships STAR, Impact & Effort Map, Lean Coffee, 1-2-4-All, Social Network Webbing, Value Chain Map |
| 5 | Communicate | Do we share what each other needs in time to act? | Fishbowl, Folding Spectrogram, Lean Coffee, Min Specs, Shift & Share |
| 6 | Recognition | Is good work seen and appreciated? | Shift & Share |

Use the stuck ladder for a piece of work the group is trying to move; use this ladder for a
team or a long-running room whose way of working together is the question.

## 4. Shipped structures at a glance

Ids are the `structureId`s. Minutes are shipped defaults; confirm exact steps, minutes and
artifact ids against `libcon://catalog` or the generated per-structure playbooks
([`../libcon-facilitate/reference/playbooks.md`](../libcon-facilitate/reference/playbooks.md):
promise, steps, prompts, `say` lines, facilitator notes, visibility and release ids).
"Carry in" is the artifact the first step collects (a carry-over's `toArtifact`); "Leaves" are
artifacts worth carrying out. A structure's `produces` lists its outputs most important first;
what it consumes is derived from its first step's carried, participant-writable artifacts, and
`accepts` names the earlier structures' outputs the builder may pre-wire a carry from (nothing
is pre-wired otherwise).

| structureId | Min | Best for | Carry in | Leaves |
|---|---|---|---|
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
| `lean-coffee` | 37 | let the group set the agenda: topics, held dot vote, timed rounds with a keep-going poll | `topics` | `topics` |
| `impact-effort-map` | 15 | sort options on effort × impact by independent placement, revealed together, then dot-pick | `options` | `placements`, `picks` |
| `consent-round` | 31 | decide what everyone can live with: proposals with driver and review date, clarifying questions, held reactions, consent (agree / not-yet / object), amendments with a strategy and a two-sided confirmation, a re-consent loop on unresolved proposals, and decisions recorded with their review date. Not-yet returns to questions; unanswered is never agreed; an async consent step must use gate silence `not-yet` | `proposals` | `proposals`, `decisions` |
| `selection-process` | 28 | choose a person for a role openly, on reasons, by consent: role and term → qualifications → held nominations grid → change round → published-rule proposal → consent → nominee answers last | (facilitator writes `role`) | `term`, `answer` |
| `proposal-forming` | 41 | shape a proposal from the room's knowledge: driver sentence with consent (loops back to its sentence) → four-zone info board → generative questions → attached ideas → one to three tuner seats draft through `writer: 'role'` → consent to the draft inside the structure (loops back to draft) | — | `proposals` |
| `picture-forming` | 21 | lighter proposal shaping: consented dimensions → ideas hung on dimensions → one or two synthesiser seats draft through `writer: 'role'` → consent to the draft inside the structure (loops back to draft) | — | `proposals` |
| `focus-review` | 23 | focus person's own review: self cards revealed first → reviewers' held cards (guests welcome) → focus person sums up last in a seat bound to the self holder and drafts improvement-plan cards through `writer: 'role'` → consent to the plan inside the structure (loops back to sum-up) | — | `proposals`, `sum-up` |
| `nine-whys` | 14 | deepen purpose or a problem with a self-attaching why-chain (depth 9, up to eight rounds) | `whys` | `whys` |
| `fishbowl` | 18 | an inner circle of five talks while the room listens; people take and free open seats | `question` | `observations`, `insights` |
| `brainwriting-round` | 18 | everyone builds silently on a routed card for three rounds, then spends budget chips (100 in 10-point steps) | `ideas` | `ideas`, `builds`, `budget` |
| `statement-builder` | 12 | assemble one group sentence: columns for who / what / why, per-slot dots pick the wording | `pieces` | `pieces`, `slot-dots` |
| `value-chain-map` | 30 | map components by evolution × visibility to users and link `depends-on` (Wardley, CC BY-SA) | `components` | `components`, `positions`, `dependencies` |
| `next-step` | 3 | closing commitments for any string; reviews the side boards | `my-next-step` | — |

Meeting structures (ADR 0053): `check-in` (one line each, no replies), `admin` (attendance,
duration, minutes approved, information, next date), `agenda` (topic queue with outcome tag and
time box, clarify, then consent to the whole agenda), `update-backlog` (a `side-boards` step for
the Parking lot and Decisions boards), `meeting-evaluation` (More of / Less of / Keep zones),
`read-back` (report item: read-back and short notes, no decision), `checklist-review` (people ×
recurring-actions grid, `own-row`), `metrics-review` (score survey, then read the spread),
`progress-notes` (only progress since last time), `agenda-labels` (short-label topic queue).

Always confirm ids, steps and default minutes against `libcon://catalog`; the library grows.

**Proposal forming, Picture forming and Focus-person review (recs 9–10).** Three structures
compose the existing primitives and carry their own consent step; the starter templates are
one-structure strings (do not chain another Consent Round's open `propose` step after them):

- `proposal-forming` (`proposal-forming` starter: Proposal forming) — write three Statement
  Builder slots for a driver sentence (`{conditions} leading to {effect}, which matters because
  {relevance}`), vote per slot, the facilitator records the assembled sentence verbatim in a
  versioned, facilitator-written card, then a consent choice on the purpose (`loop` back to
  `driver-sentence` while unresolved, max 3; the driver is `readOnly` in the consent step, so
  any change happens in `driver-sentence` and its version supersedes the old verdicts). The
  `driver-sentence` surface is `statement-builder` with `artifacts: ['driver-pieces',
  'driver-votes']`, reading the prior slot dots while the driver card stays writable in the
  composer. Fill a four-zone `template-board` (`constraints`, `resources`, `other-information`,
  `open-questions`); write held generative questions; hang held ideas on those questions
  (`attachTo`); then one to three people take the three open tuner seats themselves and draft
  `proposals` with `writer: 'role'` (the board rides read-only into the draft step; each tuner
  writes and edits their own cards — or one types for the group). The draft step's
  `facilitatorNote` says not to leave until someone has sat and written. The structure's own
  `consent` step uses `choice consent` over `proposals` with `loop` back to `draft` (max 3):
  an objection or not-yet returns to the tuners, an edit creates a new version, and the tuner
  confirms the amended text before the room consents again.
- `picture-forming` (`picture-forming` starter: Picture forming) — a lighter variant: held
  dimensions → per-card consent that the list is complete (`loop` back to `dimensions`, max 3;
  the copy says what per-card consent means) → held ideas attached to each dimension → one or
  two open synthesiser seats draft `proposals` through `writer: 'role'` → the structure's own
  `consent` step with `loop` back to `draft`. The draft `facilitatorNote` says not to leave
  until someone has sat and written.
- `focus-review` (`focus-review` starter: Focus-person review) — a sibling of Peer Appreciation
  led by the focus person. They take the single open seat in `self` to write `self-feedback`
  (did well / could improve, `writer: 'role'`, held with `reveal: 'step-end'`), so their own
  cards open first; the step's closed seat holders are recorded (`seatsClosed`, `openSeats[].closed`,
  ADR 0055). In `reviewers` everyone else writes `feedback` held, revealed together; the host
  invites the people the focus person names, and a guest invitation to `feedback` should set
  `readBack: { stepId: 'reviewers', artifactId: 'self-feedback' }` and use a room title naming
  the focus person. `GuestAsk.zones` carries the artifact's columns and the guest page sends
  `zone` on `postNote` (the engine also raises a guest post's zone into the store), so a guest
  can put a card in Did well / Could improve. In `sum-up` the role is
  `{ pick: 'open', seats: 1, sameAs: 'self' }`: only whoever held the self seat when that step
  ended — the focus person who opened the review — may take this seat and write `sum-up` and
  improvement-plan `proposals` through `writer: 'role'`. The structure's own `consent` step
  loops back to `sum-up` (max 3) on a not-yet or objection. A facilitator cannot free someone
  else's seat on a role-written step (`leaveSeat { peer }` is refused); the sitter leaves it
  themselves. In forming steps a facilitator may sit like anyone by taking a seat, and never
  picks who sits. **Never run it without the focus person asking**: there is no cadence or
  automatic start, the invitation is written in their voice, and the facilitator starts or
  advances the room only at their request. The engine cannot prove who asked for a start; the
  `sameAs` seat binding and role-writer gates ensure the sum-up and plan belong to whoever held
  the self seat, and that reviewers cannot edit them.

**Circle meeting and agenda expansion (`agenda`, `expands`, ADR 0053).** An `agenda` structure
proposes topics in a topic queue, clarifies questions on them, then consents to them card by card
with `choice consent` (looping back to clarification while unresolved). Its `topics` notes
artifact declares `topic: true`: the card's **author** sets `outcome` (`report` / `explore` /
`decide`) and `timeBoxMinutes` (1–120), via the room UI or `set_topic_outcome` /
`set_topic_time_box` (author only; never for someone else). The structure declares
`expands: { topics, consent, routes, defaultOutcome?, defaultMinutes?, minMinutes? }`; the
shipped rule is `report → read-back`, `explore → 1-2-4-all`, `decide → consent-round`, default
`explore` / 5 min, with floors 5 / 10 / 15 min. Untagged cards show those default values in the
queue. The engine derives the expansion deterministically from the consented cards: write order;
a card is agreed only when `consentStateOf` reports `agreed` (every eligible human agreed on its
current version, no not-yet or object; silence counts only under the room's lazy-consent rule
with a passed deadline); other cards are left out and counted; topic text is the entry
invitation; the time box is the card's minutes or default raised to the route's floor (clamped
1–120). On finishing the agenda structure the engine puts an `agenda-expansion` `StringProposal`
(with `base`, `entryIndex` and `detail`) in front of the room, and **the room consents to it**
(Agree / Not yet / Object in the room; eligible humans only — agents never answer).
Only once every eligible human agrees can a person accept it (`accept_proposal`, which
re-derives from the latest cards) and it runs; a not-yet or object blocks, and any member
objecting (`reject_proposal`) returns the room to the agenda's first step with the string
unchanged. Do not write an agenda expansion by hand or pre-list one item per topic: use `agenda`
with `expands`, and never reorder, retag or re-time a topic card for the group. The **Circle
meeting** starter (Check-in → ADMIN → Agenda → Update backlog → Meeting evaluation) and the
**Tactical meeting** starter (Check-in → Checklist review → Metrics review → Progress notes →
Agenda labels → Next Step triage → Check-in) show the two arcs. An entry's `timeBoxMinutes` is
an approximate budget (the engine scales the structure's steps to it, each at least 30 s); an
overrun is offered to the room, never forced.

**Selection Process (`selection-process`) as a building block.** Use it whenever the group
chooses a person for a role (facilitator, secretary, delegate, coordinator) or chooses a person
between options by reasons and consent: role sentence + term, qualifications with a consent
choice, a held nominations grid (people rows, `own-row`, a `person` Nominee column and a `Why`
text column), a held change round, a **derived proposal** computed by the engine from the final
tally (most nominations; a tie goes to a self-nominee; still tied: drawn by lot, and the
screen says so — the same draw across every step of one selection), a
held consent choice from everyone except the nominee (an unresolved consent loops back to the
change round), the nominee's own answer last (`writer: 'role'`, only the nominee writes it;
the carried consent is `readOnly`), and a term commitment with a due date owned by the role
holder. Never design a variant where the facilitator or an agent names the nominee: the
derived rule does that from the room's nominations, and `libcon://step` shows `selection`
(rule, tally, holder) and `roleHolders`. The same pieces compose into other designs: a `grid`
column with `cell: 'person'` picks a human from the roster (agents and guests are refused),
`roles.pick: 'derived'` derives a holder from a revealed grid, `writer: 'role'` restricts an
artifact to the step's role holders, and `readOnly: true` carries an artifact visibly frozen
(qualifications and frozen grids in `selection-process`).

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

**Describe each step by intention, tools and completion.** For a custom structure, or a step
whose prompt you rewrite, say three things: the step's *intention* (what the group gets from
it), its *tools* (what people write, place or choose), and when it is *complete*. Put the
intention and tools in `prompt`, and the completion in `facilitatorNote` and in the step's gate.
"Complete when nobody has more to add" is an async gate with `whenAllDone: true` where each
person may answer "Nothing more" (an empty card or a Pass), never the facilitator's sense that
the room is done.

**Preference first, tolerance second.** When a string both gathers preferences and decides,
put the preference step first and the consent step after it: nominate, then consent; react,
then object; vote, then agree. People say what they would choose, then whether they can live
with the result. A consent step placed before a held preference step asks people to accept
something they haven't weighed.

## 6. Carry-overs

`carryOver: [{ fromArtifact, toArtifact, scope }]` on a step moves cards from the previous
structure into this one, keeping their identity (same card, same author, same colour).

- `toArtifact` must be an artifact the later structure collects **on its opening step** (see
  "Carry in"); `fromArtifact` can be any artifact the earlier structure produced (its newest
  copy per card travels).
- `scope: "own"` moves each person's own cards (participant artifacts); `"group"` moves group
  artifacts.
- Carry notes into notes. Commitments carry into commitments (`my-next-step` →
  `next-step`'s `my-next-step`). A card without a slot never enters a slotted artifact.
- The first structure carries nothing. A structure needn't carry anything: a fresh question with
  "Given what we just did…" is often enough. The builder pre-wires a carry-over only when the
  next structure declares it `accepts` that output; otherwise the default is nothing.

## 7. Time

- A string has 1–12 structures. Sum the minutes; leave ~10% slack for transitions.
- A held ballot opens when its step ends (`reveal: 'step-end'`), so the next step always starts
  from what the group saw. Do not design a string that relies on a sealed ballot staying hidden
  after its step; `release` is for held non-ballots (or a ballot with `reveal: 'release'`), and
  a `reveal: 'never'` artifact (e.g. private takeaways) stays its author's alone everywhere.
- Do not put a vote, placement or consent step in a slot where an agent is expected to decide;
- the group decides, the agent only holds the process.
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
showcase, plus the starter strings for Proposal forming, Picture forming and Focus-person review. The same recipes ship as builder templates in
`packages/structures/src/templates.ts` (`buildTemplate`, `TEMPLATES`), including the carried
boards (`parking-lot`, `agreements`, `decisions`) the builder offers by default. Adapt the
invitations to the group; keep the shape.

## 8a. Primitives you can design with

The definitions are data; these declarations are the choices available when adapting a string
(or proposing a new structure):

- **Boards (`boards` and `surface.board`).** Every board is an SVG drawn as written in a
  sandboxed frame (ADR 0040, ADR 0044). A definition declares `boards: [{ id, title, svg, axes?, slots? }]`
  and a step names one with `surface.board`. Zones are declared on the notes artifact whose
  cards go in them: `zones: [{ id, label, prompt?, capacity? }]` (1–12); `capacity` is an
  optional WIP limit (1–50), counted per board as the mover sees it (same group on a
  group-visible step; held cards only for their author) — the engine refuses a new `moveNote`
  into a full zone (`zone-full`) and never evicts cards already there; `highlight` and
  `activeZone` name zone ids. Axes are declared on the board (`{ id, label, low, high }`) and
  used by `position`/`placement` artifacts; slots draw fixed text or the rank-th most-dotted card of an
  earlier `votes` artifact. Markup uses `data-zone`, `data-zone-role="spot"`, `data-axis` and
  `data-text` references (grammar in §8b); the room sets `data-active`/`data-lit`/`data-occupied`
  and the `--libcon-*` theme properties. Use `generate_board` to start a board and edit the SVG
  it returns: shapes are `grid { columns, rows? }` (columns or `row-column` cells),
  `plane { x, y, quadrants?, centre? }`, `spectrum { axis, stops? }`, `radial { arms }`,
  `rings { rings }` (2–4 zones centre outwards), `balance { goal, for, against }` (a goal spot
  between up to four zones per side), `story-arc { time, fortune, beats?, arc? }` (time ×
  fortune curve; `beats` are slot ids declared in the board's `slots`; `arc` is `dip`, `climb`,
  `peak` or `wave`) and `lanes { lanes, time }` (2–5 horizontal lanes with a shared time axis).
  The balance board draws no weight totals (cards have no per-card score); `gridBoard` covers
  columns and cells, while `lanesBoard` is the horizontal lanes-plus-time form.
  `template-board`, `axis-board`, `placement-board`, `topic-queue`, `network-map`,
  `chain-ladder` (`surface.direction`) and `bundle-board` draw cards on boards;
  `surface.artifacts` limits what a surface reads.
- **Card sources (`sources`).** A `notes` artifact may declare `sources: 'optional' | 'required'`:
  each card then takes a `source: { url?, cite? }` (ADR 0074 §1) — an `https` link only (no
  credentials, at most 500 characters), a one-line plain-text citation (at most 120 characters),
  or both; a `required` board refuses a card without one and `editNote` takes `source: null` to
  clear it when optional. A source belongs to the card's author: an agent never adds or changes
  one on someone else's card (D4), only relays the author's own words and source with
  `onBehalfOf`. Readable lines show `cite, host` (the host is always visible beside a cite) and
  nothing fetches a source — no previews, favicons or unfurls.
- **Bundles (`part-of`, `wholes`, `bundle-board`).** A `links` artifact may declare
  `relations: ['part-of']` and `wholes: '<zoneId>'`, a zone of its `between` notes artifact.
  `from` is the part and `to` the whole: the whole must sit in the `wholes` zone and the part
  must not; the engine refuses moving a whole with parts out of the zone or a part into it
  (`moveNote`), and caps a whole at 12 parts (`BUNDLE_PART_MAX`) while a part may belong to any
  number of bundles. Anyone who may write the links artifact may bundle (no `organize`
  capability needed): bundling is the group's act, not an agent's reading (D4). Use the
  `bundle-board` surface (valid only on a step whose surface reads a links artifact with
  `wholes`): parts show "in N bundles", bundles list their parts as chips, and links whose end
  was torn off are skipped. Dragging a part onto a bundle or choosing "Add to bundle…" sends
  `link` with `part-of`; a chip's × sends `deleteNote`.
- **Custom structures (`x-` ids).** A string may carry its own definitions in
  `structures: [StructureDefinition]` (at most six), each with an id starting `x-`;
  `attribution.authors` is free text and `url` is optional. The host validates every plan; a
  variation of a library structure is a custom structure that keeps the original authors and
  URL and says what changed in `note`. See §8b for a worked example.
- **Placement (`placement`).** Cards of a notes artifact placed on 1–2 axes: participant scope
  means everyone places every card independently; group scope means the group places together.
  Held by default and revealed together; the view shows spread (min/max, outliers), never just a
  mean. Use it for judgments of position (impact × effort, evolution × visibility, agreement ×
  certainty) instead of a single score.
- **Categorical and budget decisions.** `choice` (2–8 options per card; `consent: true` fixes
  `agree` / `not-yet` / `object`, where no objection = agreed). `votes` can spend a budget
  (`allocation` up to 100 in `step`-point chips, `perSlot` for sentence columns) and is held
  until the step end by default. Use consent when the bar is "can everyone live with this?",
  not "who wins".
- **Chains (`attachTo` self-reference, `depth`).** Cards hang on earlier cards of the same
  artifact (Nine Whys, build-on rounds); cap the chain so the conversation cannot stall.
- **Routing (`routing`).** `action: 'rate'` (25/10) or `'build'` (Brainwriting, where the new
  card must hang on the card routed to the writer); `deal: 'rotate'` (seat shift) or `'shuffle'`
  (deterministic derangement per round, never your own card).
- **Sentence composer (`prefix`, `slots`, `sentence`, per-slot votes).** Each card fills one slot
  column; votes pick the most-supported wording per slot and the surface assembles the sentence.
- **Open seats (`roles.pick: 'open'`, `seats` 1–8).** A fishbowl circle, a tuner/synthesiser pair
  or a single focus-person seat that people join and leave themselves (a facilitator may free a
  seat for someone away, except on a step with a `writer: 'role'` artifact where the sitter
  leaves it themselves); agents never sit. Seats are per step, so a repeated role step needs its
  holder to take the seat again; `roles.sameAs: '<stepId>'` (ADR 0055) binds a later open seat
  to whoever held that earlier open step's seats when it ended, recorded at step end so a
  departure or rekey keeps the record. `writer: 'role'` limits an artifact to the seated people
  (or the step's rotate/chosen/derived holder); `hiddenFrom: 'role'` hides it from them;
  `readOnly: true` freezes a carried artifact. Never pick who sits.
- **Side boards (`boards`).** 0–3 string-level boards (`parking-lot`, `agreements`, `decisions`
  shipped) outlive every step and structure, are visible to agents too, and are reviewed in
  Next Step. Offer `parking-lot` when the session will generate off-topic items. A board with
  `keep: true` is a **ledger board** (ADR 0046): only entries their own author marks Keep go
  into the room's ledger file for the next run; others' entries stay theirs (never mark Keep
  for someone). Open commitments from the run go into the ledger too. A facilitator can bring
  a ledger file in before starting a string, and a bridge `--ledger <path>` can keep the plain
  JSON file for a long-running room.
- **Review dates, retirement and board zones (ADR 0051).** A kept decision can carry
  `review: "YYYY-MM-DD"`; when the date arrives the room and the steward see it under "Due for
  review", and the group decides whether to keep, re-date or retire it (`status: "retired"` stays
  in the ledger as record). Mark the Decisions board `keep: true` on a string that records
  decisions by consent, so agreed decisions enter the ledger and carry forward (`review` and
  date fields are UTC; a consent rule is created and retired only by consent decisions,
  never by an ordinary board note). A board may
  declare `zones` (1–12, the same shape as notes zones: `{ id, label, prompt?, capacity? }`): the
  builder's "Add a shipped board" list includes the **Governance backlog** preset
  (`governance-backlog`, `keep: true`, zones Driver → Requirement → Proposal → Decision →
  Review) for an async governance board that lives between runs.
- **Cadence (`cadence`).** A string can repeat on a schedule: `cadence: { every: 'day' | 'week'
  | 'fortnight' | 'month', start: 'hand' | 'auto', asker?: 'rotate' }` (ADR 0048). Reach for it
  on retros, check-ins and weekly updates. Mark the boards whose entries should outlive a run
  `keep: true` and write commitments as promises: kept entries and open commitments carry into
  the next run with their owners; everything else stays in each run's export. Default to
  `start: 'hand'`; `asker: 'rotate'` hands each run's opening question to the next human in
  join order. Starter templates ship without cadence; set it when the string repeats.
- **Commitment v2.** `due` asks for a by-when date; `joinable` lets others add themselves as
  helpers (never to their own commitment).
- **Chains of compatibility.** A structure declares `serves` (up to three stuck rungs),
  `produces` (outputs in priority order) and `accepts` (earlier outputs it can take in); the
  builder suggests next structures and pre-wires carry-overs only for accepted outputs whose
  kinds match. `tends` (up to three team conditions) feeds the builder's second ladder, §3a.

## 8b. A custom structure with an SVG board (worked example)

Suppose the room needs to sort cards into **now, next and later** on a three-column board.
Custom structure ids start with `x-`; the definition travels in the string's `structures` list.

1. Ask for a starting board with `generate_board`:

   ```json
   { "shape": "grid", "columns": ["now", "next", "later"] }
   ```

   It returns `{ "shape": "grid", "svg": "<svg …>" }`. Edit the SVG freely: a board is at most
   48 KiB, and all boards of one string at most 192 KiB. Other shapes are `plane`, `spectrum`,
   `radial`, `rings` (`{ shape: "rings", rings: ["why", "how", "what"] }`), `balance`
   (`{ shape: "balance", goal: "goal", for: ["drivers"], against: ["blockers"] }`),
   `story-arc` (`{ shape: "story-arc", time: "time", fortune: "fortune", beats: ["beat-one"],
   arc: "dip" }`) and `lanes` (`{ shape: "lanes", lanes: ["show", "tell"], time: "time" }`).
   For a story arc, declare each beat in the board's `slots` as `{ id, text }` or
   `{ id, from: { artifact, rank } }` so `data-text="slot.<id>"` resolves. The markup contract:

   - `data-zone="id"` on any element marks a zone; `data-zone-role="spot"` on a zone makes it an
     overlay spot (a card is in it only when its centre is inside its bounding box).
   - `data-axis="id"` on `line`, `polyline` or `path` marks an axis: 0 at the path start, 1 at
     its end.
   - `data-text` references `zone.<id>`, `zone.<id>.prompt`, `axis.<id>.label|low|high` or
     `slot.<id>`. Whatever text the element holds is shown until the room fills the word, and
     stays if the reference resolves to nothing; write the id as the fallback.
   - The room sets `data-active`, `data-lit` and `data-occupied` on zone elements and
     `--libcon-ink`, `--libcon-paper`, `--libcon-accent`, `--libcon-font` on the frame root; use
     them (with readable fallbacks) so the board works in both themes.
   - The board renders in `<iframe sandbox="allow-same-origin">` under CSP
     `default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:` — no
     scripts, no external images/fonts/CSS, `<style>` and SMIL allowed.

2. Put the SVG in `boards`, declare the zone words once on the notes artifact, and point the
   step at the board. This definition is valid on its own:

   ```json
   {
     "id": "x-where-next",
     "title": "Where next",
     "summary": "Sort each card into now, next or later, then talk through the first column.",
     "invitation": "What should we do now, next and later?",
     "attribution": { "authors": "Our team", "note": "Custom structure for this session." },
     "boards": [
       {
         "id": "where-next",
         "title": "Now, next and later",
         "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 600 400\"><style>.z{fill:var(--libcon-ink,#12141c);fill-opacity:.03;stroke:var(--libcon-ink,#12141c);stroke-opacity:.2;pointer-events:all}[data-zone][data-occupied] .z{fill-opacity:.08}[data-zone][data-lit] .z{fill:var(--libcon-accent,#ffc21a);fill-opacity:.16}[data-zone][data-active] .z{fill:var(--libcon-accent,#ffc21a);fill-opacity:.24}.t{fill:var(--libcon-ink,#12141c);font:700 18px var(--libcon-font,system-ui)}</style><rect width=\"600\" height=\"400\" fill=\"var(--libcon-paper,#eef0f5)\"/><g data-zone=\"now\"><rect class=\"z\" x=\"20\" y=\"20\" width=\"170\" height=\"360\" rx=\"16\"/><text class=\"t\" data-text=\"zone.now\" x=\"105\" y=\"56\" text-anchor=\"middle\">now</text></g><g data-zone=\"next\"><rect class=\"z\" x=\"215\" y=\"20\" width=\"170\" height=\"360\" rx=\"16\"/><text class=\"t\" data-text=\"zone.next\" x=\"300\" y=\"56\" text-anchor=\"middle\">next</text></g><g data-zone=\"later\"><rect class=\"z\" x=\"410\" y=\"20\" width=\"170\" height=\"360\" rx=\"16\"/><text class=\"t\" data-text=\"zone.later\" x=\"495\" y=\"56\" text-anchor=\"middle\">later</text></g></svg>"
       }
     ],
     "steps": [
       {
         "id": "sort",
         "title": "Sort into now, next and later",
         "prompt": "Write each item on a card, then drag it into now, next or later.",
         "grouping": { "kind": "all" },
         "durationMs": 300000,
         "artifacts": [
           {
             "id": "cards",
             "kind": {
               "kind": "notes",
               "zones": [
                 { "id": "now", "label": "Now", "prompt": "Do it this week.", "capacity": 3 },
                 { "id": "next", "label": "Next", "prompt": "Do it after now." },
                 { "id": "later", "label": "Later", "prompt": "Revisit when it matters." }
               ]
             },
             "scope": "participant",
             "carry": "own",
             "label": "Card"
           }
         ],
         "surface": { "component": "template-board", "board": "where-next", "artifacts": ["cards"] }
       }
     ]
   }
   ```

3. Send a string document whose `structures` array contains that complete definition object
   (alone, or beside library steps) and whose `steps` names it — e.g. the string `id`,
   `title`, `summary`, `invitation`, `steps: [{ "structureId": "x-where-next", "run": "full",
   "carryOver": [] }]` and `structures: [<the definition from step 2>]` — then propose it with
   `propose_string { string }`. The host validates every plan: a changed library structure must
   take an `x-` id, and an `x-` definition resolves only from the string that carries it.

   A step may also declare `speakingOrder: { seconds?, noPass? }` (`seconds` 5–3600) to show
   the room's spoken-round companion pre-armed for that step: everyone sees who speaks in
   turn, and the facilitator starts it. The order follows the room's published rule (rotating
   starter, alternating direction, human members present only); a designer never fixes who
   speaks first. Use `noPass: true` for a round where passing is not allowed. The companion
   stores no words — the conversation stays in the call.

## 9. The proposal

A string document may also declare `boards: [{ id, label, prompt? }]` (up to three). Keep board
ids kebab-case; shipped ids are `parking-lot`, `agreements` and `decisions`. Structures run
with SVG boards (`boards` + `surface.board`), custom `x-` definitions in `structures`, resolved
held ballots (`held`/`reveal`) and the primitive declarations above; `libcon://schema` carries
their JSON Schemas.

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
