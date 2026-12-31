# 82. Two-lane maps: paired opposites and worse paths under each step

Status: proposed. From the Probe-Based Innovation recipe (`research/catalog/innovation-tactics.md`)
and its string `research/strings/probe-decision-features.json`, whose Time Machine and
Multiverse Map steps run today on workarounds. Builds on ADR 0035 §4 (chains), ADR 0040 (zones
and boards), ADR 0042 (held scores and spread) and ADR 0074 (`part-of`, the pattern for a
group-made relation with a cap).

## Context

Two tactics in the recipe need a board with two lanes that refer to each other:

- **Time Machine** writes a best world and a worst world, then pairs each hope with its
  opposite fear and writes the missing opposite. The pair is what the group reads.
- **Multiverse Map** writes one person's best-world path step by step, puts under each step
  what happens instead in the worst world (at most three alternatives, or split the step), and
  labels each branch with how likely it is.

What we have:

- the `lanes` board shape (2–5 lanes on a shared time axis), which draws lanes but doesn't link
  cards across them;
- `attachTo`, which gives a card one parent: enough for "this worse path hangs on that step",
  but nothing draws the chain as a lane with its alternatives beneath, and nothing caps the
  alternatives;
- `links` with `knows`, `influences`, `advises`, `depends-on` and `part-of`, none of which means
  "is the opposite of".

So the string uses two plain lists for Time Machine (the pairing exists only as a sentence in the
prompt) and a left-growing chain with attached cards for Multiverse Map. Its branch percentages
are held 0–10 scores per worse path, read on a separate score board.

The deck asks for one number per branch, written on the card. One number on a card is someone's
guess shown as the group's. Held independent estimates with their spread (ADR 0042) are the
democratic version, and the string already uses them.

## Decision

### 1. `opposite-of` pairs cards across two zones

`LINK_RELATIONS` gains `opposite-of`. It is symmetric: the board and export draw one pair, not
two directions. A `links` artifact that declares it names the two zones it pairs:
`opposites: [zoneA, zoneB]`, both zones of its `between` notes artifact. The engine refuses a
pair whose ends are in the same zone, or not in those two zones. Moving a paired card into the
other zone is also refused.

A card may have more than one opposite, up to 4 (`OPPOSITE_MAX`). Pairing is the group's act,
like bundling: anyone who may write the links artifact may pair, and an agent never pairs or
writes a missing opposite unless it relays someone (D4). Cards that have no opposite show
"No opposite yet", which is a prompt to write one, never a gap an agent fills.

### 2. A `lane-flow` surface draws a path with worse paths beneath

A new surface, `lane-flow`, reads a self-attaching notes artifact (the path) and a second notes
artifact that attaches to it (the alternatives). It draws the path left to right in the top lane
and each step's alternatives in the lane beneath, under the step they replace. A notes artifact
may declare `attachMax` (1–12). The engine refuses a card that would give its parent more than
`attachMax` children, with `attach-full`, and never moves cards already there. Multiverse Map
sets 3.

### 3. How likely is a held score drawn on the branch, never a number on the card

A step with `lane-flow` may also read a `score` artifact over the alternatives. Once the score
opens, each alternative shows its spread (min to max, and the count of people who scored it)
beneath the card. A mean is never shown as the label. Counts of people who reached a step are
evidence, and belong to signal cards with a source (ADR 0083), not to the map.

## Consequences

- The Time Machine and Multiverse Map variants in the string become ordinary steps: `opposite-of`
  on a `lanes` board, and `lane-flow` with a score. Their attribution notes drop the "until
  two-lane maps exist" wording.
- The relation, the zones check, `OPPOSITE_MAX`, `attachMax` and `attach-full` need engine
  tests, a permissions-matrix sample, a command-schema sample, schema regeneration and spec text.
- Other structures can use `attachMax`. Social Network Webbing and Ecocycle traps have the same
  unbounded-children problem.
- Not done here: arrows with free-text labels, and branching more than one level deep. A worse
  path that branches again should become its own path.
