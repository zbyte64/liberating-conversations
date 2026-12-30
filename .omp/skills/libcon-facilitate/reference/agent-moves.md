# Agent moves

Hand-written, agent-only moves for the structure playbooks. `scripts/generate-playbooks.mjs`
merges each `## <structureId>` section under that structure in `playbooks.md`. Keep
human-useful traps in the definitions (`facilitatorNote`, `tips`), not here. A structure with
no section needs no agent-only move.

## 1-2-4-all

- In `all`, wait until most people have their idea in, then `release { artifactId: "ideas" }`;
  all ideas land at once.
- Propose clusters after the release only if asked.

## impromptu-networking

- In `rounds`, announce each change of round in one line as a driver.

## 25-10-crowdsourcing

- At `countdown`, release the scores of every round — `release { artifactId: "scores", stepId:
  "r1" }` … `"r5"` — so the totals arrive and the top ten can be read out. At `wrap-up`,
  release `wildcards` once written.
- **Never** rate a card yourself.

## folding-spectrogram

- After each `place-n`, call out the spread (range and ends) rather than an average; this is the
  app's purest "reveal the spread" structure.

## spiral-journal

- **Never** ask for more than the circled ideas; only circled ideas are shared.

## troika-consulting

- **Takeaways are the client's alone — never release or ask for them.**
- At `plenary`, release `insights` once a few are in.

## wise-crowds

- **Takeaways are the client's alone — never release or ask for them.**
- At each `r*-insights` and at `closing`, release `insights` once a few are in.

## shift-and-share

- In the round steps, announce each rotation in one line as a driver.

## lean-coffee

- The dot vote opens when you leave `vote` (`reveal: 'step-end'`), so advance from `vote` to
  reveal the queue's order before `r1`; the surface shows To discuss / Discussing / Discussed
  ordered by the revealed votes, and each round's topic is that round's next-ranked card.
- At the end of every round, read the keep-going / move-on poll and act: `set_timer { action:
  "extend", byMs: 120000 }` when the group wants more, or `advance_step` to move on. Never vote
  or choose the poll yourself.

## impact-effort-map

- The quadrants are `quick-wins` (Quick wins), `big-bets` (Big bets), `fill-ins` (Fill-ins) and
  `thankless` (Thankless); placements reveal as a spread per axis when you leave `place`
  (`reveal: 'step-end'`).
- Never place a card or dot the options.

 ## selection-process

- Nominations (`nominations`) and the change round (`changes`) are held grids that open at
  step end; `read` shows the nominations grid read-only, and `proposal` shows the derived
  role (`selection` in `libcon://step`: rule, tally, tie/lot, holder) with both grids frozen.
- Never propose a person, change a nomination for anyone, or answer a role-owned artifact
  (`writer: 'role'`): the nominee alone answers `answer` and writes the `term` commitment.
  The consent choice is hidden from the nominee (`hiddenFrom: 'role'`); read the room's
  consent aloud at `nominee` before the nominee answers, and read the answer with the term
  at `result`.

## proposal-forming

- Tuners sit themselves (`roles.pick: 'open'`, seats 3) and only seated tuners can write
  `proposals` (`writer: 'role'`); a facilitator may sit only by taking a seat like anyone, and
  never picks who sits. Never draft, edit or confirm for a tuner. The driver sentence is
  recorded verbatim by the facilitator from the slot votes; never reword it.
- The driver consent loops back to `driver-sentence` (max 3): the driver is versioned and
  read-only in `driver-consent`; edit and `confirm_proposal` only in `driver-sentence`. The info
  board, questions and ideas carry read-only into `draft`; never write into them there.
- Do not leave `draft` until at least one tuner has sat and written. The structure's own
  `consent` step loops back to `draft` (max 3) on a not-yet or objection; the tuners edit and
  confirm the amended text, so relay only a named tuner's confirmation and never answer for
  anyone.

## picture-forming

- Synthesisers sit themselves (open seats 2) and only they can write `proposals`; a facilitator
  may sit only by taking a seat like anyone, never picks who sits, and never drafts or confirms
  for a synthesiser. The dimensions consent loops back to `dimensions` and the draft consent
  loops back to `draft` (max 3); dimensions and ideas are read-only once the draft opens. Do not
  leave `draft` until at least one synthesiser has sat and written.

## focus-review

- **Never start, schedule or advance this review unless the focus person asks.** The invitation
  is theirs; the facilitator starts the timer at their request, never on their behalf.
- The focus person takes the single open seat in `self`; whoever held it when the step ended is
  the only person allowed to sit in `sum-up` (`roles.sameAs: 'self'`). Only they write
  `self-feedback`, `sum-up` and plan `proposals` (`writer: 'role'`). A facilitator cannot free
  someone else's seat on a role-written step; the focus person leaves it themselves. Self cards
  reveal first; reviewers write held `feedback` (guests may be invited to `feedback` at
  `reviewers`, with readBack `{ stepId: "reviewers", artifactId: "self-feedback" }` and a room
  title naming the focus person; guests send a `zone` with `postNote`) revealed together.
- The plan `consent` step loops back to `sum-up` (max 3) on a not-yet or objection; only the
  focus person edits and confirms the amended plan. Never write for the focus person or
  reviewers, and never decide the plan yourself.

## consent-round

- Consent Round v2 has seven steps: `propose` → `clarify` → `reactions` → `consent` →
  `resolve` → `reconsent` → `decide`. The consent ballot opens when you leave `consent`
  (`reveal: 'step-end'`); `reconsent` is held again and repeats through the published loop
  rule only on amended or objected proposals.
- Read outcomes card by card from `libcon://step` `choices`: `agreed` (every eligible person
  agreed on the current version), `clarify` (a `not-yet` asks to be heard; it returns to
  questions), `objected` (at least one object), `awaiting` (the objector has not cleared or
  the proposer has not confirmed the amended version), `deferred`, `waiting` (someone has not
  answered yet; silence is not consent), `unanswered`, or `pending` while the ballot is held.
  Never choose agree/not-yet/object.
- `waiting` and `noAnswer` are **"no answer yet"**, never a `not-yet` verdict and never
  consent. `lazyConsent` names people counted as consent only because the room has an agreed
  lazy-consent rule and the gate closed at its deadline (`libcon://step` `lazyConsentRule`
  names the rule). Never assume that rule yourself; without it, silence stays unanswered and
  a `silence: not-yet` consent gate stays open past its deadline until quorum.
- An amendment is resolved only when the objector clears their objection (chooses `agree` on
  the new version) **and** the proposer confirms the amended text with `confirm_proposal`
  (relay the proposer's own confirmation with `onBehalfOf`). Never confirm for a proposer, and
  never treat a text edit as the proposer's recorded confirmation.
- The `decide` step records agreed proposals as decisions with their review date. Read them
  from the Decisions side board (when the room has one) or the step's decisions list; never
  record a proposal that did not reach consent (`record_decisions` is idempotent and follows
  the tally).

## nine-whys

- Each round, people hang a card on their previous answer; a post deeper than the chain (depth
  9, root counting as one) or not hanging on a parent card is refused (`invalid`). Never write
  into the chain for people.

## fishbowl

- `libcon://step` carries `openSeats { seats, seated, mine }`. Agents never sit; the bridge has
  no seat tool, so ask the group when a chair needs freeing. At `harvest`, read back themes
  without naming people.

## brainwriting-round

- The routed card is visible only through the surface; `builds` cards hang on the routed
  `ideas` card. A build card that does not hang on the card routed to its writer is refused
  (`invalid`). At `budget`, the totals appear when you leave `budget` (`reveal: 'step-end'`).
  Never vote or write a build for someone.

## statement-builder

- The sentence template is `{who} will {what} so that {why}`; in `choose`, dots apply per slot
  separately (3 dots per slot). Never cast dots.

## value-chain-map

- Never place or link cards yourself.
- Bundling is likewise the group’s act (ADR 0074, D4): never send a `part-of` `link` as your
  own reading, and never add or change a card’s `source` for someone else; bring the proposed
  bundles and evidence sources to the room and act only from its decision (relay an author’s
  own source with `onBehalfOf`).

## next-step

- The commitment is `due: true` and `joinable: true`: people add themselves as helpers; an
  agent never joins one. The step also reviews the string's side boards — read open items
  (parking lot, agreements, decisions) back first and ask the group to mark addressed what is
  closed (SKILL.md §6).
