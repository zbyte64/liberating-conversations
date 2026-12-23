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

## consent-round

- The consent ballot opens when you leave `consent` (`reveal: 'step-end'`). Read the outcomes
  card by card: `agreed` (nobody objects), `objected` (at least one object), `pending` while
  the ballot is still held. Never choose agree/not-yet/object.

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

## next-step

- The commitment is `due: true` and `joinable: true`: people add themselves as helpers; an
  agent never joins one. The step also reviews the string's side boards — read open items
  (parking lot, agreements, decisions) back first and ask the group to mark addressed what is
  closed (SKILL.md §6).
