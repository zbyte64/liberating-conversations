---
name: Liberating Conversations
description: A full-bleed step: each structure owns the viewport, the board is the item, everything else is a rail or a line low.
world: "pop-culture-shelf-vertical-video-feed-surface"
colors:
  field: "#eef0f5"
  sheet: "#ffffff"
  hairline: "#d6dae5"
  ink: "#12141c"
  paper-ink: "#ffffff"
  slate: "#2b2f45"
  now-amber: "#ffc21a"
  now-amber-ink: "#241a00"
  info: "#1d5fd1"
  success: "#127254"
  warning: "#9a5b00"
  error: "#b4232a"
  note-mint: "#7ce0c3"
  note-coral: "#ff9e7a"
  note-periwinkle: "#9db8ff"
  note-lilac: "#d1b0ff"
  note-pink: "#ff9ec7"
  note-lime: "#c8e66b"
  note-text: "#14161f"
  cat-connect: "#a8385a"
  cat-ideas: "#a84f1c"
  cat-understand: "#4a7326"
  cat-help: "#0f6f69"
  cat-decide: "#2a56a3"
  cat-act: "#5b44ad"
  cat-reflect: "#86398a"
  cat-other: "#555b6e"
typography:
  display:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "2rem"
    fontWeight: 800
    lineHeight: 0.92
    letterSpacing: "0.005em"
    fontVariation: "'wdth' 62"
  time:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 800
    lineHeight: 1
    fontFeature: "'tnum' 1"
    fontVariation: "'wdth' 62"
  prompt:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 400
    lineHeight: 1.4
  body:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1rem
    letterSpacing: "0.14em"
  small:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.4
rounded:
  field: "0.625rem"
  note: "0.9rem"
  box: "1rem"
  board: "1.25rem"
  pill: "9999px"
spacing:
  gutter: "1rem"
  gutter-wide: "1.5rem"
  rail: "6rem"
  dock: "4rem"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper-ink}"
    rounded: "{rounded.field}"
  button-outline:
    textColor: "{colors.ink}"
    rounded: "{rounded.field}"
  rail-glyph:
    size: "2.75rem"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
  sticky-note:
    backgroundColor: "{colors.note-mint}"
    textColor: "{colors.note-text}"
    rounded: "{rounded.note}"
    padding: "0.85rem 0.95rem 0.6rem"
  prompt-card:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.note}"
    padding: "0.85rem 1rem 0.9rem"
  time-pill:
    backgroundColor: "{colors.now-amber}"
    textColor: "{colors.now-amber-ink}"
    rounded: "{rounded.pill}"
    padding: "0.25rem 0.75rem"
---

# Design System: Liberating Conversations

## Overview
**Creative North Star: "The Full-Bleed Step"**
Each step of a Liberating Structure owns the whole viewport. The board is the item, and the
board is the step's prompt card: one poster framed in the structure's category colour, the step's
words at its top and the notes that answer them on it, underneath. Everything else is a rail of
line glyphs at the edge. There are no toolbars, no side panels and no infinite canvas: a
participant sees the poster, their notes on it, and the composer at hand. The facilitator sees
the same stage plus an "Only you" card of what to say in the poster's head, and a console pill at
the lower left: play or pause, Next step, and Controls.

The stage is built for people who read slowly, read little, or do not speak. Every step says
what to do three ways at once: a pictogram strip (who, what, how long), a short prompt, and the
full instructions one tap away. Anyone can answer a prompt card with one tap, or post a symbol
card instead of words. A device can ask for the column view (one column of prompt cards and
their notes) and for calm mode (no tilt, no motion, no pulse). Nothing on the stage talks down:
the copy stays plain and adult, the palette deep and quiet.

The field is the surface. By day it is a cool daylight grey; at night a deep slate. Both themes
share one grammar, so a participant who switches devices or systems finds the same layout with
the colours inverted. Ink carries the text, paper carries the participant's notes, and amber is
kept for one job: "now", the running time and anything not yet seen.

Motion is the step snap. When a step advances, the outgoing step slides up as one complete item
and the incoming one settles in from below. Cards that carry over travel to their new places
instead of vanishing. Each motion is a state change; under reduced motion each one becomes an
instant change with a brief highlight.

The product is plain and privacy-literal (PRODUCT.md). The visual language is quiet on purpose:
nothing on screen is decorative, and nothing claims more than the page can show.

**Key Characteristics:**
- One step, one viewport: the stage is a grid of top line, board and rail, not a page.
- The step's prompt card is the board, framed in its category colour; notes sit on it under the words.
- Paper notes on the poster: bright, rounded, slightly tilted, soft-shadowed.
- A condensed heavy display voice for structure names, the time and the product name.
- Every glyph is coloured by what it means: its category, or its word class in the Fitzgerald Key.
- A glyph's name is written once on a page; after that the glyph stands alone, with a tooltip.
- Light and dark from one set of roles; the participant note inks never change.
- Meaning is never colour alone: every colour that says something sits beside a glyph.

## Colors
A cool neutral field, one ink for text and action, one amber for "now", seven deep category
hues for structures and their prompts, and six fixed note inks for participants.

### Primary / Secondary / Tertiary / Neutral
The palette has no brand hue. The field and the ink carry the design; the amber, the category
hues and the note inks are the only saturated colours on the stage, and each has one job.

- **Field** (#eef0f5 day, #14161f night): the base-100 surface every step fills edge to edge. There are no frames between regions; regions are separated by the field itself.
- **Sheet** (#ffffff day, #1c1f2b night): a lifted surface one step above the field, used for inputs and the builder's string cards. Hairlines around it are #d6dae5 day and #2b2f45 night.
- **Ink** (#12141c day, #f4f5fa night): all text, rail glyphs and the solid primary action. The solid action inverts with the theme (paper-ink on ink).
- **Slate** (#2b2f45): the secondary surface; in night it is the hairline colour.
- **Now amber** (#ffc21a day, #ffcf3f night): reserved for "now". It fills the running time, the unseen-count badge on a rail glyph, the ring on a card that another person just added, and the pulse of a waiting knock. By day it is only ever a fill or a ring, never text on the field.
- **Status** (info, success, warning, error): used only for states the participant must act on: the tear-off target while over it, validation alerts, the insecure-context notice. Night values are lighter so they read on slate.

### Category hues (structures and prompts)
Every structure belongs to one of seven categories, named for what it does for the group (the
category is a hue, a line glyph and a name, always together). The hues run in
spectrum order after the neurodiversity infinity sign, deep and slightly muted rather than a
primary-colour scheme; yellow is left out because amber means "now". Each meets 4.5:1 as text on
the sheet and the field in its theme, so a category's name is written in its own colour.

| Category | Glyph | Day | Night | What it does |
|---|---|---|---|---|
| Connect | messages-square | #a8385a | #f291ac | Meet each other and hear every voice |
| Ideas | sparkles | #a84f1c | #f3a06e | Come up with many ideas, then build on the best |
| Understand | search | #4a7326 | #a9d27a | Make sense of what is going on |
| Help | life-buoy | #0f6f69 | #63d0c4 | Help one person with their challenge |
| Decide | check-check | #2a56a3 | #94b4ff | Choose together what to focus on |
| Act | flag | #5b44ad | #b8a6ff | Turn what we know into next steps |
| Reflect | sunset | #86398a | #e59ce6 | Look back and learn from it |
| Other | shapes | #555b6e | #aab0c2 | A custom structure |

The structure-to-category map lives in `apps/web/src/lib/categories.ts`; the tokens in
`apps/web/src/styles/categories.css`. A category colour appears on the step poster's frame and
label, a zone card's border, the progress line's segment, the builder's string cards and on every
structure and category glyph. It never fills a participant's note.

### Iconography (the Fitzgerald Key)
Every glyph has a colour, chosen by what it means. A structure's glyph and its category's glyph
take the category hue. Every other glyph takes its word class in the modified Fitzgerald Key, the
colour code AAC symbol boards use, so a person who reads an AAC board already knows it.

| Word class | Day | Night | Glyphs |
|---|---|---|---|
| People | #735600 | #f0c860 | on your own, with N, everyone, agent, the lobby's waiting people |
| Actions | #1d6829 | #7fd88a | write, talk, post, reply, start, Next, undo, dot, fold, Agree |
| Things | #9c4100 | #ffa05c | instructions, boards, history, symbols, files, links |
| Describing | #1a55bd | #8ab8ff | time, visibility, layout, theme, calm, colour, View |
| Social | #a02a63 | #ff8cc0 | chat, emoji, Love it |
| Questions | #6b3fb0 | #c4a0ff | help, info, Not sure |
| No / stop | #ab2128 | #ff8a8a | close, set aside, remove, pause, end, Disagree |

Each day hue meets 3:1 on the field, the sheet and every note ink, and 4.5:1 on the field and
the sheet. A glyph on a note keeps the day hue at night, because the note inks do not change. A
glyph on a solid fill (the primary button, an open rail glyph, an amber badge) takes the fill's
content colour. Status glyphs keep their status colours. The people hue is a deep ochre stroke,
never an amber fill: amber still means "now". The tokens and classes (`.icon-people` …
`.icon-negate`, `.icon-category`) live in `apps/web/src/styles/iconography.css`.

### Note inks (participant)
- **Mint, coral, periwinkle, lilac, pink, lime** (#7ce0c3, #ff9e7a, #9db8ff, #d1b0ff, #ff9ec7, #c8e66b): each author starts with their own ink, taken from join order (the first six people get one ink each; anyone after them gets an ink from a hash of their seat). "Ada's ink" is the same on every rung and every screen. An author may pick any of the six for their next cards. After a card is posted, its author or a facilitator may recolour it (ADR 0041). The card keeps that ink everywhere it appears. The same six inks in both themes. Note text is always #14161f.

The tonal ramps in the sidecar are synthesised from each canonical value; they are not taken from a
shipped scale. The note inks are fixed hues, not tonal families, and have no ramp.

### Named Rules
**The Amber Rule.** Amber means now: the running time, an unseen count, a card that just arrived. Nothing else is amber.

**The Ink Rule.** Note cards carry dark text on every ink, in both themes. A note's colour is its author's choice, never its state.

**The Category Rule.** A category hue belongs to a structure and its prompts. A reply never takes its prompt's colour, and a category hue never appears without its glyph. The category's name is written once on the page (the poster's head, a list's first entry of that category, a heading), and its glyph carries it after that.

**The Glyph Rule.** A glyph's colour is its meaning: its category, or its Fitzgerald word class. No glyph is drawn in plain ink except on a solid fill.

## Typography
**Display / Body / Label fonts:** Archivo (variable width) with the system sans fallback. There is no second family and no monospace in the stage; the proposals diff is the one exception and it is not a stage surface.

Archivo is used in two widths. The condensed heavy width (wdth 62, weight 800, uppercase) is the display voice: structure names, the time and the product name. Normal width carries prose, prompts and controls. Labels are small tracked capitals.

### Hierarchy
- **Display** (800 weight, condensed width, uppercase, line-height 0.92, tracking 0.005em, about 2rem on a phone and clamp(2.5rem, 4.2vw, 4rem) on a wide screen): structure names, the step title, the product name on the home page.
- **Time** (800 weight, condensed, tabular figures, about 1.5rem on a phone and 1.875rem wide): the one time display on the stage, inside a pill.
- **Prompt** (400 weight, about 1.125rem on a phone and clamp(1.125rem, 1.45vw, 1.5rem) wide, line-height 1.4, measure capped at 40ch): the step's words. The step's only prose on the stage.
- **Body** (400 weight, 1rem, line-height 1.5): sheets, chat, summaries and home copy.
- **Small** (400 weight, 0.875rem, line-height 1.4): secondary prose on the stage: meta rows, counts, hints, audience cues, empty states.
- **Label** (600 weight, 0.75rem, tracking 0.14em, uppercase): section labels in sheets, and the rail's glyph captions (0.75rem there too, tracked 0.06em to fit the 6rem rail).

These six sizes are the whole ramp: 0.75, 0.875, 1, 1.125, 1.5 and 2rem, and a fluid size clamps between two of them. Nothing a person reads or presses is smaller than 0.75rem. The one exception is a figure scaled with its container (the 25/10 countdown numeral), which says so in an inline detector comment. Secondary text is a base-content mix that passes 4.5:1 in both themes, never an opacity utility. Placeholders pass 4.5:1 as well.

## Layout
Narrow first. While a step runs the stage is a top line of progress, the board and the rail. The
board is the step poster: the step's prompt card grown to frame everything the step collects. Its
head (the prompt card's words, and the facilitator's card) sits at the top and the surface fills
the poster under a hairline: the notes, a diagram and its tray, or zone cards with their notes.
On a phone the rail is a bottom dock of 4rem and its glyph buttons stretch across the width.

From 48rem up the board takes everything left of a 6rem rail. The head is one banner row (the
lead at the left, the words and answers in the middle, the facilitator's "Only you" card at the
right from 64rem), so the first notes show on first view at 1024×768. The poster fills the
board's height and grows past it only when what it holds needs more: a diagram keeps a readable
floor, and the board scrolls. The prompt card is never beside the board. Live notices (a speaking
round, an open process change, a waiting cohort) sit above the poster; the quiet disclosures (start
a speaking round, ask to change the process) sit under it. Before the session the host's lobby
and Start keep an anchor column at the left. A stage with no rail gives back the rail.

**Column view.** Under 48rem by default, or at any width when a device asks for it (View sheet,
"Simple view"), every step reads top to bottom: the poster's head, then each group's prompt card
followed by its notes, mine first, untilted, all on the poster. Diagrams collapse to their zones
as groups, and a "Move to…" menu stands in for dragging. Every step's own affordance (dots, the
share flip, held notes, seats) stays in the column. The stage carries `data-column` while it is on.
**The Columns Rule:** a wide board in the column view is still not one card per row. Notes are
a grid of column cards (`.note-grid`, one `--note-col-w` width, several to a row on a desktop),
and a surface's sibling boards (lanes, slots, side boards, categories, zones) sit side by side
as columns (`.zone-columns`, up to three across a desktop board), each holding its own cards;
only a phone stacks them one under another.

Gutters are 1rem on a phone and 1.5rem from 48rem up. The board is a size container, so cards
size with the board (`cqi` units) rather than the viewport. A card grid grows cards with the
width, so a wide screen gets fewer and larger cards, never a scatter of small ones.

Templates (fixed diagrams) keep their aspect and fit the screen whole; zoom in to read them at full
size, then scroll sideways. They never reflow. A place means the same zone on every screen.
A diagram's labels render at 12px or more wherever it is drawn: where a phone would shrink them
below that (the value chain map, proposal board previews), the diagram keeps a minimum width inside
its own sideways scroller (`data-scroll-x`) with a "Scroll sideways for the whole map." cue, and
the page itself never scrolls sideways. Board frames are sandboxed documents; they embed Archivo's
Latin variable subset as a `data:` font (encoded once per page), so diagram labels are Archivo too.
A frame declares the parent's colour scheme, so its canvas stays transparent and its ink and paper
follow the theme at night.

**Growth, not spill.** Every region that holds notes has a floor of one note (`--note-min-h`, or
`--note-col-min-h` in the column view) plus its composer, and grows with its content: the poster
and the stage scroll; a surface never clips a card to a sliver, never spills past the poster's
edge, and never prints over the disclosures or the console under it. The stage reserves the
console's and the docked composer's height at its foot, and its scrollers carry a top scroll
padding equal to the top line, so nothing scrolled into view lands under the bar.

## Elevation & Depth
Depth is tonal first. The field is the lowest layer; sheets and inputs lift a step above it with
a sheet colour and a hairline. There are no hard offset shadows and no coloured glows.

Cards are the one place that casts shadow, and they use the paper shadow. Lifted cards (held by a
finger or a pointer) use the lifted shadow. Both shadows are theme tokens: their values change
between day and night, so the card reads the same in both.

**Shadow Vocabulary:**
- **Paper** (`--shadow-paper`): every note card at rest and every sheet-style container; small contact shadow plus a broad soft drop. The console pill, toasts and bands cast none.
- **Lifted** (`--shadow-lifted`): a card while it is dragged; a deeper and wider drop than paper.

### Named Rules
**The Paper Rule.** A card casts a paper shadow and nothing else casts shadow. A region is never boxed in a shadow; it is separated by tone.

## Shapes
Rounded everywhere, but at several radii, each with one job:
- **Field** (0.625rem): buttons, inputs and the builder's title field.
- **Note** (0.9rem): the note card and the sheet-style strings.
- **Box** (1rem): sheets' top corners.
- **Board** (1.25rem): the board's own frame where a board is inset, and the top corners of the
  phone's anchor strip.
- **Pill** (full): rail glyphs, the time pill, the progress segment ends, the badge and the author chips.

Note cards tilt by a deterministic jitter of at most ±2° per card, so a board looks hand-placed and
the same card tilts the same way on every screen. The tilt is applied with CSS `rotate`, which
leaves `transform` to motion and `translate` to drag.

Borders are one hairline (1px, base-300) on sheets and fields. The tray of cards without a place is
a shelf, not a box: the cards rest on one hairline above the board. A dashed 2px border marks only
the tear-off strip, and only while a card is dragged over it. Focus is a 2px ink outline offset
2px; a field's focus sits on its own border as one line.

## Components
**Rail glyphs** are the always-there actions: Guide (the step's instructions), Chat, Undo and History, plus Lobby (a
door) for the host once the session runs. Each is a 2.75rem circle with a 1px hairline ring that
fills with ink (inverted to field) when its sheet is open. Each glyph takes its Fitzgerald colour
(Instructions and Boards things, Chat social, Agent and Lobby people, Undo an action, View
describing) and carries a tracked-caps label beneath it: the rail is the one place each of these
names appears on the page. Unseen counts and
knocks sit on the glyph as an amber pill. Undo is disabled, not hidden, when there is nothing to
undo. Before the session the same door glyph, with its knock count, heads the lobby in the host's
anchor column, where the host admits people next to Start.

**Composer** is one line that grows with its text: a field and a round + (or ✓) button, Enter to
post, Shift+Enter for a new line. No Save bars and no field labels on screen; the placeholder says
what to write, in the artifact's own words ("My challenge…"), and adds "Enter to post" only for a
fine pointer outside the column view. **The Dock Rule:** a composer sits where its note will
land, and it sits there the same way on every step. In the column view (Simple view, at any
width) and on a phone, one writing composer (the last visible one) floats at the board's lower edge on every step, whether the board is short or long;
any other composer stays in flow after its cards. It looks the same on every step: a floating
bar with its band (`data-docked`) at the board's lower edge, whether or not notes run under it.
It is never drawn inside the poster on one step and floating on the next; judge this across a
structure's steps, not one screen at a time. The board's scroll padding includes its height, so
every card can scroll fully clear of it. When the docked composer's notes can land in more than
one place (a category, a zone), the bar carries a picker of where the note goes, so writing
never means scrolling to a per-zone field. A wide board view docks nothing: every composer, the step's own writing included,
sits in flow on the poster inside the group it adds to: right after that group's cards, or at the top of
the column a new card joins ("To discuss"), never in a band under the board or at the poster's
foot under other panels. On a narrow board the field takes the whole
row; the swatch, pickers, audience cue and + share one row beneath it. A step with several
writable artifacts has one composer with a segmented choice of what to write ("Topic | Clarifying
question"), never a stack of composers. A sentence starter ("We propose that")
sits above a full-width field, and optional extras (driver, review date) take their own row. A
step that hangs ideas on earlier cards adds a "Hang on" picker naming the target cards by their
text. A step with nothing to write shows one "Read-only in this step." line, not one per card.
Disabled fields are inert: field ground, a faint outline, muted text, never a white sheet that
looks more active than an enabled one.

**Own answer.** A step that asks each person for one plain answer has no composer: the person's
own sticky heads the stack under the prompt, empty with a "Type your answer…" nudge, and they
write on its face. Enter or leaving the note saves it, a tap on the saved text writes on it
again, and one quiet line under it says "Saved." and who sees it. The field takes the face
text's font and wrap, so the note is the same size empty, written, read and seen by others.
Every value of one artifact sits under one prompt head, one sticky per person, with the author
in the foot (a group's owner list truncates, the whole list in its tip) and the reactions on
the note itself. A partner round shows the pair as their answers from the step before, two
stickies joined by a line (a note-size name card for somebody who wrote none), with the round's
notes under them in the same frame.

**Time pill** is the single timer on the stage: a condensed, tabular numeral in a pill. While the
timer runs the pill is solid amber; while paused it is an outlined pill with the word "Paused"
shown beside the time, so everyone in the room can see it. It sits at the right of the top line.

**Progress line** is the top line: one segment per structure, the current structure subdivided
into its steps, each filling with elapsed time. It replaces any "step N of M" prose on screen.
Step names sit under their segments while every one fits whole; when they don't, only the current
and next names show, wrapping rather than cutting mid-word. Upcoming names are a 60% ink mix, done
70%, current full ink and semibold; every segment carries its name as a title. On a phone the
names give way to the one "structure · step" line.

**Step poster (the board)** is the running step's prompt card grown to be the board: the sheet
colour, a 3px border in the structure's category hue, the note radius and the paper shadow. Its
head is the prompt card's words, unframed: a head row with the structure's glyph alone (the top
line writes its name) and the fold control, the step title in display type, the round in tracked
caps, the pictogram strip (its first item is the category: glyph and name in the hue, tracked
caps, on its own row above the glyphs so the glyph row never orphans; never a label above the
title), the prompt, the step's target as progress pips with words
("1 of 2 dots placed"; a budget vote counts in its own unit, "$30 of $100 placed", one pip per
chip), who I am with (ink chips with names, shown only when the group is larger than one), the
one-tap answers, and a "Next:" line with the next step's pictograms as glyphs alone. When the
prompt is clamped (three lines on a phone, the banner's measure on a wide screen) "Read all of
it" opens Instructions, at every width; it shows only while the text is actually cut. The head
folds to its head row, title and pictograms; the fold is kept per device. Under a hairline the
poster holds what the step collects.

**Zone prompt card** heads each group of notes on a surface with zones, rungs, columns, places or
slots, on the poster: the same frame at a 2px border, the category glyph alone (the poster named
the category), the group's name and prompt, how many notes answer it, and the one-tap answers as
glyphs and counts. The group's notes stack under it. Its count names what it counts (cards, ideas,
questions, options, placements, axes), never "notes" for things that are not notes. Where a step hangs ideas on earlier cards (dimensions, questions), each target card heads its group by its own
text.

**Columns and lanes** (Lean Coffee, Agenda) are zones laid side by side: each is one frame that
grows with its cards, its title and count in its head and never under a card; there is no frame
inside a frame and no fixed backdrop behind a lane that its cards outgrow. A lane that names a
state holds the cards in that state as the session runs: the topic being discussed sits in
"Discussing", finished topics in "Discussed". A lane the structure never fills is not shown; a
lane that fills only on a later step says in one sentence how a card gets there. In the column
view the lanes stay side by side on a desktop board (the Columns Rule).

**Criterion glyphs.** Each scoring criterion (Ease, Impact, Fun, or a custom one) has its own line
glyph in the describing colour, beside its name where the name is written once and alone after
that. A category glyph never stands in for a criterion: one glyph means one thing on a page.

**Pictogram strip** says what a step asks without reading: two to four line glyphs in their
Fitzgerald colours (who in people ochre, what in action green, how long and who sees in
describing blue), ordered who → what → how long. On the step's own card each has a one- or
two-word caption ("On your own", "Write", "5 min"); repeated (the "Next:" line) the glyphs stand
alone with tooltips, and a value such as "5 min" stays. They are derived from what the step
declares (its grouping, its artifacts, its visibility and its time), so every structure, custom
ones included, has them.

**One-tap answers** sit on every prompt card: Agree (action green), Not sure (question purple),
Disagree (no red) and Love it (social pink), each an outlined pill with its glyph and the room's
count. The step's card writes the four words once; zone cards and phones show glyph and count,
with the word as a tooltip and the button's name. One answer per person per card; tap again to
take it back. The room sees counts, never names (ADR 0056). The chosen pill fills with a wash of
the category hue and a ring in it.

**Tooltip** names a glyph shown without its word: a small ink label above the glyph (or beside it
in the rail) on hover, on keyboard focus and on a long press on touch; the long press does not
press the control, and a tap elsewhere dismisses it. Hover tooltips don't open on coarse pointers.
A tooltip near an edge aligns to that edge so it stays inside the viewport. The word is also the
control's accessible name. A tooltip hides while its control's menu is open.

**Facilitator card** ("Only you") holds the line to say, the step's advice and what comes next:
an unframed region of the poster's head marked by the eye-off "Only you" tag, beside or under the
step's words. It is not a card inside the card. Participants never see it.

**Console** (facilitators only) is a pill at the board's lower left (above the composer on a
phone): play or pause, Next step, and Controls. It casts no shadow; the stage reserves its height
so nothing sits under it. Controls opens the full console as a wide sheet over the board. The time
itself shows once, in the time pill. A warning on Next speaks only about the step being left.

**Primary button** is a solid ink fill with paper text on the field radius; it is the one solid
action per screen (Create a room, Start). **Outline button** is every other text button: a 1px
ink-mix border on the field radius, transparent fill, inverting to solid ink when pressed or
chosen (`aria-pressed`). daisyUI's default `.btn` is this outline, so no text button sits on the
board without a boundary. A step's main action (consent choices, Add, Save, scores, tools) is at
least 44px tall on a phone; every control is at least 24px everywhere. Ghost buttons are for
glyph-only controls. Buttons are not uppercase: the tracked caps belong to labels.

**Unplaced state.** A slider or placement with no value shows a neutral track and a Place action
(which commits the midpoint); only a placed value shows a thumb, so "not placed" never looks like
"neutral". Native controls take the ink as their accent colour, never the browser's blue.

**Empty states.** Every region that can be empty says so in one plain sentence ("No drawings yet.
They appear here as people finish.", "Nothing is circled yet.", "No lines yet.", "Open seat" on an
empty chair). A blank field is never a state.

**Sticky note** is the universal artifact: every structure, the summary and the result panels show a
contribution as this card. Only the layout around it changes (grid, column, ladder, diagram). A
card has its ink, dark text, a paper shadow, a 0.85rem / 0.95rem padding, the note radius and one
type size. Cards are the same width everywhere (`--note-w` wide and `--note-min-h` tall at
minimum; in the column view one `--note-col-w` width with `--note-col-min-h`), so a note
keeps its shape from one step to the next; only a card placed on a diagram scales with it.
**The Face Rule:** the card holds the note and everything that belongs to it or asks something
of it, on its own paper: its text, author line, provenance and the per-note icons in the foot
(reply, dot, colour, reactions), and the × in its top right corner (**the Corner Rule**: on
every card and every surface, never in the foot beside the reactions, never under the card).
What a step asks of the card (consent, done or drop, join, share flags, outcome and time box,
scores, placement sliders, review dates, link pickers, Move to…) is the card's answer row
(`.note-strip`): the face's last child, under one hairline in the note's dark ink, so the face
above it keeps its shape and the answer row only adds height inside the card. Nothing the
note owns or asks hangs off the card's side or below it. **The Answer Rule:** the answer row's
choices look and act like the dot and the reactions: pills in the note's dark ink with a glyph
and a short word (`.note-choice`), filled with ink when chosen, each keeping its width when it
toggles so the row never reflows; a fact in the row (a due date, helpers, a status) is plain
text with its glyph, never pill-shaped. A card with an answer row stands straight. Cards with answer rows sit in the note grid like any other
card, several to a row on a wide board. A person's notes stay in view for the whole structure: on a step that does
not show them, they appear read-only under "Your notes" on the poster. Where a layout needs a
smaller footprint, the card shows fewer lines and opens on tap; its type never shrinks. One note
is one card: results never
merge several notes into one card, and a page renders a note once (note roots carry
`data-note-id`; "Your notes" leaves out what the surface already shows). The author line shows the author's display name, also on
your own cards (never "You", never "(you)" in the text). A card being scored blind (25/10) is
neutral paper with no author line or ink until the scores are revealed. The provenance mark ("From"
and the rung it was born on, a quiet outlined label in the note's dark ink) sits in the card's
foot beside the author line, never under the card. A card that another person has just added gets an amber ring until it is touched or about
four seconds pass. A held or kept card has a dashed hairline and an "Only you" tag (an eye-off
glyph with its label) in its foot. Tear-off is a quiet × in the card's top right corner, always
reachable on touch. Editing one's own card happens on the card: a tap on its text opens the
field in place of the text. The foot carries the card's controls as glyphs alone, because they repeat on
every card: Reply (action), the dot (action) and Change colour (a palette, describing), which its
author and any facilitator can use on a posted card to pick one of the six inks.

**Reply stack.** A card written in answer to another card sits under it in a stack. The replies are
indented and tuck slightly under the card above, at full card size, and the stack moves as one.
Stacks are one level deep. **The Reply Rule:** a person answers other people's notes, never their
own. Reply shows only on someone else's note; a step that asks for an answer on a card (an offer
of help in 15% Solutions, a question for a partner) uses the same reply: the answer is a sticky in
the answerer's ink in the reply stack, never a bespoke row, thread or full-width button.

**Named levels.** A scale whose levels are named for colours (Red, Amber, Green) shows each
level's colour: the level's pill carries its glyph and word on a wash of its status hue (error,
warning, success) with a ring in it when chosen, so the colour, the glyph and the word agree.
The status hues stand in here; the now-amber stays for "now".

**Composer** offers the six inks as swatches (the checked one carries a check glyph, not only its
colour) and an emoji button that inserts at the caret. Beside it, a glyph and label say who will
see the card: only you, your group, or the room. A solo step whose notes are visible to the group
is private to its author while it runs, so its cue reads "Only you, in this step.", matching the
poster's "Only you" pictogram.
The keyboard and touch way to place a card on a diagram is the "Move to…" menu, in the card's strip.
A sentence slot nobody has filled shows as a dashed "[Label]" gap, never a raw "{id}"; a summary
lists an unfinished statement's parts instead of the sentence.

**Symbol card** is a note of one to three emoji and nothing else. It is the same card in its
author's ink, with the symbols drawn large in its middle, so a person who answers without words
is read at a glance.

**View sheet** (the View glyph in the rail) holds how this device shows a room: Simple view
(Auto, On, Off), Calm mode, and the theme. Each choice stays on the device.

**Calm mode** (`data-calm` on the root) turns off the tilt, every motion and every pulse: each
change is instant, as under reduced motion, and amber stays as a still ring.

**Structure glyphs.** Each structure has a line glyph, drawn in its category's hue. It sits beside
the structure's name where the name is written; where the name is already on the page (the poster
head under the top line), the glyph stands alone with the name as its tooltip.

**Sheets** open from the rail's edge over the board without blocking it: beside the rail on wide
screens, rising from the dock on narrow ones. They are non-modal, so the participant can keep
writing while chat is open. Escape or the close control returns focus to what opened them.

**Home** puts the product name in condensed display capitals low at the left over the field, one
line of what the product is, the name field and the Create a room primary action. No hero image,
no marketing claim.

## Do's and Don'ts
### Do:
- **Do** let each step fill the viewport: the board is the step's prompt card, and the rail sits on its edge.
- **Do** keep one timer, one prompt and one home for a participant's notes on every screen.
- **Do** use Archivo's condensed heavy width for structure names, the step title, the time and the product name, and normal width for everything else.
- **Do** draw every glyph as a 1.5px line in its meaning's colour: its category, or its Fitzgerald word class.
- **Do** write a glyph's name once on a page, and let the glyph stand alone with a tooltip after that.
- **Do** keep amber for now: the running time, an unseen count, a just-arrived card.
- **Do** keep every participant note in one of the six inks with dark text, in both themes, and let its author choose which.
- **Do** show who sees a card or a composer with a glyph and its label, never with colour.
- **Do** tilt cards by their deterministic ±2° jitter and nothing more.
- **Do** make every state change an instant change under reduced motion, with a brief outline on what moved.
- **Do** keep the "Read the original" link and the Liberating Structures attribution reachable from the info drawer and the footer, as PRODUCT.md requires.
- **Do** make the step's prompt card the board, with the notes that answer it on the card under the words; a zone's notes stack under its zone card.
- **Do** pair every colour that means something with a glyph: a category with its glyph (and its name once on the page), an ink with its author's name, a count with its noun.
- **Do** say each step three ways: pictograms, a short prompt, and the full instructions one tap away.
- **Do** keep every step's own affordance available in the column view.
- **Do** give every text button a visible boundary, and every control at least 24px (44px for a step's main action on a phone).
- **Do** let regions grow with their content and the stage scroll; never clip a card or print over the text below.
- **Do** put a composer where its note will land: in flow on the poster from 48rem up, floating at the board's lower edge on every step below it.
- **Do** keep everything a note owns on the note, and frame a note and its widget strip with one hairline.
- **Do** answer a card with a reply sticky under it, and offer Reply only on other people's notes.
- **Do** lay out cards that carry widgets in the same note grid as any other card.
- **Do** lay a desktop board's notes several to a row, and a surface's sibling boards side by side as columns, in the column view too.
- **Do** put the × in every card's top right corner, and every answer a step asks of a card in the card's answer row.
- **Do** say what an empty region is waiting for, in one sentence.
- **Do** use only the six ramp sizes and the five radii.
- **Do** tint text selection with a light ink wash and give native controls the ink accent.

### Don't:
- **Don't** draw a box around a region: separate regions by the field. The step poster is the one frame, because it is the prompt card itself.
- **Don't** put the step's prompt beside the board, in a side column or a panel.
- **Don't** put amber on text over the field by day; it reads as a fill or ring only.
- **Don't** add a kicker or eyebrow above a display heading; a label is a label, never a line above a title.
- **Don't** use hard offset shadows, glows or gradients on cards; shadow is the paper token only.
- **Don't** use a system display face or a second family for headings.
- **Don't** show roster, capability strings, step counters as prose, the activity log, export controls or facilitator buttons during a participant's step.
- **Don't** animate anything longer than about one second, except the release cascade; nothing moves without a state change behind it.
- **Don't** let a note's colour encode its state; colour is its author's.
- **Don't** colour a note with its prompt's category, or show a category hue without its glyph.
- **Don't** write the same glyph's name twice on a page, or repeat a category's name under a heading that already says it.
- **Don't** use a primary-colour scheme, cartoon art or exclamation marks to look "friendly": the people this serves are adults.
- **Don't** use emoji as interface icons; emoji are what people write (symbol cards).
- **Don't** hang a step widget (vote, tag, keep/strike, Why?, scores, Move to…), a note's data (provenance, tags, counts, due dates) or its × under or beside the card: they are inside it.
- **Don't** put the × in the card's foot or on the line of its reactions.
- **Don't** name a level by a colour without showing that colour.
- **Don't** offer Reply, help or any answer on a person's own note.
- **Don't** dock a composer in a band under the board on a wide board view, or leave it mid-board in the column view or on a phone.
- **Don't** draw a frame inside a frame, or let a card cover a column's title.
- **Don't** show a lane the structure never fills.
- **Don't** let one glyph stand for two things on a page.
- **Don't** use amber in a diagram except on a zone that is lit or active now.
- **Don't** show a raw template token, an internal id or "undefined" to a person.
