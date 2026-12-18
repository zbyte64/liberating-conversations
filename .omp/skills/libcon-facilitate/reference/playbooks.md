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

## Lean Coffee · `lean-coffee` · ~37 min
Steps: `topics` (write topics) → `introduce` (one line each) → `vote` (held dot vote) → `r1`…`r5`
(one topic per round, 6 min each, ending in a keep-going / move-on poll).
- **You see:** the topic queue, sealed vote counts before reveal, then the revealed dots and the
  public poll.
- **Moves:** keep `topics` silent and brief. The dot vote opens when you leave `vote`
  (`reveal: 'step-end'`), so advance from `vote` to reveal the queue's order before `r1`; the
  surface shows To discuss / Discussing / Discussed ordered by the revealed votes. Each round's
  topic is that round's next-ranked card (a view rule). At the end of every round, read the
  keep-going / move-on poll and act: `set_timer { action: "extend", byMs: 120000 }` when the
  group wants more, or `advance_step` to move on. Never vote or choose the poll yourself.

## Impact & Effort Map · `impact-effort-map` · ~15 min
Steps: `options` (write options) → `place` (everyone places every option on effort × impact) →
`reveal` → `choose` (dot pick).
- **You see:** the quadrants (quick wins / big bets / fill-ins / thankless) and, after the
  reveal, every card's spread per axis.
- **Moves:** explain the axes once (effort grows right, impact grows up). Each person places
  every option independently; the placement is held and opens when you leave `place`
  (`reveal: 'step-end'`). After the reveal, describe the spread and outliers, not the mean:
  which options are quick wins, which split the room, which sit high effort/low impact. Then
  keep the dot pick short. Never place a card or dot the options.

## Consent Round · `consent-round` · ~13 min
Steps: `propose` (cards start "We propose that …") → `consent` (agree / not-yet / object per
card) → `rework` (objected cards reworked with attached notes).
- **You see:** each card's tally after the reveal and its outcome — `agreed` (nobody objects),
  `objected` (at least one object), `pending` while the ballot is still held.
- **Moves:** say the rule once: agreement means no objection, not everyone's favourite;
  `not-yet` asks to be heard; `object` blocks until reworked. The consent ballot opens when you
  leave `consent` (`reveal: 'step-end'`). Read the outcomes card by card; in `rework`, invite
  the objector's concern and the author's revision, not a vote. Never choose agree/not-yet/object.

## Nine Whys · `nine-whys` · ~14 min
Steps: `purpose` → `why-chain` (eight 1-minute rounds) → `share`.
- **You see:** the chain after each shared card; each card hangs on the previous one (`attachTo`
  itself, depth 9) on a downward chain board.
- **Moves:** explain the question once ("Why does that matter to you?") and stay quiet through
  the rounds. Each round, people hang a card on their previous answer; a post deeper than the
  chain or not hanging on a parent card is refused (`invalid`). Nobody has to reach nine levels;
  say that explicitly and let people stop when the answer repeats. At `share`, ask which card
  carried the most weight; never write into the chain for people.

## Fishbowl · `fishbowl` · ~18 min
Steps: `frame` (facilitator writes the question) → `circle` (open seats: 5 chairs, 10 min) →
`harvest` (observations and insights).
- **You see:** `openSeats { seats, seated, mine }` — the circle is visible to everyone; agents
  never sit.
- **Moves:** read the question once; people take and free seats themselves. When someone wants
  in and the circle is full, ask a seated person to free a chair. The bridge has no seat tool,
  so an agent driver never takes a seat and cannot free someone else's; ask the group. Keep the
  outer room listening and writing observations; at `harvest`, release any held insights once
  most are in, then read back themes without naming people.

## Brainwriting Round · `brainwriting-round` · ~18 min
Steps: `ideas` (each writes one idea) → `r1`…`r3` (routed build rounds: write on the card in
hand) → `budget` (100 points in 10-point chips).
- **You see:** the routed card only through the surface; `builds` cards hang on the routed
  `ideas` card; the budget ballot is held until the step ends.
- **Moves:** each round every person's card shifts on (rotate: write for your neighbour, pass the
  next on). A build card that does not hang on the card routed to its writer is refused
  (`invalid`). Keep each round silent: no discussion during `r1`–`r3`. At `budget`, each person
  spends 100 points in 10-point chips, at most 50 on one card; the totals appear when you leave
  `budget` (`reveal: 'step-end'`). Never vote or write a build for someone.

## Statement Builder · `statement-builder` · ~12 min
Steps: `draft` (pieces in the who / what / why columns) → `choose` (3 dots per slot, separately)
→ `assemble` (the most-voted card in each slot fills the sentence).
- **You see:** a column per slot, the per-slot dot tallies, and the sentence template
  "{who} will {what} so that {why}".
- **Moves:** the composer's prefix helps everyone write full pieces ("We will …"). In `choose`,
  dots apply per slot separately (3 dots per slot), so a person can back different wording in
  each column. At `assemble`, read the sentence from each slot's most-voted card; if a slot
  ties, read both and let the group talk — never pick one yourself. Never cast dots.

## Value Chain Map · `value-chain-map` · ~30 min
Steps: `components` (list components) → `place` (group placement: evolution × visibility to
the user) → `links` (`depends-on` links) → `compare`.
- **You see:** the plane with four evolution stops on the x-axis and visibility to the user on
  the y-axis; group placement shows one position per component per group; links join cards with
  `depends-on`.
- **Moves:** name the axes and four evolution stops once (for example Genesis custom-built,
  product, commodity; our own words). In `place`, the group places together — any member moves
  the group's card; it is a group-scoped placement, so it is revealed as it settles. In `links`,
  dependencies point from what depends toward what it depends on; ask why before adding or
  challenging one. In `compare`, ask what sits high and left (visible, not evolved/uncertain)
  and what depends on it. Attribution: adapted from Simon Wardley's mapping material under
  CC BY-SA 4.0; credit him when explaining the map. Never place or link cards yourself.

## Next Step · `next-step` · ~3 min
One room step: each person writes one line — what they will do next, what would help, and (when
the commitment declares them) a by-when date or an offer to help on someone else's. Reviews the
string's side boards, open items first.
- **Moves:** read the commitments back. Nobody approves them; the room hears them so it can help;
  people may join a `joinable` commitment themselves (an agent never joins). Read the side
  boards back open items first — parking lot, agreements, decisions — and ask the group to mark
  addressed what is closed (SKILL.md §6).
