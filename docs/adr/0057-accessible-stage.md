# 57. An accessible stage: category colour, prompt cards on the board, column view, calm mode

## Context

The room is meant for any group, and that includes people who read slowly, read little, or do
not speak: cognitively impaired participants and nonverbal autistic adults among them. The
stage as built asked a lot of them. A step's words sat in a column of prose beside the board,
apart from the notes that answered them. Colour said only who wrote a note; structures had a
black-and-white glyph and nothing more. A phone showed the same board squeezed narrow, and a
person could take part only by typing.

The request (2026-12-23) asked for colours that convey data, iconography for quick
comprehension, support for nonverbal autistic participants, a more immersive board where the
targets, goals and instructions are on the board and notes stack in response to prompts, and a
maximally accessible alternative on a phone: the board collapsed into a column of grouped notes.
It also set a tone: a sophisticated palette (the neurodiversity infinity sign, not the
primary-colour puzzle), because autistic people are adults who read subtlety.

`DESIGN.md` already ruled that a note's colour is its author's and never its state, and the
catalog (§1.4) already asked for "the prompt: one card, large". Both hold.

## Decision

### 1. Category colour belongs to structures and prompts

Every shipped structure belongs to one of seven categories named for what it does for the group
(Connect, Ideas, Understand, Help, Decide, Act, Reflect), and custom structures are Other. This
follows the Pip Decks model: a category is a hue, a line glyph and a name, always shown together,
so colour is never the only channel. The map lives in the web app (`apps/web/src/lib/categories.ts`)
beside the structure glyphs, not in the structure schema: it is presentation, and a custom
structure needs no new field to render.

The hues are deep and spectrum-ordered, with no yellow (amber still means "now"), and each meets
4.5:1 as text on the sheet and the field in its theme. A category hue appears on prompt cards,
the progress line, the builder and beside a structure's name. It never fills a participant's
note: replies keep their author's ink (ADR 0041).

### 2. The step's words are a prompt card on the board

While a step runs, the anchor column is gone. The step's prompt card heads the board: category
label, structure, step title, a pictogram strip, the prompt, the step's target as progress pips
with words, who I am with, one-tap answers (ADR 0056) and the next step's pictograms. A surface
with zones, rungs, columns, places or slots heads each group with a zone prompt card, and that
group's notes stack under it. The facilitator's lines move to an "Only you" card beside the
prompt card; the console pill floats at the lower left. Pre-start keeps the host's anchor column.

### 3. Pictograms are derived, not authored

A step's pictograms (who, what, how long, who sees it) are computed from what every step already
declares: its grouping, its artifacts and their kinds, its visibility and its duration. No
structure file changes, and custom structures get pictograms for free. A structure that needs a
different strip can be given one later as an optional override; none does today.

### 4. Symbol cards

A note of one to three emoji renders as a symbol card: its author's ink, the symbols drawn
large. This is a rendering rule over ordinary notes, so it needs no engine change and exports as
the text it is.

*Amended 2026-12-25:* the composer's Symbols grid (one tap posted a symbol note) was removed as
redundant with the emoji button; an emoji-only note still renders as a symbol card.

### 5. Column view and calm mode are per-device choices

The column view (every step as one column of prompt cards, each followed by its notes, mine
first, full width, untilted; diagrams collapsed to their zones with a "Move to…" menu instead of
dragging) is on by default under 48rem and can be pinned on or off at any width. Calm mode turns
off tilt, motion and pulse. Both live in the View sheet and in `localStorage` (`libcon.simple`,
`libcon.calm`), are applied before first paint, and are never sent anywhere. Every step's own
affordance stays available in the column view.

## Consequences

- `DESIGN.md` gains the Category Rule, the prompt card, zone prompt card, pictogram strip,
  one-tap answers, symbol card, View sheet, calm mode and column view; the anchor column is
  limited to pre-start.
- Every grouped surface heads its groups with the shared `ZonePrompt` component, so a group looks
  the same in the board and the column view.
- A new structure needs a category entry in `categories.ts`; a test fails when a shipped
  structure has none.
- `reducedMotion()` in `surfaces/motion.ts` also answers for calm mode, so scripted motion has one
  switch; CSS motion is turned off under `data-calm` beside the reduced-motion rule.
- The e2e test-id contract is kept: the step's ids moved onto the prompt card.

## Amendment (2026-12-23): the prompt card is the board; glyph colours; names once

The first build pinned the prompt card in a column at the board's left from 80rem up, and at
1024×768 the prompt card and the facilitator's card filled the screen before any note. Review
asked for the prompt on the board, with the answers stacked on it, for every glyph to carry a
colour, and for dyslexic readers to be spared repeated words.

- **Step poster.** The running step's board is its prompt card: one frame in the category hue,
  the prompt card's words (and the facilitator's "Only you" card) as its head, and the surface
  under a hairline inside the same frame: notes, a diagram with its tray, or zone cards with their
  notes. `FlowPanels` renders it from a `head` snippet the room page passes; `Stage` has no prompt
  slot. Live notices sit above the poster, the quiet disclosures under it.
- **Glyph colour.** Structure and category glyphs take the category hue. Every other glyph takes
  its word class in the modified Fitzgerald Key, the colour code AAC symbol boards use (people,
  actions, things, describing, social, questions, no/stop), from
  `apps/web/src/styles/iconography.css`. The key was chosen over "every glyph takes its context's
  colour" because AAC users already read it; the cost is a second colour code beside the category
  hues, kept apart by role (category hues frame cards, Fitzgerald hues draw glyphs).
- **Names once.** A glyph's name is written at its first use on a page; later uses show the glyph
  alone with a tooltip (hover, focus, long press) and the name as the accessible name. Controls
  that repeat on every card (Reply, the dot, Change colour) are glyph-only.
- **Recolour.** A posted note can be recoloured by its author or a facilitator (ADR 0041
  amendment), from a palette control in the card's foot.
