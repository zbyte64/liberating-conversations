# 80. Fold a duplicate card into the one it repeats

Status: accepted. From all three assembly runs (`what-to-build-next` runs 1 and 2,
`only-we-offer` run 2), where near-duplicate options and proposals split the dots and sent the
consent round round its loop again and again: n459/n463 and n460/n462 in run 2, five
near-identical offer sentences in `only-we-offer`, about thirty overlapping options on the
Impact & Effort map in run 1. Builds on ADR 0035 (notes and votes), ADR 0041 (note identity)
and ADR 0049 (proposal versions).

## Context

When people write alone and then share, the same idea often arrives twice in different words.
A dot vote then splits between the copies, and a consent round asks everyone to answer each
copy. Today the only remedy is for one author to set their card aside, which throws their
words away. Seats in run 2 withdrew a duplicate proposal mid-round; others rewrote cards as
"Merged" placeholders that then showed up on the grid.

Nobody but the author should make a card disappear. A facilitator or agent merging other
people's cards would decide what counts as "the same", which is a judgement that belongs to the
person who wrote it.

## Decision

### 1. An author folds their own card into another

`foldNote { artifactId, noteId, into, relayFor? }` (`contribute`, relayable like `editNote`):
the author of `noteId` folds it into `into`, another live card of the same notes artifact on
the step.

- The folded card leaves the board like a card set aside (`noteDeleted` semantics). From then on
  it takes no dots, placements or consent answers, and a folded proposal leaves the round.
- Its words aren't lost. The target card gains a `folded` entry `{ owner, noteId, text,
  source? }`, shown on the card as "Also written by Bo: …" and carried, exported and blanked
  with the card. Folding a card that holds earlier folds moves them along, so whoever folds it
  reads them first: the panel lists what is already on both cards, and `fold_note` refuses, quoting
  the words, until it is called with `withFolded: true`. Otherwise one fold after another can put a
  card under a point it never made.
- What others hung on the folded card, such as a question and its answers, moves to the target
  (`attachedTo`; `attachedFrom` keeps where it was first asked). An amendment that moves this way
  does not count as an amendment of the target. Cards that hang on cards of their own board stay.
- The target's text, version and answers don't change. Its author can still edit the text to
  take in the folded wording, which makes a new version where the card is versioned.

### 2. Only on the shared board, never during a deal

Folding happens on a step whose board everyone sees (`visibility: 'all'`), and both cards must be
readable by everyone: held, author-only and withheld cards can't be folded or folded into, so
folding never reveals a card early. A card dealt in a routed round can't be
folded, as with setting it aside. A card can't be folded into itself or into a card that is
itself folded.

A whole room folds at the same moment, so a card is often gone when the next person acts on it
(`focal-next-build-1`: 11 folds, 2 questions and a dozen placements were refused this way):

- What is hung on a folded card (a question, a reaction) goes to the card that took its words, with
  `attachedFrom`, as what hung there already did. An amendment doesn't: it changes one proposal's
  own words, so it is refused and told where to look.
- When two authors fold into each other, the second fold finds the other card already inside its
  own. It is accepted and changes nothing.
- A fold into a card that went into a third one is refused, and the refusal quotes the third. Its
  words may say something else, and only the author can tell.
- An agent's placement (`place_card`, `place_cards`) follows to the card that took the words, unless
  the member has placed that one. The reply shows that card's words, so the member can move it.
  A consent answer never follows: it is about the exact text.

### 3. Folding happens before counting

Dots, placements and answers already on the folded card are not moved to the target: moving
them would decide for the people who cast them. The structures ask for folding where it helps
and before anything is counted: Consent Round's clarifying questions, and Impact & Effort's
options and placement steps.

## Consequences

- Duplicates collapse into one card with every author's words on it, and the count that follows
  is on one card.
- It's opt-in. Nothing detects duplicates; the prompts ask, and people do it.
- A fold can't be undone by the target's author. The folding author can post their card again.
