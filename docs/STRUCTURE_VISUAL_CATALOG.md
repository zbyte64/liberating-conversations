# Structure visual catalog

What each Liberating Structure looks like and what participants manipulate, so every
structure gets a purpose-built visual surface instead of a generic canvas.

**Why this document exists.** After using the app it became clear that the structures need
to be rooted in visual elements users interact with (see `docs/ISSUES.md`: "Interface is
cluttered without a graphical UI"). The first attempt at structure surfaces (Phase 7, first
pass) drew ladder rails over the old panels and missed the intent entirely: one overwritable
note per person, earlier notes gone from view, guests unable to see their own notes after the
solo step, and a screen full of buttons and labels irrelevant to the task. This document is
now the **binding specification** for the redo: §1–§2 define the material (sticky notes), the
clutter budget, and the motion grammar; every surface is reviewed against them, and a
wiring-only pass does not count.

Our contrast with Miro and Excalidraw is about *chrome, not feel*. They hand every group the
same infinite board and every tool, and the facilitator must draw the structure onto it. We
do the opposite — each structure ships only the visual elements it needs, pre-arranged, and
the engine drives them. But the material itself should feel like theirs: paper cards you can
pick up, drag, stack, and tear off, with motion that makes the structure legible. The board
is the structure, not a container for it — and it should be a place people want to touch.

**Sources and license.** Every structure page on
[liberatingstructures.com](https://www.liberatingstructures.com/) was reviewed on
2026-12-01 (43 structures; the site's menu counts 43 including the recently added ones —
Open Space Technology survives only on the archived site, and TRIZ is now published as
Creative Destruction). Descriptions below are adapted from the published pages under
CC BY-SA 4.0; each entry links its canonical page. Follow `docs/CONTENT_GUIDELINE.md` when
copying any of this into definitions or UI. Published timings are suggestions, not product
defaults (guideline rule 7).

**How to read an entry.** Each structure lists:

- **Published setup** — time, minimum size, and the flow of steps as the page describes it.
- **Visual elements** — the spatial layout and artifacts participants see and touch
  (chairs, walls, cards, templates, lines, diagrams).
- **Interactions** — what participants physically do to those elements.
- **Digital surface** — our recommendation for the minimal structure-specific UI: what to
  render, what to let people manipulate, and what to leave out. Recommendations are ours,
  not LS text.
- **Model fit** — what the current schema (`packages/structures/src/schema.ts`) already
  expresses, and what is missing. Grouping kinds today: `solo`, `pairs`, `groupsOf`,
  `merge`, `rotatePairs`, `all`. Artifact kinds today: `notes`, `list`, `votes`,
  `commitment`. Steps carry prompts, timers, visibility, and carry-over.

---

## 1. Design stance: structure-specific boards, not a whiteboard

| | Miro / Excalidraw | This app |
|---|---|---|
| Surface | One infinite canvas, same for every activity | One purpose-built board per structure (or per step) |
| Tools | Full toolbar: shapes, pens, frames, connectors, everything | Only the interactions the current step needs |
| Layout | Facilitator draws the template by hand before the session | Template is the structure definition; it renders pre-arranged |
| Flow | Manual: facilitator announces steps, people move themselves | Engine advances steps, re-groups, moves artifacts, runs timers |
| Clutter control | None — everything stays on the board | The clutter budget (§1.4): elements appear when their step starts and retire when it ends |
| Feel | Tactile: drag, drop, stack, scribble, tear off | **The same tactile feel** (§2.1–§2.3) — this is what we borrow |

### 1.1 What we borrow, and what we don't

Borrow from Miro/Excalidraw: the sticky note as the universal artifact; direct manipulation
(grab a card, move it, drop it on another); the sense that the board is a shared physical
space; motion that shows where things came from and where they went. Do **not** borrow: the
infinite canvas, the toolbar, freeform drawing tools, or any control the current step does
not need. A participant in the solo step of 1-2-4-All should see a prompt and a board of
their own stickies — not a roster, not a harvest wall, not voting dots, not a step counter
paragraph.

### 1.2 A view is declared, not inferred

Steps already declare `views`; extend the model so a step (or structure) declares a
*surface* — which visual component renders it and which artifact kinds feed it. Adding a
structure stays "definition file + optional view components" (ROADMAP Phase 3 exit
criterion); the engine never learns structure-specific rendering.

### 1.3 Physical gestures become state, not pixels

"Client turns their back" (Troika) is a visibility/mute state, not a drawing. "Stand on the
line" (Folding Spectrogram) is a position value on a rendered axis. Translate the gesture;
do not simulate the room.

### 1.4 The clutter budget (binding, per surface)

Every surface declares what a **participant** sees during a step, and nothing else renders
inline. The default inventory:

1. **The prompt** — one card, large, the only prose on screen.
2. **The board** — the step's artifacts as manipulable cards (§2.1).
3. **The composer** — always ready at the board's edge; Enter posts; no Save button.
4. **The timer** — one ring or slim bar; never duplicated elsewhere on screen.
5. **Who I'm with** — names or color chips of my current group, and only when the group is
   larger than one.
6. **The step's own affordances** — e.g. the share flip (15%), the held seal (Chatterfall),
   the dot on a card (1-2-4-All's foursome pick). Nothing generic.

What must **not** render inline for a participant: the roster, capability strings, other
groups' tables, "step 2 of 4" text (the surface's own progress mark replaces it), the
activity log, export/history controls, facilitator buttons, structure summaries, attribution
(an info drawer holds it). Facilitator controls live in a console drawer, collapsed to
timer + next-step by default; the roster and scopes open on demand.

Rules of thumb, enforced in the Playwright clutter audit:

- At most ~6 visible interactive controls on a participant screen during a step.
- No information appears twice (one timer, one prompt, one home for my notes).
- Every label earns its place: if removing it would not confuse a first-time participant,
  remove it.
- Progressive disclosure across steps: elements appear when their step starts and retire
  when it ends; prior-step content stays visible only when the structure needs it (W3's
  dimmed rungs), never as chrome.

### 1.5 Companion mode constrains every surface

ROADMAP Phase 9 requires a ~360–420px layout beside a video call. Every surface below must
degrade to a narrow column: boards become a vertical flow of cards with drag-to-reorder
(§2.1), matrices scroll or collapse to one quadrant at a time, fixed templates fit the screen
whole (a "Zoom in" control keeps their readable size and scrolls sideways), canvases zoom-to-fit.
Design the narrow form first.

Under 48rem the room shows the **column view** by default (ADR 0057): every step is one column
of prompt cards, each followed by the notes that answer it, and a fixed template or plane
collapses to its zones as groups with a "Move to…" menu in place of a drag. The board view
(the fitted diagram with its zoom) stays one switch away in the View sheet, at every width.

---

## 2. Visual vocabulary

The recurring elements across all 43 structures, with the structures that use them. Build
these as shared components; a structure view composes them.

| Element | What it is | Structures |
|---|---|---|
| Prompt card | Invitation or step question, displayed large; sometimes a fill-in sentence template | All; templates in Wicked Questions, 9 Whys, WINFY, Grief Walking, Mad Tea |
| Personal note space | "My paper": private writing area per participant | 1-2-4-All, 9 Whys, Wicked Questions, Appreciative Interviews, Creative Destruction, 15% Solutions, Wise Crowds, Min Specs, HSR (none), Spiral Journal, Network Relationship Patterns, Grief Walking, Critical Uncertainties, Simple Ethnography, Integrated~Autonomy, Panarchy |
| Group work surface | Shared notes/list area scoped to one small group | Most small-group structures |
| Harvest wall | Plenary aggregation surface where group output is posted and read by all | 1-2-4-All, Wicked Questions, Appreciative Interviews, Creative Destruction, Min Specs, W3, DAD, Critical Uncertainties, Agreement & Certainty, Social Network Webbing, Panarchy, P2P, SKW |
| Chatterfall | Everyone types, nobody submits until the signal; then all entries land at once | 1-2-4-All, 9 Whys, Mad Tea/Calm Tea, Wise Crowds, Panarchy, STAR, Critical Uncertainties, Improv Prototyping (published as an online alternative throughout) |
| Sticky-note tokens | Movable, color-coded notes placed on a template or wall | Ecocycle, Panarchy, P2P, Social Network Webbing, Options Place, Principles Walk-Around, Agreement & Certainty, Critical Uncertainties, SKW, Design Storyboards |
| Fixed template | Pre-drawn diagram participants fill: zones, axes, loops, fields | Ecocycle (two loops), Panarchy (nested levels), P2P (five petals), STAR (compass), Agreement & Certainty (2×2), Critical Uncertainties (2×2), Integrated~Autonomy (A/B/C), W3 (ladder/nested shapes), Network Relationship Patterns (ten diagrams), Design Storyboards (storyboard), SKW (six sections) |
| Spectrum line | One axis with labeled extremes; each person is a point on it | Folding Spectrogram; STAR compass axes are the same mechanic on four axes |
| Stations | Named places participants move between, each with its own content | Shift & Share, Options Place, Principles Walk-Around, Grief Walking |
| Spotlight / fishbowl | Inner circle speaks, outer circle observes; roles swap | Wise Crowds, UX Fishbowl, WINFY, Celebrity Interview, Improv Prototyping, Talking with Pixies |
| Role badges | Named seats inside a group: client/consultant, host/scribe, elder/youth, pixies | Troika, Wise Crowds, Helping Heuristics, DAD, Future~Present, Talking with Pixies, Celebrity Interview, Options Place |
| Dot voting / rating | Spend dots, or rate 1–5, or applaud | 25/10, Wicked Questions, Critical Uncertainties, Panarchy |
| Breakout board | Grid of session slots people post into and self-select from | Options Place (Open Space on the archived site) |
| Card routing | Cards passed, swapped, or sifted between people | 25/10 (blind swaps), Celebrity Interview (question cards to host) |
| Drawing canvas | Freeform marks: five symbols, spiral, sketches | Drawing Together, Spiral Journal, Design Storyboards (sketching) |
| Network map | Nodes and connecting lines on zoned paper | Social Network Webbing, Network Relationship Patterns (reference diagrams) |
| Turn object | A token that grants the floor and is passed around | Conversation Café |
| Timer + signal | Round countdown and the switch/rotate/go cue | All; load-bearing in Impromptu Networking, Troika, Mad Tea, 25/10, Helping Heuristics |

### 2.1 The sticky note (binding specification)

The note is the universal artifact. Every `notes` artifact is a **board of note cards**,
never one overwritable text field. Each note has:

- **Identity** — a stable id, an author, a color, a position, and a *born-step* (provenance:
  which rung of the structure created it). Identity survives carry-over, export, and rejoin.
- **Paper feel** — a soft-shadowed card, slight rotation jitter (±2°) so a board looks
  hand-placed, a warm palette. Color is per author by default (consistent across steps, so
  "Ada's yellow" is recognizable at the harvest) with a per-note override. Cards size to
  their text up to a cap; a long note expands on tap instead of truncating.
- **Add** — the composer sits at the board's edge, always ready. Enter posts a card that
  pops in beside it, immediately draggable. No modal, no Save button, no ceremony.
- **Edit** — tap/click a card to edit it in place (the card itself becomes the input);
  Enter or blur commits, Esc cancels. Editing one note never touches another. This holds for
  every card a person may edit on every surface, the facilitator's pinned challenge, purpose
  and statement included: no Edit or Clear button sits beside a card, and clearing one is its ×.
- **Move** — drag a card anywhere on its board. Position is shared state: the group sees
  the same arrangement. Free placement, overlap allowed, last-touched on top; double-tap
  brings a card forward. Authors move their own notes; surfaces may let group members
  rearrange shared cards (1-2-4-All's pair/quartet board does).
- **Delete** — a tear-off: drag to the board's tear strip, or the small × on hover/focus.
  The card tears away and an undo toast holds it for a few seconds. Deletion is removal
  with memory, never a silent overwrite.
- **Stack / cluster** — drop one card on another to stack them; a stack fans out on tap.
  Agent clustering (`organize` scope) produces the same stacks, so human and agent
  arrangement are one mechanic.
- **Provenance mark** — a small corner glyph shows the rung a note was born on (1/2/4/All,
  or the W3 rung). It travels with the note, so the harvest can be traced back to a person
  and a moment without a report.
- **Held notes** — a Chatterfall submission renders sealed (face-down) to everyone but its
  author until the release; the release is a cascade (§2.3), not a list refresh.
- **Keyboard** — Tab to cards, arrow keys nudge position, Enter edits, Delete tears off,
  Ctrl+Z undoes. Every gesture has a key path.
- **Touch** — long-press lifts a card, drag moves it, tap edits; identical semantics.
- **Narrow form (360px)** — the board degrades to a vertical flow of cards in placement
  order with drag-to-reorder. Free placement becomes ordering; no note is ever hidden or
  collapsed away.

### 2.2 Boards and carry-over: one continuous space

- **Carry-over is the visual story.** In 1-2-4-All the same cards visibly travel from my
  board into the pair board, then the quartet board, then the wall — animated, keeping
  color and provenance, never re-typed. The schema's `carry` field models it; the view
  must expose **every** note a person wrote (full history, all steps), not just the last
  value. "My notes" is a board that follows me, including for guests, including in round 2.
- **Widening merges boards.** When a group widens (pair → quartet), the new members' cards
  glide into the same board; when it narrows or rotates, cards travel with their owners.
  The board is one continuous space across the structure, not a sequence of screens.
- **Silence and withholding are states.** Troika's turned back, Wise Crowds' camera-off,
  HSR's respectful silence, Chatterfall's held Enter, Grief Walking's private writing: the
  UI needs explicit "listening only", "held", and "private" states, not just input boxes.

### 2.3 Motion grammar

Motion exists to make the structure legible, not to decorate. One vocabulary, shared by
every surface; all of it collapses to instant state changes under `prefers-reduced-motion`
(with a brief highlight so the change is still noticed).

| Event | Motion | Feel |
|---|---|---|
| Note added | Card pops in with a slight settle and rotation | ~150 ms, paper landing on a table |
| Note moved | Follows the pointer live; shadow lifts while held, settles on drop | Direct, no easing lag |
| Note deleted | Tear-off: card crumples/slides off, undo toast appears | ~200 ms |
| Carry-over / step advance | Cards lift and glide to their new board region; provenance marks fade in | 400–600 ms, the structure happening |
| Regrouping (pairs, rotation) | Owner tiles shuffle to new seats; cards travel with them | 400–600 ms |
| Chatterfall release | Held cards flip face-up and cascade onto the wall, staggered 30–50 ms apart | ~1 s total, the "waterfall" |
| Finding a partner (Impromptu) | Brief shuffle of tiles before the new pair settles | ~600 ms, anticipation |
| Timer ends | One gentle pulse of the ring/bar | 300 ms, a cue not an alarm |
| Share flip (15%) | Card turns to its public face; shared cards fly to the wall | ~300 ms |

Rules: no animation longer than ~1 s except the cascade; nothing moves without a state
change behind it; motion never blocks input (a card can be grabbed mid-glide); the same
event always uses the same motion, across structures.

---

## 3. Catalog

Order follows the site's Structures menu. Entries marked **[v1]** ship today
(`packages/structures/src/library.ts`); **[backlog]** names ROADMAP §5 candidates.

### 1-2-4-All [v1]

<https://www.liberatingstructures.com/1-2-4-all>

- **Published setup:** ~15 min, min 4, no upper limit. Intro (1) → solo reflection (1) →
  pairs (2) → quartets (5) → plenary harvest (7). Online alternative for the harvest:
  Chatterfall. Variation: 1-3-All.
- **Visual elements:** no prescribed artifact — chairs, tables, paper optional. The visual
  content is the *configuration itself*: 1 → 2 → 4 → all. Online: breakout rooms plus a
  chat column of held ideas.
- **Interactions:** reflect silently, write, share and build in pairs, merge pairs into
  quartets keeping ideas distinct, harvest a few ideas to the whole room.
- **Digital surface:** one continuous **sticky-note board that widens**, not four screens
  of boxes. Solo: my board, the prompt, an always-ready composer — I write as many notes
  as I want. Pairs: my notes stay exactly where I left them and my partner's cards glide
  in beside them (their color, their provenance); we rearrange, stack, and build on each
  other's cards on the same board. Quartet: the second pair's cards join; the group picks
  one or two to bring to the room by putting dots on the cards themselves — the most-dotted
  card is the pick, and the same tap takes a dot back. No drag target, no second composer.
  Harvest: the
  wall fills by Chatterfall (held notes release as a cascade) while my own board stays
  visible and editable beside it. The ladder is a slim 1→2→4→All progress mark, not a
  panel. The per-rung screen is exactly the clutter budget (§1.4): prompt, board,
  composer, timer, who I'm with — nothing else.
- **Model fit:** grouping `solo → pairs → merge(4) → all` exists. Missing — the Phase 7
  reopen: the **multi-note artifact model** (today `notes` is one overwritable text per
  owner, so earlier notes are lost and carry-over moves only the last value); note
  identity, position, and edit/move/delete commands; full-history carry with provenance;
  the board component and its motion (§2.1–§2.3); the Chatterfall cascade on release.

### Impromptu Networking [v1]

<https://www.liberatingstructures.com/impromptu-networking>

- **Published setup:** ~20–25 min, min 4. Intro with two silent questions (3) → three
  4–5 min pair rounds with a new partner each time → plenary sharing (3). Online: trios so
  nobody is alone.
- **Visual elements:** no materials, no written artifact. The "network" is the visible web
  of people re-pairing; open floor, standing pairs.
- **Interactions:** reflect, walk to a new partner, talk, listen, rotate twice, share.
- **Digital surface:** a **partner card** that feels like sitting down with someone: the
  partner's name on a large color tile facing mine, the two questions as big prompt cards,
  a round timer ring around the pair, and a **connection trail** — a thread of partner
  chips that grows each round (the network made visible). Between rounds, a brief animated
  shuffle ("finding your next partner") where tiles slide to new seats (§2.3).
  Speech-first: no composer unless the facilitator opts in; the screen is the pair, not a
  form. Nothing else renders (§1.4).

### 9 Whys [Phase 8a]

<https://www.liberatingstructures.com/nine-whys>

- **Published setup:** ~25–30 min, min 2; configuration is 1-2-4-All. Solo list of my
  activities (1) → pairs interview "Why is that important to you?" up to nine times,
  interviewer writes a 3–5 word purpose title and asks permission to share (7 each way) →
  optional quartets (5) → plenary mosaic of titles via Chatterfall (5) → shared purpose and
  next steps (5).
- **Visual elements:** face-to-face chairs, no tables; paper each; the written **purpose
  titles** are the artifact; plenary "vivid mosaic" of titles; optional purpose-statement
  template ("The purpose of our work is to ___ so that ___ can ___…").
- **Interactions:** write activities, interview, listen, name/title, switch roles on a
  broadcast cue, post titles without names, discuss.
- **Digital surface:** an **interview ladder** — my activity list, then the partner's
  answers stacked as a why-chain (up to nine rungs), then a title field the interviewer
  fills. A permission toggle before the title can be shared. Harvest: an anonymous **title
  mosaic** (tiles, no names). The ladder is the visual; no canvas.
- **Model fit:** grouping exists (`solo → pairs → merge → all`). Missing: role switch
  mid-step (interviewer/interviewee), a structured why-chain artifact (ordered list with a
  fixed prompt per rung), consent-to-share flag, anonymous posting.
- **Built (ADR 0035):** ships as `nine-whys` (14 min): a purpose card, eight 1-minute
  why-chain rounds, then a room share. Cards self-attach into a chain (`attachTo` itself,
  `depth` 9) drawn as a downward `chain-ladder`; writing past the depth or off the chain is
  refused (`invalid`/`unknown-note`), and only the chain's owner can attach into it. The
  ladder offers Why? on the viewer's own chain's last card; the Share step is read-only and
  highlights each chain's last card. Share is optional by design — nobody must reach nine.

### Wicked Questions

<https://www.liberatingstructures.com/wicked-questions>

- **Published setup:** ~30 min, min 2. Solo list of forces (3) → circle two opposed truths
  (2) → template explained (2) → draft "How is it that we ___ while simultaneously ___?"
  (5) → groups of 4–6 refine (10) → plenary: record the most dramatic questions where all
  can see (3) → vote top three by applause/"arrrghs" (2).
- **Visual elements:** paper each; displayed sentence template and examples; two circled
  truths per person; a shared visible list of recorded questions (flip chart / whiteboard).
- **Interactions:** list, circle, draft from a template, refine in groups, record visibly,
  react/vote.
- **Digital surface:** a **tension picker**: my forces as chips; select two; they snap into
  the sentence template to form a draft question card. Group step: question cards on a
  shared surface with a "make it more wicked" reaction. Harvest: ranked question wall with
  reaction counts as the vote.
- **Model fit:** `list` + `notes` cover capture; grouping exists. Missing: select-two
  mechanic, sentence-template artifact (structured text with slots), reaction-based voting
  (current `votes` is dot allocation, which could serve).

### Appreciative Interviews

<https://www.liberatingstructures.com/appreciative-interviews>

- **Published setup:** ~55–75 min, min 2. Pairs (trios online) interview on a success
  story, 7–10 min each way, interviewer notes conditions/assets (15–30) → quartets: each
  retells their partner's story, listeners note patterns (15, F2F) → plenary insights on a
  flip chart (10–15) → dig deeper: how do we invest in these assets? (10).
- **Visual elements:** knee-to-knee chairs, no tables; paper each; flip chart per group;
  handwritten conditions/assets notes; plenary flip chart of patterns.
- **Interactions:** interview, tell, take notes, retell someone else's story, listen for
  patterns, chart insights.
- **Digital surface:** a **story card** per pair: storyteller's name, the interviewer's
  notes field, and a conditions/assets chip list extracted during the interview. Quartet
  step: the two story cards side by side, each presented by the *other* person (the retell
  is the point — show whose story it is and who is telling). Harvest: pattern wall.
- **Model fit:** grouping exists. Missing: attributed artifacts ("notes about X, written
  by Y"), a conditions/assets tag list, retell ordering.

### Creative Destruction (TRIZ) [Phase 8]

<https://www.liberatingstructures.com/creative-destruction>

- **Published setup:** ~50–55 min, any size. Refine the "worst possible result" (5) → solo
  list everything that would guarantee it (3) → groups of 4–7 combine lists (10) →
  reckoning: which of these do we actually do? (10) → destruction: decide what to stop +
  first steps (10) → plenary share stop-lists and commitments (10–15).
- **Visual elements:** paper each; flip chart/whiteboard per group; three sequentially
  displayed instructions; a combined "worst result" list and a derived "stop doing" list.
- **Interactions:** write, merge lists, compare against reality, decide, commit, share.
- **Digital surface:** a **three-column reckoning board**: "guarantee failure" list →
  checkbox column "we do this" → "stop doing" list with a commitment attached to each
  stopped item. Items visibly move left-to-right as the steps advance; the middle column
  is the interaction (toggling recognition), not free text.
- **Model fit:** `list` + `commitment` exist; grouping exists. Missing: per-item state
  transitions (list item → flagged → stopped-with-commitment), i.e. artifacts whose entries
  carry status, not just text.

- **Built (Phase 8):** `packages/structures/src/creative-destruction.ts` on the
  `reckoning-board` surface (`apps/web/src/lib/surfaces/ReckoningBoard.svelte`). The worst
  result is pinned on every later step. Solo ways are private until the group combines them.
  Marking a way "we do" moves it to the middle column for the whole group; destruction marks
  ways "stop" and names a first step for each. Share shows the room's stopped ways with their
  first steps. At 360px the columns stack in reading order.

### 15% Solutions [v1]

<https://www.liberatingstructures.com/15-percent-solutions>

- **Published setup:** no header timing; steps total ~25 min. Intro (1) → solo list of what
  I can do now (5) → groups of 2–3 share (6–9) → peer coaching: clarifying questions,
  confirm the speaker really has the power to act, may ask permission to share (11) →
  plenary: a few share an inspiring solution (2).
- **Visual elements:** chairs for 2–3, no tables; paper each; personal written list of 15%
  actions.
- **Interactions:** write, share, ask clarifying questions, coach, check authority, request
  permission, share.
- **Digital surface:** **my 15% board** — action stickies I add, rearrange, and tear off
  like any board (§2.1). Two gestures live on the card itself: a "within my control"
  stamp (a corner toggle that visibly marks the card during coaching) and a **share flip**
  (the card turns to its public face; only flipped cards fly to the harvest wall). The
  group surface shows each member's board with a per-card question thread — coaching
  happens on the cards, not in a separate panel. The 85/15 framing is a one-line header,
  not a chart.
- **Built (run-through fixes):** the stamp reads **"No permission needed"** and the flip
  **"Bring to my group"**, explained in one line by the composer, because "within my control"
  and "share" read as toggles that did nothing. Cards are a notes board (edit, tear off),
  private while written alone. "Bring to my group" is the card's `shared` status and the group
  step carries only shared cards (`carryStatus`), so a card kept back never reaches the group
  or the room. The consultation step shows the group's brought cards beside mine, with an
  attached group-visible `help` notes artifact on each brought card (the group and facilitators
  see it), a read-only "Kept with you" strip of the author's kept-back cards, and an "Offer
  help on this card" composer under each card. The closing step writes "My next step" as one
  card beside the room's.

### Troika Consulting [Phase 8]

<https://www.liberatingstructures.com/troika-consulting>

- **Published setup:** ~30–35 min, min 3. Reflect on challenge + help needed (5) → trios:
  client presents (1–2) → consultants ask questions only (1–2) → client **turns away**
  (camera off, muted) and listens while consultants discuss (4–5) → client turns back,
  gives takeaways (1–2) → repeat so each is client once → plenary (2). Variations: nest
  with 15% Solutions; Q-storming; Speed Troika.
- **Visual elements:** three chairs, no tables; the key spatial gesture is the client's
  turned back / blacked-out video tile. No written artifact.
- **Interactions:** present, question, listen silently, turn away/back, advise, rotate
  roles three times.
- **Digital surface:** a **troika seat map**: three seats, the client seat visibly "turned"
  during consultation (their tile dimmed/muted, a listening indicator). A role timer walks
  the seats: present → questions → turned → takeaways. Consultants get a shared scratch
  pad; the client sees only "listening" until turn-back. Rotation is automatic per round.
- **Model fit:** `groupsOf(3,3)` exists; rounds exist. Missing: **roles within a group**
  with a rotation schedule, and a per-role visibility/mute state (the turned back). This is
  the flagship case for role-aware views.
- **Built (Phase 8):** `packages/structures/src/troika-consulting.ts` on the `troika-seats`
  surface: the client rotates by `roles`, the consultants' ideas are `hiddenFrom: 'client'`
  during consult and reach the client at the turn-back, and the client keeps an author-only
  takeaways pad (`reveal: 'never'`, VISUAL_LIBRARIES.md §4.6). Five rounds (every person in a
  group of five is client once); a round no group has a client for (round 4 with only trios)
  is skipped and announced, so a room of three runs three rounds. The plenary insights wall
  is held (sealed) until the facilitator releases it.

### What, So What, Now What? [v1]

<https://www.liberatingstructures.com/what-so-what-now-what>

- **Published setup:** ~20–40 min, min 4. Three rounds, each solo → groups of 5–7 →
  plenary: What? (facts) → So What? (meaning, patterns) → Now What? (actions). The W3
  ladder visual is displayed at intro; one flip chart accumulates across rounds. Variation:
  insert "What If?" between So What and Now What.
- **Visual elements:** the **Ladder of Inference** graphic (observable data → What → So
  What → Now What); the W3 template of three nested shapes (outer = observations, middle =
  meanings, inner = actions); one shared flip chart; paper each.
- **Interactions:** observe, write, share in breakouts, chart facts, infer, hypothesize,
  decide actions.
- **Digital surface:** a **three-rung ladder of sticky-note lanes** filling bottom-up:
  facts (round 1) stay visible — dimmed but readable — under meanings (round 2), under
  actions (round 3). The notes are the same cards as everywhere else (§2.1): draggable
  within the active rung, tap to edit; prior rungs are read-only but never hidden, and a
  prior note can be pulled up into the active rung as a starting point (a copy). Once the
  step moves on, the copy's card on the filled rung says "from {name} · {rung}". Filled
  rungs above the active one sit in one bounded scroll region, so the active rung keeps
  its height. The ladder itself is the diagram — no separate rail, no step counter.
  The nested-shape template is an alternative harvest view: actions nested inside meanings
  inside facts, showing the derivation. Optionally a fourth "What If?" rung.
- **Built (run-through fixes):** every rung is a notes board. The shared rungs ("What we
  saw", "So what it means") are ordered by dots, and a card from a lower rung is dragged (or
  brought up with its button) onto the active board as the bringer's own editable copy. The
  room's "Now What" step shows the next-step cards and lets anyone claim one; claimers'
  names sit on the card. In a room too small to split, the group steps are skipped
  (`skipWhenWhole`): the room step is the same conversation. The facilitator's console says
  which steps the next advance skips and why, and the step the room lands on carries a short
  note saying what was skipped.

### Discovery and Action Dialogue (DAD)

<https://www.liberatingstructures.com/discovery-and-action-dialogue>

- **Published setup:** ~35–80 min, min 2, groups of 5–7. Name a **host** (runs the
  conversation, does not answer) and a **scribe** (notes, may answer) (3) → the Magnificent
  Seven questions displayed (5) → one question at a time, equal time, host signals moves
  (15–60) → plenary: scribes share "wow" stories and next steps (5) → who else to invite
  (3).
- **Visual elements:** the table of the **seven DAD questions** with each question's
  purpose is the core material; displayed question list; scribe's notes; named roles.
- **Interactions:** convene, assign roles, ask/answer one question at a time, note-take,
  signal transitions, tell wow stories, volunteer, name invitees.
- **Digital surface:** a **question stepper**: seven question cards, one active at a time
  with its own timer; the scribe's notes attach to the active question; host controls
  (advance, equal-time indicator). Role badges for host/scribe. Harvest: per-question
  highlights, volunteers and invitees as named chips.
- **Model fit:** `groupsOf(5,7)` exists. Missing: intra-group roles (host/scribe), a
  fixed question sequence as step content (seven sub-prompts with per-question timers),
  volunteer/invitee name capture.

### Shift & Share [Phase 8]

<https://www.liberatingstructures.com/shift-and-share>

- **Published setup:** ~70–90 min, min 10. Presenters identified, audience split into
  groups, one per presenter (2) → 5–8 **stations**: presenter talks 5–7 min, audience
  questions/feedback 3–4 min, rotate (9–12 min per round, up to 7 rounds) → plenary: a few
  share an inspiring idea (2). Online variation: presenters rotate through fixed breakout
  rooms instead of audiences.
- **Visual elements:** stations spaced apart, each with a display/visual area; chairs per
  station; a steps slide.
- **Interactions:** present, display visuals, listen, ask, give feedback, walk/rotate
  between stations.
- **Digital surface:** a **station map**: one card per presenter (name, topic, their visual
  — an image or shared note space), audience counts per station, and a rotation control
  that moves audience groups (or presenters, per the online variation) on the timer.
  Feedback notes attach to the station visited. This is the first structure needing
  *many parallel groups with content per group* rather than one shared surface.
- **Model fit:** grouping can express "one group per presenter" only as `groupsOf`;
  missing: presenter role, station artifacts owned by a group but visitable by others,
  scheduled rotation of groups across stations (a rota, not re-pairing).

- **Built (Phase 8):** `shift-and-share` runs 16 steps: the `stations` step (presenters write a station card), then seven rounds of `present` (6 min) and `feedback` (4 min) on the `stations` grouping, then the plenary (the ideas wall). The audience is dealt across the stations once and moves one station on each round, so every group visits every station. The station map (`station-map`) shows the station cards with the feedback slips hanging on them, a rail of stations with audience counts, and a marker for the viewer's current station; feedback notes stay on the presenter's card as the audience moves on. Not built: the online breakout-room variation.

### 25/10 Crowdsourcing [Phase 8]

<https://www.liberatingstructures.com/25-10-crowdsourcing>

- **Published setup:** ~20–25 min, min 15; published as F2F-only. Solo: boldest idea +
  first step on an index card (5) → mill and swap cards blindly with each person passed
  (2–3) → read held card, rate 1–5 privately on the back, raise card; five rounds (5) →
  sum the five scores (2) → countdown from "Who has a 25?" until the top ten surface
  (3–5) → wrap-up (2).
- **Visual elements:** open floor, no chairs; index cards with scores on the reverse;
  cards raised overhead; a visible countdown from 25.
- **Interactions:** write, walk, swap cards without looking, rate, sum, raise cards, count
  down aloud.
- **Digital surface:** a **card mill**: my idea card; each round the engine hands me a
  random other card (blind swap — I never see my own card's scores), I rate it 1–5, pass
  it on. After five rounds a **score reveal**: cards ranked by total, a countdown
  animation from 25 landing on the top ten. The physical milling becomes randomized
  routing; the raised card becomes the reveal.
- **Model fit:** `votes` is dot allocation, not 1–5 rating; missing: rating artifact kind,
  anonymous card routing (swap without author identity), per-card score aggregation and
  ranked reveal. The engine's RNG injection makes the routing deterministic-testable.
- **Built (Phase 8):** `packages/structures/src/twenty-five-ten.ts` on the `card-mill` surface. The challenge is a facilitator-written, group-carried artifact pinned above the cards in every step. Ideas are written alone. Five one-minute rounds deal each card blind to one rater per round: `packages/engine/src/routing.ts` orders the cards by one per author and offsets each rater by the round, so with six or more people nobody is handed the same card twice, and nobody is handed their own. Scores stay held until the countdown releases them; the countdown counts from 25 down and reveals the ten top totals. Keys 1–5 score the routed card. Not built: the physical swap and the spoken countdown.


### Wise Crowds [Phase 8]

<https://www.liberatingstructures.com/wise-crowds>

- **Published setup:** ~25–55 min, min 10; ~20 min per client. Solo jot a challenge (1) →
  a client picks 3 consultants, joins them at the front (spotlight) → client describes
  (2), consultants clarify (2), others observe → client **turns around / camera off**
  while consultants advise building on each other (7) → observers in 2–3s share
  observations (4) → plenary insights (4) → client faces forward, takeaways (1) → repeat
  for up to 3 clients. Variation: small-group version, everyone is client and consultant.
- **Visual elements:** central ring of 3–4 chairs with satellite clusters; video spotlight
  plus breakouts; paper each.
- **Interactions:** write, move to front, question, advise, turn back/camera off, note,
  break into satellites, rotate client role.
- **Digital surface:** a **spotlight stage**: client + consultants highlighted center,
  everyone else dimmed as observers with a private observation note. The client's
  turned-around state (same mechanic as Troika). Then observers fan out into small-group
  surfaces, then a harvest. Client queue shows whose turn is next.
- **Model fit:** missing: spotlight view (a subset of `all` with speaking rights),
  client-chosen consultants (participant-selected grouping), observer-only role, client
  rotation across rounds. Shares the turned-back state with Troika — build once.
- **Built (Phase 8):** `packages/structures/src/wise-crowds.ts` on the `spotlight-stage`
  surface: the select step takes volunteers' challenges and the client order, each round's
  client picks up to three consultants (`spotlight` command, `pick: 'chosen'`), the client
  turns away during consult while advice stays hidden from them until takeaways, observers
  share observations in satellite groups without the spotlight people, and the insights and
  closing walls run as held Chatterfalls released by the facilitator. The client's takeaways
  are author-only (`reveal: 'never'`) and never appear in another person's summary or export.

### Min Specs [Phase 8]

<https://www.liberatingstructures.com/min-specs>

- **Published setup:** ~40–50 min, min 4. Solo: everything we must/must-not do — "max
  specs" (1) → groups of 4–5 combine lists (6) → test each against the purpose, **cross
  off** anything unnecessary (15) → optional second elimination pass (10) → plenary:
  consolidate one final min-specs list (15) → first steps (2). Variation: the second
  purpose test — "if you followed all min specs except this one, could you still achieve
  the purpose?"
- **Visual elements:** long "max specs" lists edited by striking items out, converging to
  one consolidated wall list; paper each; example max-to-min chart.
- **Interactions:** write, combine, strike through, read aloud, consolidate.
- **Digital surface:** a **spec sieve**: the combined list where each item is struck
  through (with a reason) or kept; a live counter "47 max specs → 6 min specs"; kept items
  flow to the consolidated wall. The strike-through is the interaction — deletion with
  memory, not a delete button. The purpose statement stays pinned as the test criterion.
- **Model fit:** `list` exists. Missing: per-entry status (kept/struck + reason), list
  merge across groups, consolidation into a single shared list (a harvest that edits, not
  just posts).

- **Built (Phase 8):** `packages/structures/src/min-specs.ts` on the `spec-sieve` surface
  (`apps/web/src/lib/surfaces/SpecSieve.svelte`). Each spec is kept or struck through; a strike
  may carry a reason, names its striker, and can be restored. The purpose stays pinned, and the
  live counter reads "N max specs → M min specs". Every spec not struck carries into the second pass
  and consolidation. At 360px the struck pile is a closed `details`.

### Improv Prototyping

<https://www.liberatingstructures.com/improv-prototyping>

- **Published setup:** ~20 min per round, min 9. Volunteers plan a scene (3) → players act
  the challenge, everyone observes (5) → whole-group debrief via 1-2-4-All naming
  successful/unsuccessful "chunks" (3) → observer groups assemble chunks into a new
  prototype, pick performers (5) → plenary performances; repeat until good enough (3–5
  per scene). Variations: creative director; applause-o-meter judging.
- **Visual elements:** open stage at front; observer clusters; optional props; **no drawn
  artifacts — the prototype is the enacted scene**.
- **Interactions:** act, plan, observe, name chunks aloud, select volunteers, perform,
  judge/applaud.
- **Digital surface:** a **stage + chunk board**: spotlight for the performers (video stays
  in the companion call), and a board of named "chunks" tagged works/doesn't-work that
  groups drag into a new prototype sequence. The chunk board is the only written artifact;
  performance itself is not simulated.
- **Model fit:** missing: spotlight (shared with Wise Crowds), chunk artifacts with
  works/fails tags, group-composed sequences (ordered artifact assembled from a pool),
  applause/reaction judging.

### Helping Heuristics

<https://www.liberatingstructures.com/helping-heuristics>

- **Published setup:** ~15–20 min, min 3 (trios). Everyone keeps one role — client, coach,
  observer — for all four rounds: Quiet Presence → Guided Discovery → Loving Provocation
  → Generative Shaping, each with a fixed prompt (1–2 min each; longer online) → trio
  debrief: client 1, coach 1, observer 3 min → plenary takeaway. The Patterns-and-Prompts
  figure is displayed. Variations: add neutral/blocking extreme patterns; trios choose
  roles after the first cycle.
- **Visual elements:** trios, no tables; the four-patterns figure; no other artifacts.
- **Interactions:** speak, listen, ask fixed prompts, accept/block offers, observe and
  note accepting/blocking, debrief.
- **Digital surface:** a **pattern card deck**: four cards, one active per round, each
  showing the coach's exact prompt and the client's instruction; role badges fixed for the
  cycle; the observer gets a simple accepting/blocking tally sheet. Round timer drives the
  deck.
- **Model fit:** `groupsOf(3,3)` + rounds exist. Missing: fixed roles across rounds
  (Troika rotates, this one holds — the role model must support both), per-round prompt
  cards, observer tally artifact.

### Conversation Café

<https://www.liberatingstructures.com/conversation-cafe>

- **Published setup:** ~45–75 min, min 5, groups of 5–7. Each group chooses a **talking
  object** passed hand to hand (online: pass by naming the next person) → four rounds:
  First Impressions (1 min each) → Reflections (1 min each) → Open Chat (20–40) →
  Takeaways (5–10) → Six Agreements displayed, a group host enforces them → plenary.
  Variation: paper/flip chart per group for insights in text and drawings.
- **Visual elements:** small tables; one talking object per group; Six Agreements poster;
  optional paper/flip chart.
- **Interactions:** hold and pass the object, speak in turn, listen, host/remind,
  optionally draw/write.
- **Digital surface:** a **talking-token ring**: seats around a table, the token visibly
  held by one seat; "pass" moves it (holder names the next person online). Round banner
  (Impressions/Reflections/Open/Takeaways) with per-turn timer; the Six Agreements pinned
  as a collapsible card. Optional group note space.
- **Model fit:** `groupsOf(5,7)` exists. Missing: turn token state (who holds the floor,
  pass action), per-turn timers inside a step, agreements as pinned reference content.
- **Built (ADR 0035, Lean Coffee variation):** ships as `lean-coffee` (37 min): everyone
  writes topics, introduces them, then a held dot vote orders the queue (`topic-queue` with
  a grid of To discuss / Discussing / Discussed). Each 6-minute round discusses the next
  ranked topic and ends in a public keep-going / move-on `choice` poll the facilitator acts
  on with `extendTimer` or `advanceStep`. The turn token and six agreements remain unbuilt.

### User Experience Fishbowl [Phase 8a]

<https://www.liberatingstructures.com/user-experience-fishbowl>

- **Published setup:** ~35–70 min, min 15. Inner circle of 3–7 "fish" with direct
  experience converse — good, bad, ugly; no speeches, talk to each other (10–25) → outer
  circle in 3–4s forms observations and questions (4) → plenary Q&A: outer asks, fish
  answer (10–25) → W3 debrief (10–15). Online: outer circle posts questions in chat while
  inner talks.
- **Visual elements:** inner circle of chairs surrounded by outer clusters; microphones;
  observers take notes.
- **Interactions:** sit inner/outer, converse, observe, note, huddle, ask, answer, debrief.
- **Digital surface:** a **fishbowl view**: inner-circle tiles active center, outer ring
  dimmed with a private question box; questions queue visibly and are promoted to the Q&A
  phase. Phase banner: talk → huddle → Q&A → debrief. The inner/outer split is a
  visibility-and-speaking-rights state, not a drawing.
- **Model fit:** missing: inner/outer partition of `all` (a spotlight variant where the
  outer group is everyone else), question queue artifact, phase-gated speaking rights.
  Shares the spotlight primitive with Wise Crowds/Improv/Celebrity Interview.
- **Built (ADR 0035):** ships as `fishbowl` (18 min): a facilitator-framed question, an
  open circle of five seats (`roles.pick: 'open'`, `takeSeat`/`leaveSeat`), and a harvest
  of observations and insights. `spotlight-stage` draws the circle; agents never sit, and a
  full circle refuses `takeSeat` until a seated person frees a chair. The question queue of
  the full UX Fishbowl remains unbuilt.

### Heard, Seen, Respected (HSR)

<https://www.liberatingstructures.com/heard-seen-respected>

- **Published setup:** ~30 min, min 2. Solo recall a safe-to-share story (2) → pairs:
  5 min telling each way, listener asks only "What happened next?", respectful silence if
  finished early (10) → pair reflection on the experience (7) → optional quartets: patterns
  and importance (5) → plenary (5). Variation: 1-3-All if merging is hard; "loved" for
  high-trust groups.
- **Visual elements:** pairs of chairs facing, no tables; Storyteller/Listener/Together
  instructions displayed; **no writing artifacts**.
- **Interactions:** tell, listen quietly, ask the one question, sit in silence, reflect,
  merge, discuss.
- **Digital surface:** a **storyteller/listener pair card** with a swap timer, the single
  permitted listener prompt shown, and an explicit "respectful silence" state when a
  storyteller finishes early. Deliberately minimal: no note input during the telling
  rounds. Reflection rounds get a prompt-only surface.
- **Model fit:** `pairs` + `merge` exist. Missing: mid-step role swap with per-role timers
  (shared with 9 Whys), a "no capture" step mode (artifacts `none` exists — the UI must
  honor it by hiding input, which it should already).

### Drawing Together [Phase 8]

<https://www.liberatingstructures.com/drawing-together>

- **Published setup:** ~50 min, min 2. Five symbols introduced — circle (wholeness),
  rectangle (stability), triangle (goals), spiral (change), star person (relationships)
  (5) → practice (3) → solo first draft: visual story of a challenge, no words (10) →
  second draft: size, placement, color for depth (10) → pairs: artist silent while viewer
  interprets aloud, then intended meaning (5) → switch partners twice (10) → plenary
  gallery and themes (5). Variations: live symbol-mapping of a meeting; gallery wall.
- **Visual elements:** paper and markers each; symbols handout; two successive drawings
  per person; optional gallery wall. Online: shared digital drawing space pre-populated
  with the shapes.
- **Interactions:** draw, color, refine, stay silent, interpret another's drawing aloud,
  switch partners, display, discuss.
- **Digital surface:** the one structure that genuinely needs a **drawing canvas** — but
  bounded: a personal canvas with a five-symbol palette (stamp/draw the symbols, size,
  place, color), two draft slots, then a **gallery mode** where partners view each other's
  canvas read-only while interpreting. Not an infinite whiteboard: fixed page, fixed
  palette, no text tool during drafts (words come later, per the variation).
- **Model fit:** missing entirely: drawing artifact kind (stroke/shape data), canvas
  component, read-only sharing of a personal artifact, gallery view. Largest single UI
  investment in the catalog; ROADMAP §5 already lists CRDT co-editing as the eventual
  backing, but single-author canvases need no CRDT.
- **Built (Phase 8):** `packages/structures/src/drawing-together.ts` on the `drawing-board`
  surface: a `drawing` artifact per draft, never carried; the reading rounds and the gallery
  show the drafts through `drawingsFrom` (VISUAL_LIBRARIES.md §4.8).

### Design Storyboards

<https://www.liberatingstructures.com/design-storyboards>

- **Published setup:** ~40–75 min, min 1 (design team). Identify meeting purpose (2–10) →
  stakeholder list (2–5) → first steps solo→pairs→plenary (6–10) → distribute Matchmaker +
  blank storyboards; sketch own, choose LS + backup, write on shared storyboard (10) →
  choose an LS per agenda step (5–10) → invitation list + hosts per LS (2–10) → draft
  invitations (5) → evaluation plan (2–5) → schedule (5–10).
- **Visual elements:** printed **storyboard template** per participant; sticky notes; LS
  Selection Matchmaker; one shared storyboard plus personal copies.
- **Interactions:** write, sketch, list, select LS, copy, annotate, schedule.
- **Digital surface:** this is our **string builder's in-session twin**: a storyboard grid
  (agenda steps × [purpose, LS choice, host, invitation, timing]) filled collaboratively,
  with the structure catalog as the picker for each cell. Output should export as an LS
  string JSON the app can run. The Matchmaker (see §4) feeds the LS-choice cells.
- **Model fit:** outside the step engine — a design-mode surface (ROADMAP Phase 6 design
  mode). Missing: storyboard artifact (table with LS references), catalog picker,
  storyboard→string export.

### Celebrity Interview

<https://www.liberatingstructures.com/celebrity-interview>

- **Published setup:** ~30–55 min, min 12. Talk-show welcome (3) → interviewer + celebrity
  on prepared questions (15–30) → audience 1-2-4-All generates new questions on index
  cards (5–10) → host sifts cards, asks a few more (5–10) → closing (1). Variations:
  pre-collected "would not dare to ask" questions; several celebrities.
- **Visual elements:** front-of-room spotlight; prepared question list; index cards for
  audience questions (chat online); microphones.
- **Interactions:** interview, listen, generate questions, write cards, sift/pass cards,
  ask.
- **Digital surface:** **stage + question queue**: spotlight tiles for celebrity and
  interviewer; audience question cards flow into a host-only sift tray; the host promotes
  cards to the stage queue. Card routing is the interaction.
- **Model fit:** missing: spotlight (shared primitive), question-card artifact with a
  host sift/promote workflow (a moderation queue — also useful for UX Fishbowl Q&A).

### Social Network Webbing [Phase 8]

<https://www.liberatingstructures.com/social-network-webbing>

- **Published setup:** ~55 min, any size; 1-2-4-All configuration. List key roles (10) →
  legend of role types, one sticky color each (3) → own names in the **Core** center (2) →
  known people in **Immediate Network** (10) → missing/possible people in **Periphery**
  (10) → symbols and connecting lines: who knows whom, influence, expertise (5) → find
  **closing triangles**, mark new connections, commit to weaving people in (15).
- **Visual elements:** large paper with three concentric zones; sticky notes in eight
  colors; legend; symbols/emojis; connecting lines; example map.
- **Interactions:** write names, place notes, color-code, draw lines, add symbols, spot
  triangles, commit.
- **Digital surface:** a **zoned network map**: three fixed rings (Core / Immediate /
  Periphery), person-nodes colored by a role legend, drag between zones, draw edges with
  relation symbols. The app can highlight closing triangles automatically (two nodes with
  a common neighbor and no edge) — the one place computation beats the wall chart.
  Commitments attach to new edges.
- **Model fit:** missing: graph artifact (nodes + edges + zones + legend), node placement,
  triangle detection, edge-attached commitments. Second canvas-family investment after
  Drawing Together, but structured (nodes/edges), not freeform.
- **Built (Phase 8):** `packages/structures/src/social-network-webbing.ts` on the
  `network-map` surface: people are notes hung on a role card, links a `links` artifact with
  three relations, commitments notes hung on a link (VISUAL_LIBRARIES.md §4.7).

### What I Need From You (WINFY)

<https://www.liberatingstructures.com/what-i-need-from-you>

- **Published setup:** step timings total ~60–90 min; 3–7 functional groups. Functional
  groups via 1-2-4-All list top 1–2 needs per other function as "What I need from you is
  ___" stickies (10–20) → spokespeople in a center circle state needs; listeners write
  each request **without responding** (15–20) → groups decide one of four responses —
  **yes / no / huh? / whatever** — on a second sticky (5–15) → spokespeople share responses
  without elaboration (10) → W3 debrief (15–20).
- **Visual elements:** functional clusters; spokesperson inner circle (fishbowl); displayed
  four responses; sticky notes; room-layout diagram.
- **Interactions:** list, select, write formulaic requests, state, listen-and-record,
  respond, post.
- **Digital surface:** a **request/response board**: rows = requesting function, columns =
  target function; each cell holds request cards; the target group answers each with one
  of four response chips (no free text at response time — the constraint is the structure).
  Spokesperson spotlight for the stating rounds; a listen-only state for recipients.
- **Model fit:** missing: function-based grouping (groups by declared affiliation, not
  count), request artifact with a fixed response enum, matrix board view, spokesperson
  role. The four-response enum is a new artifact option, not a new engine concept.

### Options Place

<https://www.liberatingstructures.com/options-place>

- **Published setup:** 55–85 min, min 10. Establish theme (1) → anyone writes session
  title + own name on a sticky and posts it to the **Breakout Board** (X rounds × Y-minute
  slots) (5–20) → self-select sessions (Simple Rule: if not learning/contributing, go
  elsewhere); leaders prep station flip charts (5) → run 1–3 sessions ~15 min each with
  rotation signals (32–50) → plenary debrief (10). Variation: Lean Coffee for small groups.
  This is the menu's successor to Open Space Technology (archived site).
- **Visual elements:** large blank agenda grid — the Breakout Board; station flip charts;
  displayed Simple Rules; sticky notes.
- **Interactions:** propose a session, post, self-select, walk, prep, note, share.
- **Digital surface:** a **breakout board**: grid of round × slot cells; participants post
  session cards (title, proposer, chosen LS) and move themselves between sessions freely
  mid-round (the Simple Rule is a UI affordance: a persistent "leave for another session"
  action). Each session is a group surface with its own notes. The board is the agenda —
  participant-authored, not facilitator-authored.
- **Model fit:** missing: **self-selected grouping** (participants choose their group,
  engine tracks membership), participant-created sessions with their own structure choice,
  mid-step group switching. The largest grouping-model extension in the catalog.

### Generative Relationships STAR

<https://www.liberatingstructures.com/generative-relationships-star>

- **Published setup:** ~25 min, any size; groups of 4–7. Solo: place a dot on each of four
  compass axes — Separateness, Tuning, Action, Reason to work together (4) → groups place
  dots on a shared compass, discuss differences (5) → name what combined points produce
  ("High T + No A = get along but accomplish little") (5) → brainstorm actions for weak
  elements (5) → plenary compare (5). Variation: personal-pattern compass.
- **Visual elements:** four-axis **STAR Compass** template per person and per group; dots
  on axes; flip-chart compass per group.
- **Interactions:** assess, place dot, compare, name patterns, record, brainstorm.
- **Digital surface:** a **compass widget**: four labeled axes, drag a dot along each;
  solo dots overlay as a scatter on the group compass (anonymized until revealed); the
  group's combined shape is the discussion object. Pattern-naming and actions attach as
  notes beside the compass. Same slider mechanic as Folding Spectrogram, four axes.
- **Model fit:** missing: position/rating artifact (value on a labeled axis), overlay of
  personal values onto a group view. Shares the axis primitive with Folding Spectrogram.
- **Built (Phase 8):** `packages/structures/src/generative-relationships-star.ts` on the
  `axis-board` surface (`star`): a four-axis `position` per person (VISUAL_LIBRARIES.md §4.6).

### Agreement and Certainty

<https://www.liberatingstructures.com/agreement-and-certainty>

- **Published setup:** ~50 min, any size; groups of 4–6. Explain four challenge types
  (3) → solo list challenges (2) → groups build shared list (3) → matrix template:
  agreement × certainty (3) → place challenges on the **2×2 matrix** (simple /
  complicated / complex / chaotic) (10) → pick one, list current approaches (3) → flag
  mismatches between approach and complexity (15) → plenary: post on the large matrix,
  reflect (10). Variation: hold up signs to show agreement visually.
- **Visual elements:** wall-sized 2×2 matrix; individual matrix handouts; sticky notes;
  four-types visuals.
- **Interactions:** list, place/position challenges, flag mismatches, post, reflect.
- **Digital surface:** a **2×2 placement board**: challenge cards dragged into quadrants;
  group placements overlay on the plenary matrix (disagreement is visible as spread);
  a mismatch flag attaches an approach note to a card. Quadrant labels and examples are
  fixed content, not editable.
- **Model fit:** missing: quadrant-placement artifact (card + position on a fixed 2×2),
  overlay/aggregation of group boards, mismatch flag. Shares the matrix primitive with
  Critical Uncertainties.
- **Built (Phase 8):** `packages/structures/src/agreement-and-certainty.ts` on the
  `template-board` surface (`agreement-certainty`, nested bands); the mismatch flag is an
  attached "Current approach" note.

### Simple Ethnography

<https://www.liberatingstructures.com/simple-ethnography>

- **Published setup:** ~50 min to 7 hrs, min 2. Plan sites, permissions, "stay low on the
  ladder" — facts only (10) → solo/pairs site visits: observe, note, collect artifacts
  (10–180) → post artifacts in a shared space (5–10) → small groups share patterns, facts
  not interpretations (15) → W3 debrief, plan follow-up (10–15) → repeat cycles.
- **Visual elements:** observation sites (outside the meeting); the **Ethnography Guide**
  columns — Site / Activities / Communication / Sound / Pacing / Preliminary
  Interpretations; notebooks, cameras; shared posting space.
- **Interactions:** observe, note-take, photograph, collect, post, share, debrief.
- **Digital surface:** a **field-notes form** (the guide's columns as fields, facts
  separated from interpretations by design) plus an **artifact wall** where photos and
  notes post for the debrief. The observation itself happens outside the app; the app
  owns capture and debrief. Long-running: spans days, so needs session resume (already
  Phase 4/5 territory).
- **Model fit:** missing: structured multi-field note artifact, image attachments,
  multi-session structures (a structure that pauses between site visits). The image
  attachment question touches the no-server-storage rule — attachments stay peer-to-peer
  and in local exports.

### Integrated~Autonomy

<https://www.liberatingstructures.com/integrated-autonomy>

- **Published setup:** ~70 min, any size; 1-2-4-All. Solo list activities with
  integration/autonomy tension (3) → pairs combine (7) → quartets pick one activity,
  brainstorm integration actions (**Section A**) and customization actions (**Section B**)
  (10) → brainstorm actions that increase **both** (**Section C**) (20) → plenary review
  Section C (15) → plan forward (15). Variation: collaboration/competition axes.
- **Visual elements:** three-field **A/B/C template**; pens; displayed steps.
- **Interactions:** list, combine, select, brainstorm into fields, review, prioritize.
- **Digital surface:** a **three-field template**: A and B fill first; C is visually the
  intersection (rendered between/overlapping A and B) and only unlocks in its step. Cards
  can be promoted from A or B into C when they serve both. The template geometry teaches
  the both-and move.
- **Model fit:** missing: multi-field template artifact with step-gated fields, card
  promotion between fields. A simpler cousin of the storyboard grid.

### Critical Uncertainties

<https://www.liberatingstructures.com/critical-uncertainties>

- **Published setup:** ~90 min, min 8, ideally four groups of 4–5. Solo list uncertainties
  (5) → pairs pick the most threatening (10) → plenary selects top two X, Y by poll/dots
  (5) → draw the 2×2 grid, label high/low ends (5) → each group takes a **quadrant**: name
  it + two-sentence scenario (10) → share scenarios (8) → three strategies per scenario
  (10) → share (8) → sort strategies **robust** (works in several quadrants) vs **hedging**
  (one) (10) → W3 debrief in new groups (10) → first steps (10). Variation: prepare X, Y
  in advance.
- **Visual elements:** large 2×2 grid with labeled continuums; four named quadrants with
  scenarios; sticky notes; per-group flip charts.
- **Interactions:** list, vote, draw axes, name quadrants, write scenarios, brainstorm,
  post, sort robust/hedging.
- **Digital surface:** a **scenario matrix**: dot-vote picks the two axes (existing
  `votes`); the grid renders with labeled ends; each quadrant is owned by one group
  (group-scoped editing of a shared template) holding its name, scenario, and strategy
  cards; strategies then get dragged into robust/hedging lanes. Quadrant ownership is the
  new grouping idea: groups assigned to *regions of an artifact*, not just to each other.
- **Model fit:** `votes` exists. Missing: axis-labeling step, quadrant-owned regions of a
  shared artifact, robust/hedging sorting lanes. Shares the matrix primitive with
  Agreement & Certainty.
- **Built (Phase 8):** `packages/structures/src/critical-uncertainties.ts` on the
  `template-board` surface (`scenario-matrix`, axes from `axesFrom`). Quadrant ownership is a
  surface rule; robust strategies go to a spot where the quadrants meet instead of lanes.

### Ecocycle Planning [Phase 8]

<https://www.liberatingstructures.com/ecocycle-planning>

- **Published setup:** ~90 min, any size. Intro to four phases (5) → walk-through with
  familiar examples on the shared chart (5) → solo: my activities on a personal Ecocycle
  (10) → pairs/trios compare placements (10) → transfer stickies to the shared wall chart
  (15) → reflect on agreements/disagreements (15) → identify items in the **Rigidity Trap**
  (maturity→creative destruction) and **Scarcity Trap** (renewal→birth) (15) → groups of
  four write first-step actions for trapped items in a distinct sticky color (10) →
  revisit cadence (5).
- **Visual elements:** the **Ecocycle template** — two loops, four labeled phases (birth,
  maturity, creative destruction, renewal), two trap gaps; identical personal copies;
  sticky notes; one reserved action-note color.
- **Interactions:** write stickies, place/move/re-place, compare charts, consolidate,
  name traps, vote-by-placement.
- **Digital surface:** the **ecocycle board**: the fixed two-loop diagram as the surface;
  activity cards placed in phases (a card may straddle two phases — the unresolved case);
  personal boards overlay onto the shared board so placement disagreement is visible;
  trap zones highlight when occupied; action cards attach to trapped items in the reserved
  color. Placement *is* the vote — no separate voting step.
- **Model fit:** missing: fixed-diagram placement artifact (card + phase region, optional
  second region), personal→shared overlay, zone highlighting, attached action cards.
  The flagship template-family structure; Panarchy, P2P and SKW reuse the machinery.
- **Built (Phase 8):** `packages/structures/src/ecocycle-planning.ts` on the `template-board`
  surface. Zones are derived from each card's `pos`, and first steps are notes with
  `attachedTo` (VISUAL_LIBRARIES.md §4.6).

### Panarchy

<https://www.liberatingstructures.com/panarchy>

- **Published setup:** ~130 min, best 8+ spanning levels. Everyone draws their own chart
  (5) → solo list influencing factors smallest→largest (5) → pairs translate factors into
  levels (10) → quartets consolidate one chart, level names on stickies (10) → 3–4 people
  build the shared chart while others observe via Chatterfall (10) → quartets: which levels
  get attention/resources, which are neglected (15) → add insights (10) → break → new
  quartets: opportunities/obstacles for cross-level movement (15) → share (10) → vote top
  three (10) → 1-2-4-All immediate actions, name cross-level influencers (15) → trios:
  revisit cadence (5).
- **Visual elements:** **nested-levels chart** (Russian-doll layers, fast at bottom, slow
  at top); worksheet per participant; shared chart built from stickies.
- **Interactions:** list, order, draw, consolidate charts, place stickies, vote, observe.
- **Digital surface:** a **levels stack**: named horizontal bands (fast/local at bottom,
  slow/macro at top), factor/opportunity/obstacle cards placed on bands, cross-level
  influence arrows; dot-vote for top three; builder mode (a few editors, everyone else
  comments via Chatterfall) then open mode.
- **Model fit:** missing: ordered-band template, builder/observer permissions within a
  step (a subset of participants edits the shared artifact), cross-band links. Shares
  template + Chatterfall + votes primitives.

### Purpose-to-Practice (P2P)

<https://www.liberatingstructures.com/purpose-to-practice>

- **Published setup:** ~125 min, any size. Draw own templates (2) → five elements
  explained (5) → for each of **Purpose, Principles, Participants, Structure, Practices**:
  1-2-4-All clarify in quartets (10) → plenary consolidates onto the shared template (10),
  revising earlier elements as needed (4 × 20) → step back, W3 next steps in new quartets
  (15) → revisit plan (3).
- **Visual elements:** **five-zone/petal P2P template**, wall-sized plus personal copies;
  sticky notes.
- **Interactions:** write stickies, consolidate wording, place on shared chart,
  prioritize, revise prior zones.
- **Digital surface:** a **five-petal chart** where one petal is active at a time
  (step-gated, like Integrated~Autonomy's fields); consolidated wording per petal is
  editable text, not just cards; earlier petals stay visible and revisable — the revision
  loop is the structure's point. Ends with the whole chart as the session's export
  artifact.
- **Model fit:** missing: multi-zone template with per-zone active steps, consolidated
  editable text per zone, cross-zone revision. Same template family as Ecocycle/Panarchy.

### Mad Tea | Calm Tea

<https://www.liberatingstructures.com/mad-tea-calm-tea>

- **Published setup:** ~20–25 min, min 12 F2F / 6 online. **Mad Tea (F2F):** two concentric
  circles, inner facing out; one completes the displayed open sentence, other listens,
  30 s, switch, step right to a new partner and new sentence; up to twelve sentences.
  **Calm Tea (online):** everyone types the sentence completion in chat, holds Enter until
  "Go", one minute to read, up to six sentences; scroll back and reread; share.
- **Visual elements:** concentric-circles diagram; open sentences displayed large; chat
  transcript as the record (online).
- **Interactions:** stand face-to-face, speak, listen, rotate one step right,
  type-and-hold-Enter, read, scroll back.
- **Digital surface:** **Calm Tea is the native form**: a sentence stem shown large, a
  type-and-hold input, the release signal, then a **chatterfall wall** of completions to
  read and react to; next stem. The concentric-circle rotation is optional flavor — the
  online page already replaces it. Sentence stems are a facilitator-authored list
  (structure parameter).
- **Model fit:** missing: Chatterfall release mechanic (shared with 1-2-4-All harvest),
  parameterized prompt lists (stems as structure data), rapid 30 s sub-rounds if the
  rotation variant is ever built.

### Spiral Journal [Phase 8]

<https://www.liberatingstructures.com/spiral-journal>

- **Published setup:** ~1–20 min, any size. Fold paper into four quadrants, dot at center,
  draw a tight outward spiral (1–2) → four prompts, one per quadrant, 1–2 min each (8) →
  reread, circle one or two standout ideas per quadrant (2) → pairs/trios share circled
  ideas (3) → plenary themes (3). Variations: transition/loss prompts; protect/resist/
  invent/let-go prompt set.
- **Visual elements:** four-quadrant page with central dot and hand-drawn spiral; circled
  selections; sample layout with four sentence stems.
- **Interactions:** fold, draw spiral, write, reread, circle, share.
- **Digital surface:** a **journal page**: four quadrants around a rendered spiral
  (the spiral is decorative ritual — render it, optionally let the user trace it), one
  prompt active per quadrant, then a **circling pass** where the user taps standout entries
  (selection, not new writing); only circled items travel to the pair share. Private by
  default until shared.
- **Model fit:** missing: quadrant-page artifact (four fixed fields), selection/circling
  of existing entries (a highlight state on notes), private-until-shared visibility
  (`participant` scope exists; the share action is new).
- **Built (Phase 8):** `packages/structures/src/spiral-journal.ts` on the `template-board`
  surface with the `spiral-journal` template: four quadrants, one prompt per quadrant, each
  step filling its quadrant (`activeZone`). The prompt steps write one `journal` notes
  artifact; circling marks a card `circled`, and the share step carries only circled cards
  (`carryStatus`); uncircled cards stay their author's in later steps and exports, and the
  closing insights wall is held until the facilitator releases it. The spiral step is
  decorative and asks for no note.


### Folding Spectrogram

<https://www.liberatingstructures.com/folding-spectrogram>

- **Published setup:** ~15–20 min, min 10. Name the issue; optional warm-up statement
  (2–4) → hear a statement, **move to your position on the line** between two labeled
  extremes (2) → look around (2) → a few explain their positions (4) → **fold**: the line
  folds in half so each person faces someone with a different view; 3 min discussion;
  large groups fold again into quartets (4–8) → repeat for 3–5 more statements (24–40) →
  debrief (3). Online version drops the fold, uses placed marks + chat.
- **Visual elements:** a floor line with labeled extreme endpoints; **bodies as data
  points**; online: horizontal line with a dot/sticky per person.
- **Interactions:** stand, position self, look around, speak from position, fold/refold,
  pair across the fold.
- **Digital surface:** a **spectrum line**: labeled extremes, each participant drags their
  named dot to a position; the distribution is instantly visible (clusters, gaps,
  outliers). The **fold** is computable: pair people across the midpoint (opposite
  positions meet) — the engine forms pairs from positions, a grouping rule that reads
  artifact values. Statement-by-statement history shows movement.
- **Model fit:** missing: position artifact (value on a labeled axis), position-based
  pairing (a new grouping kind that consumes an artifact), per-statement rounds. The
  axis primitive is shared with STAR; the fold is unique and genuinely better digital
  than physical.
- **Built (Phase 8):** `packages/structures/src/folding-spectrogram.ts` on the `axis-board`
  surface (`spectrum`), with the `fold` grouping and a facilitator-written statement.

### Positive Gossip

<https://www.liberatingstructures.com/positive-gossip>

- **Published setup:** ~15 min, min 12. Three pair rounds, new partners each: gossip
  positively about a mentor (3) → about someone in the group (3) → about your partner (3)
  → plenary reflection (5). No artifacts — speech only.
- **Visual elements:** standing pairs; prompts posted per round; nothing written.
- **Interactions:** tell, listen, switch, change partners, reflect.
- **Digital surface:** same **partner card + rotation** as Impromptu Networking, with a
  per-round prompt and a 1-minute-per-direction sub-timer. No capture surfaces at all.
- **Model fit:** `rotatePairs` exists; needs per-round prompts and mid-step direction
  swap (both shared with Impromptu Networking / HSR).

### Principles Walk-Around

<https://www.liberatingstructures.com/principles-walkaround>

- **Published setup:** ~25 min, min 10. Read the illustrated principles sheet (4) → three
  rounds, each a different question (most important / leaned into this year / needs extra
  care): **walk to the principle that speaks most**, discuss with one other person there,
  **leave a sticky note saying why** (4 each) → debrief with current partner (3) → plenary
  aha-moments (5). Variation: any principle set; swap prompts for a new policy.
- **Visual elements:** one station per principle, each with its illustrated page; stickies
  accumulating at stations; the principles sheet.
- **Interactions:** read, walk to a station, choose, pair up, discuss, write and leave a
  sticky, move again.
- **Digital surface:** a **principles gallery**: one card per principle (illustration +
  text); each round, participants pick a card (self-selected grouping again — groups form
  around the chosen principle), see who else chose it, and leave a why-note pinned to the
  card. Notes accumulate across rounds; the gallery is the harvest.
- **Model fit:** missing: self-selected grouping around content (shared with Options
  Place), station-attached notes, parameterized principle set (content pack, not engine).

### Network Relationship Patterns

<https://www.liberatingstructures.com/network-relationship-patterns>

- **Published setup:** ~25 min. Review the **ten pattern diagrams** + risks/benefits (4) →
  mark in three colors: which pattern would we show an outsider (2) / how we really work
  (2) / which would make us most productive (2) → quartets compare marks (8) → plenary:
  listen for a pattern to adopt (3) → one thing we can do today (3). Variation: patterns
  as cards.
- **Visual elements:** handout of ten node-and-link pattern diagrams; risks/benefits
  handout; three distinct mark colors.
- **Interactions:** read, circle/mark in color, compare marks, discuss, propose.
- **Digital surface:** a **pattern card grid**: ten fixed diagrams; each participant places
  three colored marks (outsider / reality / aspiration) on cards; the group view overlays
  everyone's marks so convergence and gaps are visible; the adopted pattern is selected at
  plenary. Marks are votes on fixed content — a constrained picker, not a canvas.
- **Model fit:** missing: multi-mark selection on fixed options (three labeled selections
  per person), overlay aggregation. Closest existing primitive: `votes` with categories.

### Grief Walking

<https://www.liberatingstructures.com/grief-walking>

- **Published setup:** ~35 min per cycle, min 12. Private writing on four stems — "Yes, it
  is true that…", "It is hard because…", "I will always remember…", "Now that I have
  written… it may be possible to…" (5) → volunteer walkers (1) → four stations; walker
  reads one sentence at each; anyone moved says **"I will walk with you"** and accompanies
  (consent-based touch F2F); pauses between sentences (8–10) → debrief walker and
  accompanists, then whole group (7) → where else could this be used (3). Responses stay
  private unless shared; a recovery room is offered. Online: unmute to say "I will walk
  with you"; spotlight on camera.
- **Visual elements:** four station areas; displayed sentence stems; private journal;
  recovery space.
- **Interactions:** write privately, read aloud, walk station to station, step in to
  accompany, pause, debrief.
- **Digital surface:** a **private journal** (four stems, never shared by default) plus a
  **walking circle**: the walker's spotlight moves through four station markers; an
  explicit "I will walk with you" join action (consent is the mechanic); accompanists
  visible beside the walker; a quiet recovery space (a leave-to-quiet state) always
  available. Handle with care: this structure's privacy defaults must be stricter than
  the schema's default `group` visibility.
- **Model fit:** missing: participant-private artifacts with explicit opt-in sharing
  (Spiral Journal shares this), walker spotlight + join action, station sequence. The
  privacy model exists (`agents-excluded`, scopes); needs a `private` visibility level.

### Future~Present

<https://www.liberatingstructures.com/future-present>

- **Published setup:** ~25 min, min 4, groups of 4–5. Intro with four interview questions
  displayed (4) → **campfire storytelling**: two play elders (15–30 years in the future),
  the rest youths interview them; elders improvise "yes, and…"; active listening (10) →
  plenary: collect story highlights — what made success possible (10, Chatterfall).
- **Visual elements:** campfire circle metaphor; four numbered interview questions;
  plenary capture surface.
- **Interactions:** imagine, tell, interview, lean in, improvise, record, share.
- **Digital surface:** a **campfire card**: group surface styled as a circle, role badges
  (elder/youth), the four questions pinned, a highlights capture box per group feeding a
  Chatterfall harvest. The metaphor is cheap to render (a circle layout) and carries the
  structure's tone.
- **Model fit:** `groupsOf(4,5)` exists. Missing: intra-group roles (elders/youths —
  static, like Helping Heuristics), pinned question list, Chatterfall.

### Talking with Pixies

<https://www.liberatingstructures.com/talking-with-pixies>

- **Published setup:** ~15–20 min per round, min 4 (quartets), everyone cycles roles.
  Solo name a crossroads challenge (2) → demonstration by volunteers (6) → quartets pick
  roles: **listener, interviewer, innovator pixie, protector pixie** → per listener:
  sharing (3) → interview (4) → **pixie whispers**: listener closes eyes, both pixies lean
  in and whisper simultaneously (1–2) → pixie insights, 2 min each (4) → group reflection
  (3) → rotate → plenary (4). Variations: longer simultaneous chatter; pixies join forces;
  online rapid-turn phrases.
- **Visual elements:** four chairs — listener with a pixie on each side, interviewer
  opposite; displayed steps and five interviewer questions; pixies' notes; closed eyes.
- **Interactions:** reflect, interview, note, whisper simultaneously, lean in, close/open
  eyes, rotate roles.
- **Digital surface:** a **pixie seat map**: four seats arranged around the listener;
  during whispers the listener's view goes to a **listening-only state** (screen dimmed or
  eyes-closed prompt) while both pixies get simultaneous input; then insights in turn.
  Role rotation per round like Troika. The two-voices-at-once mechanic maps to two
  simultaneous private streams the listener hears (in the companion call) while seeing
  nothing.
- **Model fit:** missing: four-role rotation (Troika machinery with 4 seats),
  listening-only state (shared with Troika/Wise Crowds), simultaneous dual input.

### Strategy Knotworking (SKW)

<https://www.liberatingstructures.com/strategy-knotworking>

- **Published setup:** ~6 hrs, all at once or over up to four days, min 1. Six questions,
  each answered with an LS: **Q1 Purpose** (1-2-4-All, ~60) → **Q2 Baseline** (Ecocycle
  Planning at the template's center, 60) → **Q3 Context** (Critical Uncertainties, 90) →
  break → **Q4 Challenge/Paradox** (Wicked Questions or Creative Destruction, 30) →
  **Q5 Ambition** (solo→quartets→plenary, or 25/10 or Future~Present, 50) → **Q6 Action &
  Evaluation** (strategies, kanban board, Ecocycle tracker, 60) → future milestones (5).
- **Visual elements:** the **SKW template** — six labeled sections with embedded LS
  templates (Ecocycle at center, Critical Uncertainties matrix, etc.); large paper roll;
  stickies; kanban board.
- **Interactions:** draw, post and move stickies, consolidate, refer back, revisit, track.
- **Digital surface:** a **strategy canvas** that is literally an LS string with a
  persistent shared template: each question runs its embedded structure, and the output
  lands in the corresponding section of one master board that stays visible between
  structures. This is the strongest argument for strings whose carry-over targets are
  *regions of a shared artifact*, not just the next structure's input. Multi-day: needs
  session resume and re-import (Phase 4/5).
- **Model fit:** missing: everything the embedded structures need, plus string-level
  persistent board, section-targeted carry-over, multi-session resume. Build last; it
  composes the rest.

### ADR 0035 structures (technique study, not on the LS site menu)

These structures come from the workshop-technique study in ADR 0035; their methods are
public and credited to their originators, and the copy is our own words. Each is a definition
file plus shared surfaces (`layout`, `placement-board`, `verdict-board`, `chain-ladder`,
`statement-builder`, `topic-queue`).

- **Impact & Effort Map** (`impact-effort-map`, 15 min) — write options (3) → every person
  places every option independently on effort × impact (5) → reveal (4) → dot pick (3). A
  `plane` with four quadrants (quick wins, big bets, fill-ins, thankless) drawn by
  `placement-board`; placement is participant-scoped and held until the step ends, then the
  view shows each card's spread per axis, never only the mean.
- **Consent Round** (`consent-round`, 13 min) — propose cards starting "We propose that …"
  (4) → per-card consent (agree / not-yet / object, 4) → rework objected cards with attached
  notes (5). A `choice` with the fixed `consent: true` options, drawn by `verdict-board`;
  a card is agreed when somebody answers and nobody objects, `not-yet` asks to be heard
  first, and a card nobody answers is unanswered ("No one responded"), never agreed.
- **Brainwriting Round** (`brainwriting-round`, 18 min) — each writes one idea (3) → three
  4-minute routed build rounds → budget vote (3). Routing `action: 'build'` hands every
  writer another person's card each round; their build card must hang on the routed card
  (`attachTo`). The budget is `allocation: 100, step: 10` (100 points in ten 10-point chips,
  at most 50 per card), held until the step ends.
- **Statement Builder** (`statement-builder`, 12 min) — draft pieces into the who / what /
  why columns (5) → per-slot dots (3 dots per slot, 5) → assemble (2). `notes` with `prefix`,
  `slots` and a `sentence` template; a per-slot `votes` artifact picks the wording for each
  column and the surface assembles the group's sentence. After the vote the pieces are
  read-only for everyone, and the Markdown export prints the assembled sentence under the
  assemble step. The assemble step asks each member, slot by slot, whether the sentence fits
  (red / amber / green); any red or amber answer sends the room to one rework round by rule
  (`reworkLoop`), where the pieces open again and a second per-slot vote replaces the first.
  The rework step is skipped (`skipWhenSettled: fit`) when nobody answered red or amber.
- **Value Chain Map** (`value-chain-map`, 30 min) — list components (5) → group placement on
  evolution × visibility to the user (10) → `depends-on` links (10) → compare (5). A group-scoped
  `placement` on a `plane` with four evolution stops, then `network-map`; adapted with
  attribution from Simon Wardley's CC BY-SA 4.0 mapping material.
- **Next Step (changed)** (`next-step`, 5 min) — still writes one `my-next-step` commitment per
  person; the artifact is now `due` and `joinable`, and the step reviews the string's side
  boards open items first. A second pass (`join`, 2) asks each person to join a next step that
  overlaps theirs instead of keeping two; joins made while writing carry into it.
- **Lean Coffee** is described under Conversation Café above; **Nine Whys** and **Fishbowl**
  under their catalog entries.

---

## 4. Design tools (not group structures)

### LS Selection Matchmaker

<https://www.liberatingstructures.com/selection-matchmaker>

A two-column sheet: 43 objectives on the left, the 43-structure menu on the right, aligned
row-wise; the designer circles objectives that fit, then follows the row to the matching
structure, and compares lists with co-designers. Digital form for us: an **objective
picker** in the string builder — check objectives, see matching structures highlighted in
the catalog, compare selections with co-designers in design mode. This is a filter over
the catalog, not a canvas; it replaces the paper circling with checkboxes and keeps the
row-alignment idea as a highlight.

### Five design elements

<https://www.liberatingstructures.com/how-ls-works-five-design-elements>

Every LS is specified by five elements: **Invitation**, **Space and Materials**,
**Participation Distribution**, **Group Configuration**, **Steps and Timing**. Our schema
already covers invitation, participation (roles/visibility), configuration (grouping),
and steps/timing. **Space and Materials is the element this catalog operationalizes**: it
is currently implicit in the UI. Making it explicit — a declared surface per step — is
the schema extension that follows from this document.

---

## 5. Gap analysis: what the model must grow

Ordered by how many structures each primitive unlocks. None of these require the engine to
learn structure-specific logic; all are declarative extensions interpreted by shared view
components, keeping "structures are data" (ROADMAP §1.6).

| Priority | Primitive | Unlocks |
|---|---|---|
| 0 | **Multi-note artifact model** (note identity, color, position, provenance; append/edit/move/delete commands; carry moves every note; full-history view) | Every notes-based structure — the root fix for "only the last note survives": 1-2-4-All, W3, 15%, 9 Whys, Wicked Questions, Min Specs, Creative Destruction, and the whole template family |
| 0 | **Sticky-note board + motion grammar** (§2.1–§2.3: drag/edit/tear-off/stack, carry animation, Chatterfall cascade) and the clutter budget (§1.4) | Every surface; the shared component all structure views compose |
| 1 | **Chatterfall** (held submissions released on signal) | 1-2-4-All harvest, 9 Whys, Mad Tea/Calm Tea, Wise Crowds, Panarchy, STAR, Critical Uncertainties, Future~Present |
| 1 | **Intra-group roles** (named seats; rotate per round or hold; per-role visibility incl. turned-back/listening-only) | Troika, Wise Crowds, Helping Heuristics, DAD, 9 Whys swap, HSR swap, Future~Present, Talking with Pixies, Celebrity Interview, WINFY spokespeople |
| 1 | **Mid-step role/direction swap with sub-timers** | 9 Whys, HSR, Positive Gossip, Impromptu Networking rounds, Troika, Helping Heuristics |
| 2 | **Fixed-template placement** (cards placed on zones/axes/quadrants of a pre-drawn diagram; personal→shared overlay) | Ecocycle, Panarchy, P2P, Agreement & Certainty, Critical Uncertainties, STAR, Integrated~Autonomy, Network Relationship Patterns, SKW |
| 2 | **Spectrum/axis position** (a person or card as a value on a labeled axis; position-based pairing for the fold) | Folding Spectrogram, STAR |
| 2 | **Spotlight / fishbowl** (inner speakers, outer observers, question queue, phase-gated rights) | Wise Crowds, UX Fishbowl, WINFY, Celebrity Interview, Improv Prototyping, Grief Walking, Talking with Pixies |
| 2 | **Per-entry status on lists** (struck/kept, flagged, stopped-with-commitment, circled) | Min Specs, Creative Destruction, Spiral Journal circling, Wicked Questions tension-pick |
| 3 | **Self-selected grouping** (choose a station/session/principle; move mid-round) | Options Place, Principles Walk-Around, Shift & Share (curiosity variant) |
| 3 | **Stations + rotation rota** (parallel content-bearing groups; scheduled moves) | Shift & Share, Options Place, Grief Walking |
| 3 | **Consent-to-share / private visibility** (participant-private artifacts, explicit opt-in release) | 9 Whys titles, 15% Solutions, Spiral Journal, Grief Walking |
| 3 | **Rating + card routing** (1–5 scale, blind swaps, score aggregation, ranked reveal) | 25/10 Crowdsourcing |
| 4 | **Graph artifact** (nodes, edges, zones, legend; triangle detection) | Social Network Webbing, Network Relationship Patterns (reference only) |
| 4 | **Drawing canvas** (bounded page, five-symbol palette, drafts, read-only gallery) | Drawing Together, Spiral Journal (ritual spiral) |
| 4 | **Turn token** (floor holder, pass action, per-turn timer) | Conversation Café |
| 4 | **Structured capture** (why-chain, request/response enum, field-guide columns, storyboard grid) | 9 Whys, WINFY, Simple Ethnography, Design Storyboards |
| 5 | **String-level persistent board + multi-session resume** | SKW, Simple Ethnography cycles, Design Storyboards → string export |

Existing primitives that already cover most of the rest: grouping rules (all six kinds),
`list`/`votes`/`commitment`, carry-over, visibility scopes, timers with pause/extend/skip,
rounds, summary screens. `notes` exists but is single-valued today; the priority-0 row is
what turns it into a board.

**Shipped since (ADR 0035):** the multi-note model and sticky-note board (Phase 7), the
parameterised `surface.layout` drawings, `placement` artifacts with revealed spread,
held-by-default ballots with step-end reveal, `choice`/consent, budget and per-slot votes,
the sentence composer (`prefix`/`slots`/`sentence`), self-attaching chains with `depth`,
build/shuffle routing, commitment helpers (`due`/`joinable`), open seats, string-level side
boards (`@board`) and `depends-on` links. New structures built from them: Lean Coffee, Impact &
Effort Map, Consent Round, Nine Whys, Fishbowl, Brainwriting Round, Statement Builder and
Value Chain Map. **Shipped since (ADR 0074):** card `source` fields on notes (`sources:
'optional' | 'required'`; an https link, a short citation, or both, shown never fetched),
`part-of` links with a `wholes` zone for many-to-many bundles (at most 12 parts per whole) and
the `bundle-board` surface. Still open from §5: turn token, self-selected grouping (Options
Place), drawing/section-targeted carry-over and multi-session resume for SKW.

## 6. Suggested build order

This order is now scheduled in the roadmap: step 1 is **Phase 7** (structure-specific
visuals for the v1 library), steps 2–4 are **Phase 8** (visual vocabulary and the next
structures), and step 5 stays in the §5 backlog. **Phase 8a** has since shipped the ADR 0035
democratic primitives and their eight structures (see the catalog entries above and
`docs/PROGRESS.md` 8a.1–8a.7).

1. **Make the four shipped structures immersive** (Phase 7, reopened): first the multi-note
   model and the sticky-note board (§2.1–§2.3), then 1-2-4-All's widening board +
   Chatterfall cascade; Impromptu Networking's partner card + animated rotation; W3's
   filling note-lanes; 15% Solutions' stamp-and-flip cards. The clutter budget (§1.4) is
   enforced per surface, and the phase closes on a visual review against this document —
   not on wiring alone.
2. **Roles + spotlight** (priority 1–2 rows): unlocks Troika Consulting and Wise Crowds —
   and the turned-back/listening-only state they share.
3. **Template family** (placement + overlay): Ecocycle Planning first (flagship template),
   then Agreement & Certainty and Critical Uncertainties on the same machinery; Folding
   Spectrogram's axis and fold alongside.
4. **Self-selection + stations**: Options Place and Shift & Share; the grouping-model
   extension is the cost, pay it once.
5. **Canvas family last**: Drawing Together and Social Network Webbing need genuinely new
   artifact kinds and components; everything before them is lists, cards, positions, and
   roles.

Every step keeps the Phase 3 exit criterion intact: a new structure is a definition file
plus optional view components; the engine interprets, it never special-cases.