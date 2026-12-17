# Structure playbooks

One entry per structure the app ships (`libcon://catalog` lists them; ids below are the
`structureId`s). Durations are the shipped defaults; the string may scale them. "You see"
describes what an agent can read: agents sit alone outside `all` steps and are refused content
in `agents-excluded` steps.

Release calls are `release { artifactId, stepId? }`; `stepId` defaults to the current step.

---

## 1-2-4-All · `1-2-4-all` · ~19 min
Steps: `solo` → `pairs` → `foursomes` (merge; dots to pick one idea) → `all` (Chatterfall).
- **You see:** nothing until `all` (first three steps are `agents-excluded`).
- **Moves:** say the question once, then silence during `solo`. Keep pairs short. In
  `foursomes`, one idea per foursome; the dots make the pick. In `all`, wait until most people
  have their idea in, then `release { artifactId: "ideas" }`; all ideas land at once.
- **After the release:** look for the pattern across groups before anyone asks "what now?".
  Propose clusters if asked.

## Impromptu Networking · `impromptu-networking` · ~9 min
Steps: `solo` (1 min) → `rounds` (rotating pairs ×3) → `harvest`.
- **You see:** only the harvest.
- **Moves:** keep `solo` very short. Announce each new round clearly. At the harvest ask what
  people heard from *others*.

## What, So What, Now What? · `what-so-what-now-what` · ~20 min
Three passes (what / so what / now what), each solo → small groups (with dots) → room.
- **You see:** the room steps (`what-all`, `so-what-all`, `now-what-all`) and `now-what-solo`.
- **Moves:** in *what*, facts only; gently return judgements to observations. In *so what*,
  meanings may disagree; ask for the meaning hardest to say. Dots at `so-what-all` shorten the
  last pass. *Now what* is personal commitments, consulted not vetted; read them aloud, nobody
  approves them. An unclaimed card is a question for the room.

## 15% Solutions · `fifteen-percent-solutions` · ~9 min
Steps: `solo` → `consultation` (small groups) → `share` (one commitment each).
- **Moves:** the 15% is what each person can do without permission. If someone lists what
  others must do, ask what they can influence from where they stand. Consultation, not
  critique: the person acting keeps the decision. At `share`, everyone says what they will
  attempt; invite offers of help.

## Ecocycle Planning · `ecocycle-planning` · ~75 min
Steps: `solo` placement → `pairs` → `shared` board → `traps` → `actions`.
- **Moves:** before the solo timer, introduce the four phases with one or two familiar examples
  so everyone places cards the same way. Pairs discuss the cards that sit furthest apart. At
  `shared`, one minute of silent looking before naming clusters; gaps matter. At `traps`, name
  traps in the group's words; a disputed card stays where it is — a dispute is a finding. Close
  by agreeing when the group will revisit the map.

## Agreement & Certainty · `agreement-and-certainty` · ~40 min
Steps: `solo` → `groups` (place on the matrix) → `approaches` → `room`.
- **Moves:** define the axes first (agreement: do we see it the same way? certainty: does anyone
  know how to meet it?). Groups say *why* a card sits where it does before moving it. "We will
  see" is a finding about certainty. Close by naming one challenge to move from chaotic toward
  complicated, and who starts.

## Critical Uncertainties · `critical-uncertainties` · ~75 min
Steps: `solo` → `pairs` → `axes` (dots pick two) → `scenarios` (groups, one quadrant each) →
`strategies` → `sort` (robust vs hedge) → `first-steps`.
- **Moves:** uncertainties, not predictions. Pairs argue for picks; keep their disagreements.
  On a tie for the second axis, two minutes of talk then decide. A strategy sustained by only one
  quadrant is a hedge. Close on which first step is checked first, and when.

## Folding Spectrogram · `folding-spectrogram` · ~24 min
Three times: `place-n` (everyone positions themself on a line for a statement) → `fold-n`
(opposite ends pair up).
- **Moves:** read the statement once, don't explain it. When everyone has a place, invite two or
  three people — from different ends — to say why. Large room: fold again into fours. About a
  minute each before the pair swaps. This is the app's purest "reveal the spread" structure.

## Generative Relationships STAR · `generative-relationships-star` · ~24 min
Steps: `solo` rating on four axes → `compare` → `patterns` → `actions` → `room`.
- **Moves:** name the group being rated before the timer. Ratings stay private until groups
  compare; point them at the widest spread first. Patterns describe the relationship, not a
  person. "Someone should" is not an action: ask who and by when.

## Drawing Together · `drawing-together` · ~40 min
Steps: `shapes` practice → `draft-1` → `draft-2` (solo drawings, no words) → `read` (rotating
pairs read each other's drawing; the artist stays silent) → `gallery` (themes).
- **Moves:** nothing from `shapes` is kept. Drafts are solo for the whole time. In `draft-2`,
  change one thing, don't restart. Themes are about the group, not a person.

## Social Network Webbing · `social-network-webbing` · ~55 min
Steps: `roles` → `core` → `immediate` → `periphery` → `connect` (links) → `weave`
(commitments) → `room`.
- **Moves:** roles are what someone does for the work. Core = people in the room. Immediate =
  reachable this month. Periphery: name the missing role first, then the person. Links describe
  what is true now. A commitment is one line and one person, this week. Close on who makes the
  first introduction and when the room checks it happened.

## 25/10 Crowdsourcing · `25-10-crowdsourcing` · ~20 min
Steps: `challenge` (facilitator-written) → `ideas` (one card each) → `r1`…`r5` (cards routed;
each person scores the card in hand 1–5, held) → `countdown` → `wrap-up` (wild cards, held).
- **Moves:** keep the challenge short and concrete; it stays pinned. Nobody rates their own card;
  with fewer than six people cards repeat, which is expected. At `countdown`, release the
  scores of every round — `release { artifactId: "scores", stepId: "r1" }` … `"r5"` — so the
  totals arrive and the top ten are read out. At `wrap-up`, release `wildcards` once written.
- **Never** rate a card yourself.

## Min Specs · `min-specs` · ~54 min
Steps: `purpose` → `max-specs` (solo, quantity) → `combine` → `sieve` (strike / restore) →
`second-pass` (optional) → `consolidate` (room strikes together) → `first-steps`.
- **Moves:** the purpose stays pinned. Nothing is cut in `max-specs`. The struck pile keeps every
  decision visible. `second-pass` may be skipped when short on time. At `consolidate`, read the
  remaining specs aloud and let the room strike together. First steps are small and dated.

## Creative Destruction · `creative-destruction` · ~50 min
Steps: `worst-result` → `list` (solo, every way to cause it) → `combine` → `reckoning` (mark
what we already do) → `destruction` (first step to stop each) → `share`.
- **Moves:** push for the worst, not the likely. Quantity first. In `reckoning`, honest not
  harsh: a mark is a map, not a verdict. *Stop*, not start. At `share`, spotlight steps that
  feel real and ask who takes the next one.

## Spiral Journal · `spiral-journal` · ~18 min
Steps: `spiral` → `protect` → `resist` → `invent` → `let-go` (solo writing) → `circle` → `share`
(only circled ideas, small groups) → `insights` (room).
- **Moves:** keep the room quiet. Keep protect and resist apart. Circle one or two per quarter.
  Only circled ideas are shared — this is the app's opt-in sharing model; never ask for more.

## Troika Consulting · `troika-consulting` · ~62 min
Steps: `reflect` → per round (`present` → `questions` → `consult` → `takeaways`) for each member
→ `plenary` (insights, held).
- **Moves:** client stays on their challenge for the full two minutes; questions that start with
  "what" or "how". During `consult` the client listens without answering (turned back).
  **Takeaways are the client's alone — never release or ask for them.** At `plenary`, release
  `insights` once a few are in.

## Wise Crowds · `wise-crowds` · ~71 min
Steps: `reflect` → `select` (first client) → per round: `pick` (client chooses three
consultants) → `share` → `consult` (observations held) → `satellites` (observers in groups) →
`insights` → `takeaways` → `closing`.
- **Moves:** questions to understand, not advice, during `share`. Consultants talk to each other;
  the client listens. Observers only in satellites. Takeaways stay private. If there is no
  further client, skip the rest of that round with the timer.

## Shift & Share · `shift-and-share` · ~75 min
Steps: `stations` (volunteer presenters write station cards) → per round `present` →
`feedback` (audience rotates) → `plenary`.
- **Moves:** presenters are volunteers (three to seven); everyone else listens — if everyone
  presents, no group has anyone to visit. Five to seven minutes each. Feedback is specific and
  kind. Rotate on time, even mid-sentence: announce each rotation. At `plenary`, ask presenters
  what the feedback changed.

## Next Step · `next-step` · ~3 min
One room step: each person writes one line — what they will do next and what would help.
- **Moves:** read the commitments back. Nobody approves them; the room hears them so it can help.
  Good place to read back the parking lot and agreements (SKILL.md §6).
