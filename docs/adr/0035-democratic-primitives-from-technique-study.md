# 35. Democratic primitives from a study of workshop techniques

## Context

A study of two commercial workshop-technique card decks (about 90 techniques and 13 multi-step
sessions; the study notes stay outside the repository because the decks are all rights
reserved) found that almost every technique that passes a democratic test is built from a
small set of moves: write alone before talking, seal then reveal at once, hear the spread
rather than the average, let the group decide by placement, ballot or consent, and close with
self-assigned commitments. The same study found that the boards those techniques draw are a
closed set of seven layouts, and that both decks organise their techniques by "where is the
group stuck?", with "try before / after" links between them.

The democratic test used to judge a technique:

| # | Criterion |
| --- | --- |
| D1 | Everyone contributes |
| D2 | Equal voice before discussion (silent writing first) |
| D3 | The group decides (ballot, placement, consent), not a facilitator or one owner |
| D4 | The facilitator, human or agent, holds the process, never the content |
| D5 | A visible trail from what people wrote to what the group concluded |
| D6 | Opt-in sharing: private writing stays private until its author shares it |

The methods themselves are public and credited to their originators; nothing here reuses the
decks' wording, titles, layouts or art. Wardley-mapping material is CC BY-SA 4.0 and is
adapted with attribution (ADR 0029).

## Decision

Grow the model by fourteen declarative primitives, each interpreted by the one engine and
the shared surfaces (ROADMAP §1.6, "structures are data"), and ship structures that exercise
every one of them. The contracts below are binding for the schema (`packages/structures`), the
engine plan and commands (`packages/engine`), the bridge and the public spec.

### 1. Parameterised board layouts

> **Superseded by [ADR 0040](0040-custom-structures-and-svg-boards.md):** every board is now an
> SVG drawn as written, with zones and axes marked in the markup.

`surface.template` and the hard-coded `BOARD_TEMPLATES` / `AXIS_TEMPLATES` enums are replaced
by `surface.layout`, a declaration a client turns into a drawing:

```ts
type Zone = { id: kebab; label: string /* 1–48 */; prompt?: string /* 1–160 */ };
type Layout =
  | { kind: 'grid'; columns: Zone[] /* 1–6 */; rows?: Zone[] /* 2–5, lanes */ }
  | { kind: 'plane';            // two axes: a 2×2 when quadrants are named, else a continuous map
      x: { id: kebab; low: string; high: string; label?: string; stops?: string[] /* 3–6 */ };
      y: { id: kebab; low: string; high: string; label?: string; stops?: string[] };
      quadrants?: [Zone, Zone, Zone, Zone];   // top-left, top-right, bottom-left, bottom-right
      centre?: Zone;                          // a spot where the quadrants meet (robust strategies)
      axesFrom?: artifactId }                 // labels come from an earlier votes artifact
  | { kind: 'spectrum'; id: kebab; low: string; high: string; stops?: string[] /* 3–7 */ }
  | { kind: 'radial'; axes: Zone[] /* 3–8, 0 at the centre, 1 at the rim */ }
  | { kind: 'chain'; direction: 'down' | 'up' | 'left' }
  | { kind: 'scene'; scene: 'ecocycle' | 'nested-corners' | 'spiral';
      zones: Zone[];                          // ids must be the scene's own zone ids
      x?: { low: string; high: string }; y?: { low: string; high: string } };
```

Zone ids of a layout are what `highlight` and `activeZone` name; in a grid with rows a cell is
`<row>-<column>`. A `scene` keeps an illustrated backdrop (the Ecocycle loop, the nested
corner bands of Agreement & Certainty, the Spiral Journal spiral) with fixed zone ids, but its
labels are data. `axis-board` takes a `spectrum` or `radial` layout whose axis ids match a
position artifact; `template-board` takes `grid`, `plane` or `scene`. The client generates the
drawing (`apps/web/src/lib/surfaces/layout.ts`); narrow-screen rules apply per layout kind.

### 2. Card placement (`placement` artifact kind)

```ts
{ kind: 'placement'; of: artifactId /* a notes artifact of the same step */; axes: kebab[] /* 1–2 */ }
```

A value is one owner's placements: `text` is JSON `{ [noteId]: { [axis]: number /* 0–1 */ } }`.
`scope: 'participant'` means each person places every card independently; `scope: 'group'`
means the group places together (any member moves any card). Command
`placeCard { artifactId, noteId, values: { [axis]: number } | null }` merges the given axes
(three decimals) or, with `null`, takes the card off the sender's map; event `placed { artifact }`.
Capability `contribute`. The surface shows, after the reveal, every card's spread (each
person's dot, the range on each axis, the outliers), never only the mean.

### 3. Held by default for ballots, revealed at the end of the step

`held` on a step artifact is now optional. Absent, it resolves to **true** for ballot kinds
(`votes`, `choice`, participant-scoped `placement`) and false for every other kind. A new
`reveal: 'release' | 'step-end' | 'never'` says when held values open: `release` waits for a
facilitator's `release` (the 25/10 countdown); `step-end` opens them when the step is left
(`advanceStep` or `finishStructure` emits one `released` per held artifact of the step being
left), and a running step-end ballot refuses `release` so its tallies stay independent until
the step ends; `never` keeps the values author-only (Troika and Wise Crowds takeaways) —
`release` is refused, step end does not reveal them, and a carry keeps them held. Absent,
`reveal` resolves to `step-end` for ballot kinds and `release` otherwise. The resolved values
are written into the plan (`held: true`, `reveal: 'step-end' | 'never'`), so the engine never
applies a default of its own. Votes now carry `held` like every other kind. A sign-up that is
not a ballot (What, So What, Now What's claims) declares `held: false`. A release that
reveals a value records `(step, artifact)` in state `releases`, so later writes to that
artifact in the same step post unheld instead of silently re-sealing; once a ballot's tallies
are public its take-back controls are disabled. One engine privacy predicate
(`packages/engine/src/privacy.ts`) drops held, author-only and `carryStatus`-left-behind
values from every viewer but their author, and the summary, Markdown/JSON exports and saved
history all read through it (D6).

### 4. Same-artifact chaining

A `notes` artifact may name itself in `attachTo`: each card then hangs on another card of the
same artifact (or on none: a root), forming a chain or a tree. `depth` (2–12, only with a
self-attach) caps the chain's length; a `postNote` that would exceed it is refused (`invalid`).
A card cannot hang on itself or on one of its own descendants. In a participant-scoped chain,
a card may hang only on a chain whose root its sender owns: `postNote` and `editNote` refuse
another person's chain (`invalid`), so nobody can write into or re-hang a card inside somebody
else's private chain (D4/D6). The plan carries `attachTo` and `depth`. Surface `chain-ladder`
draws it with the `chain` layout, offers Why? only on the viewer's own chain's last card, and
reads other chains without controls. A step may declare the client-only `surface.readOnly`
(the Nine Whys share step) to draw every chain read-only and highlight each chain's last card.

### 5. String-level side boards

```ts
LsString.boards?: { id: kebab; label: string /* 1–48 */; prompt?: string /* 1–200 */ }[] /* 0–3 */
```

The plan (`LsStringPlan.boards`) carries them. A board note is an ordinary note `Artifact`
with `stepId: '@board'`, `artifactId: <board id>`, a `noteId`, and an optional `status`
(`addressed`). Commands (capability `contribute`, any time the room carries a string, before,
during and after the run): `postBoardNote { boardId, text }`, `editBoardNote { boardId,
noteId, text }` and `deleteBoardNote { boardId, noteId }` (author only), and
`markBoardNote { boardId, noteId, status: 'addressed' | null }` (anyone: the group closes its
own loops). Events reuse `artifactPosted`, `noteEdited`, `noteDeleted` and `noteMarked`. Board
notes are visible to everyone including agents, are never carried or swept by a step, appear
in exports, and are reviewed in Next Step (open items first). Shipped boards: `parking-lot`,
`agreements`, `decisions` — offered by the builder and on by default in the recipes.

### 6. Lean Coffee

A structure of our own words, attributed to Jim Benson and Jeremy Lightsmith: write topics →
introduce them → held dot vote (§3) → discuss the topics in vote order, one per round with
its own timebox, each round ending with a public keep-going / move-on poll (§12 `choice`) the
facilitator acts on with `extendTimer` or `advanceStep`. Surface `topic-queue` with a `grid`
layout of To discuss / Discussing / Discussed, ordered by the revealed votes. The round's topic
is round *k*'s *k*-th ranked card: a view rule, not engine state.

### 7. Per-card consent

`choice` (§12) with `consent: true` fixes the options to `agree`, `not-yet` and `object`. A card
is **agreed** when nobody objects; `not-yet` asks to be heard first. A card nobody answers is
**unanswered** ("No one responded"), never agreed. Surface `verdict-board` shows each card's
tally after the reveal and lets the group rework objected cards with attached notes. Shipped in
the Consent Round structure.

### 8. Sentence composer and slot-vote-assemble

`notes` gains `prefix?: string` (1–60; the composer shows it before the cursor and stores the
full sentence) and `slots?: { id: kebab; label: string; prefix?: string }[]` (2–6) with
`sentence?: string` (1–300, `{slotId}` placeholders, every slot used once). A slotted card
carries `slot` (`postNote { …, slot }`, required when the artifact declares slots); a
`votes` artifact may declare `perSlot: true`, which applies `allocation` to each slot
separately. Surface `statement-builder` shows a column per slot, the votes per slot, and the
statement assembled from each slot's most-voted card. Once a per-slot vote has run in an
earlier step, the slotted cards are settled and read-only for everyone: the engine refuses
`postNote`, `editNote`, `moveNote`, `deleteNote` and `markNote` (`invalid`) and the surface hides
the composers, so a winning card cannot be rewritten while its dots stay on it (D4/D5). The
Markdown export prints the assembled sentence once, under the structure's last step that
declares the slotted artifact. Shipped in the Statement Builder.

A step artifact may declare `multiple: true` on a `notes` declaration: that artifact takes
many cards per person, the composer always appends, and the writer's cards are listed under it
with edit and delete. Absent, a `notes` artifact keeps one answer per person, edited in place
only when its single card was born in the running step; a carried card starts the composer
empty and a save adds a new card instead of overwriting it. Composer drafts clear whenever the
structure, step or round changes, so a stale build is never reposted. `15% Solutions` uses an
attached `help` notes artifact on the brought card (`attachTo: 'solo-notes'`, visibility
`group`) for help offered in consultation; kept-back cards stay the author's and show in a
read-only strip.

### 9. Generalised routing

`routing` gains `action: 'rate' | 'build'` (default `rate`) and `deal: 'rotate' | 'shuffle'`
(default `rotate`). `build` needs a notes artifact of the same step whose `attachTo` is
`routing.of`; in a routed step a note written there must hang on the card routed to the
writer this round (`invalid` otherwise). `rotate` is today's seat shift (round *r* hands the
card *r* seats on: write for your neighbour, pass to the next); `shuffle` is a deterministic
derangement per round seeded by the card ids and the round, so nobody gets their own card.
Shipped in the Brainwriting Round (build, rotate) and kept for 25/10 (rate, rotate).

### 10. Builder: where are we stuck, situation recipes, produces/consumes

A definition declares `serves` (1–3 of `connect`, `purpose`, `understand`, `problem`,
`ideas`, `test`, `choose`, `commit`, `divided`), `produces` (artifact ids, most important
first; replaces the `HARVEST_OUTPUTS` table) and `accepts` (earlier structures' produced
artifact ids the builder may pre-wire a carry-over from; absent means nothing is carried by
default). What a structure consumes is derived: the participant-writable, carried artifacts
of its first step. The builder asks "Where is the group stuck?" (the ladder, in that order),
suggests structures that serve the rung, suggests what goes well next (a structure whose
consumed kind matches the last one's produced kind), and pre-wires a carry-over only when the
next structure accepts the previous harvest output and the kinds match (slotless cards never
enter a slotted artifact). Situation-named recipes (kickoff, retrospective, get unstuck, risk
check, choose among ideas, new team, divided group, peer help, strategy check, showcase) ship
in `templates.ts`.

### 11. Commitment v2

`commitment` gains `due?: boolean` (ask for a by-when date) and `joinable?: boolean` (others
may join). `postNote` on a commitment takes `due?: 'YYYY-MM-DD'` (refused when the artifact
does not ask for one); the value carries `due`. Command `joinCommitment { artifactId, owner,
join: boolean, stepId? }` (capability `contribute`; not on one's own commitment) records the
sender as a helper; event `commitmentJoined { stepId, artifactId, owner, helper, joined }`;
state `joins: { stepId, artifactId, owner, helpers }[]`. Next Step declares both.

### 12. Categorical and budget votes

`votes.allocation` may go to 100 and gains `step` (1–100, default 1; `allocation` and
`maxPerEntry` are multiples of it): each dot is worth `step` points, so `{ allocation: 100,
step: 10 }` is a $100 budget spent in $10 chips. On a budget a repeated `vote` on the same card
stacks another chip (up to `maxPerEntry` and the allocation) rather than toggling, and
`vote { …, remove: true }` takes one chip back. New kind:

```ts
{ kind: 'choice'; of: artifactId /* notes of the same step */; options: { id: kebab; label: string }[] /* 2–5 */; consent?: true }
```

A value is one person's choices, `text` JSON `{ [noteId]: optionId }`; command
`choose { artifactId, noteId, option: string | null }`, event `chose { artifact }`,
capability `contribute`, participant scope only.

### 13. Open seats

`roles` gains `pick: 'open'` with `seats` (3–8). Nobody is chosen: a person takes a free seat
with `takeSeat {}` and leaves it with `leaveSeat {}`; a facilitator may `leaveSeat { peer }`
for someone who is away. A full circle refuses `takeSeat` until somebody leaves; the surface
asks the seated to free a chair whenever one is left. State
`openSeats: { stringIndex, stepId, seated: peer[] }[]`; events `seatTaken` and `seatLeft`.
Agents never sit. A departure from the roster frees the seat. Surface `spotlight-stage`
draws it. Shipped in the Fishbowl structure.

### 14. Value chain map

`links` relations gain `depends-on`. The Value Chain Map structure places components by
group-scoped `placement` on a `plane` layout (x: evolution with four stops, y: visibility to
the user) and links them with `depends-on` on `network-map`, adapted with attribution from
Simon Wardley's CC BY-SA 4.0 material.

### Shipped structures

| Structure | Primitives |
| --- | --- |
| Lean Coffee | §3, §6, §12, `grid` layout |
| Impact & Effort Map | §1 `plane` quadrants, §2 independent placement, §3 reveal |
| Consent Round | §7, §8 `prefix` |
| Nine Whys | §4 (Liberating Structures 9 Whys) |
| Fishbowl | §13 |
| Brainwriting Round | §9 `build`, §12 budget |
| Statement Builder | §8 slots |
| Value Chain Map | §2 group placement, §14 |
| Next Step (changed) | §5 review, §11 |

## Consequences

- Every primitive is additive on the wire; a 0.3 peer ignores unknown commands, events and
  plan fields. Existing definitions change only in `layout` and in votes now being held until
  the step ends; strings saved before this change still load (a stored `template` is read as
  the matching layout).
- The engine still names no structure; `agnostic.test.ts` stays green.
- Agents may not take seats, and the guidance in the agent skills keeps them off ballots,
  placements and consent: they may write to side boards (the parking lot is an agent's job).
- Ballots open at the end of their step by default, so a group always sees the spread before
  the next step builds on it.
