# 41. Note ink and reply stacks

Proposed amendment in ADR 0063: a room rule can set replies to `reflect` or `off`.

## Context

Participant feedback on 2026-12-20 said the surfaces feel plain, that sticky notes are hard to
follow when they change colour or size between scenes, and that when one note answers another
it is not clear they belong together. People asked to choose their own sticky-note colour, and
for the colour to stay with a card rather than changing with the scene.

The room already gives each author a roster ink (the first six people in join order take the
palette, later people hash their stable seat id), but that ink was derived only in the client:
the engine carried no colour on a card. There was also an `attachedTo` link for structure-
specific chains (Ecocycle, feedback on a station card, 15% help), which is a different idea
from a note answering another note on a board.

Two rules from `DESIGN.md` still apply: colour never encodes state, and cards keep one face
across scenes. The change therefore has to be additive on the wire and in the engine, and
must not turn a colour into a semantic marker.

## Decision

### 1. Author-chosen ink per note card, defaulting to the author's roster ink

`Artifact` gains `ink?: number` (an integer 0–5 indexing the six-colour participant palette,
notes only). Absent means "the author's own roster ink", so existing values and cards render
as before. `postNote` takes an optional `ink`; it refuses a non-integer, a value outside 0–5,
and either `ink` or `replyTo` on a non-notes artifact.

A new command `colorNote { artifactId, noteId, ink: number | null }` (`contribute`) sets or
clears a note card's ink: its author or a facilitator may send it (amended 2026-12-23; it
originally mirrored `editNote`: the card's author, or a facilitator on a
`writer: 'facilitator'` artifact). `null` clears `ink` back to the author's default. The event
is `noteColored { artifact }`, carrying the whole card; undo is the
same command with the previous ink, just as `editNote` and `moveNote` are undone by another
command carrying the previous value. `editNote`, `moveNote`, carry-over and rejoin keep
`ink`.

`FlowSession` gains `colorNote(artifactId, noteId, ink)`, `setPreferredInk(ink | null)` and
`preferredInk`: while a preferred ink is set, `saveNote` stamps it on a notes artifact unless
the caller passes an explicit `ink`; it is never applied to lists, votes or commitments. The
MCP bridge's `post_note` and `summarize_step` tools pass optional `ink` through.

Colour remains a preference, never state. The palette is named (Mint, Coral, Periwinkle, Lilac,
Pink, Lime) for labels and screen readers, and no rule or renderer may infer meaning from a
card's colour.

### 2. One-level reply stacks through `replyTo`

`Artifact` gains `replyTo?: string` (notes only): the noteId of the card this note answers on
the same notes artifact. `postNote` takes an optional `replyTo`, which must name a live card
of the same artifact in the same step that the sender can see — not deleted, not another
person's held or unreleased card (a hidden target is refused `unknown-note`, so a probe cannot
learn it exists). Stacks are one level deep: if the target itself has a `replyTo`, the new
card stores the target's `replyTo`, so every reply points at the root.

**Amendment (2027-01-01).** A reply to a reply also stores `answers`, the noteId of the reply it
answers. The stack stays one level deep; the card's foot says whom it answers ("Seat C to
Seat A"). Agents in every assembly run lost track of this, and wrote the name into the text by
hand. Views leave `answers` out when the viewer may not read the card it names.

Carry-over keeps `replyTo` only when the parent card is carried into the same target artifact;
otherwise the reply travels as a root. Deleting a parent leaves its replies untouched (they
render as roots while the parent is gone), and undoing the delete restores the stack because
the replies still carry the parent's id.

The summary view builds one card per note card, list entry, vote candidate and consent verdict
instead of merging values by owner and label. `SummaryArtifactView` gains `owner` (peer id,
absent for group/room cards), `ink`, `noteId`, `replyTo` (the parent summary card to stack
under) and `badge` (for example `"4 dots"` or a verdict label); an assembled statement stays
one card. `NoteCardView` and `ArtifactView` carry `ink` and `replyTo`, and `linesOf` indents a
reply under its parent when the listed cards include both.

The web surfaces draw a stack with the shared `.note-stack` contract: replies keep the full
note card face and tuck under the parent instead of changing size or style.

## Consequences

- The wire change is additive: new optional `ink`/`replyTo` fields on note artifacts, optional
  `ink`/`replyTo` on `postNote`, a new `colorNote` command and `noteColored` event. Peers that
  ignore them keep interoperating; no protocol schema changes because engine payloads are
  validated by the engine.
- `ink` survives edit, move, carry and rejoin with no extra reconciliation; `replyTo` is
  intentionally lost when its parent does not travel to the same artifact, keeping stacks
  local and renderers simple (an orphan is a root).
- The summary no longer merges several notes into one card, so a summary card maps one-to-one
  onto the note, list entry, vote candidate or verdict it represents and can be stacked and
  coloured like a board card.
- Held and author-only privacy rules extend to reply targets: another person's held card
  cannot be answered until it is visible.
- Tests must cover ink and reply validation, `colorNote` authority (author, facilitator, and a
  plain participant refused) and undo, carry keeping ink and dropping an orphan `replyTo`, and
  the one-view-per-card summary shape.
- No change to the colour-never-encodes-state rule; any future surface that colours a card
  must read the card's fields for meaning.

## Amendment (2026-12-23): a facilitator may recolour any note

A facilitator tidying the board needs to change a card's colour without editing its words. The
`colorNote` authority widens from "the card's author, or a facilitator on a `writer:
'facilitator'` artifact" to "the card's author, or any sender holding `facilitate`". All other
checks stay: the running step and a `notes` artifact, writer refusal, `agents-excluded`, ink
range 0–5, and `null` returning the card to its author's roster ink. A plain participant is
still refused `unknown-note` on somebody else's card. The web board shows an always-reachable
colour control on every posted note and reply for its author and for facilitators.
