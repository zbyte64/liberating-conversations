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
  time-pill:
    backgroundColor: "{colors.now-amber}"
    textColor: "{colors.now-amber-ink}"
    rounded: "{rounded.pill}"
    padding: "0.25rem 0.75rem"
---

# Design System: Liberating Conversations

## Overview
**Creative North Star: "The Full-Bleed Step"**
Each step of a Liberating Structure owns the whole viewport. The board is the item, and everything
else is either a rail of line glyphs at the edge or a line of words anchored low. There are no
toolbars, no framed regions and no infinite canvas: a participant sees the prompt, their own
board filling the field, and the composer at hand. The facilitator sees the same stage plus a
collapsed console under the prompt: play or pause, Next step, and Controls.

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
- One step, one viewport: the stage is a grid of top line, board, anchor and rail, not a page.
- Paper notes that float on the field: bright, rounded, slightly tilted, soft-shadowed.
- A condensed heavy display voice for structure names, the time and the product name.
- Line glyphs in a rail, each with a tracked-caps label beneath it.
- Light and dark from one set of roles; the participant note inks never change.

## Colors
A cool neutral field, one ink for text and action, one amber for "now", and six fixed note inks
for participants.

### Primary / Secondary / Tertiary / Neutral
The palette has no brand hue. The field and the ink carry the design; the amber and the note inks
are the only saturated colours on the stage.

- **Field** (#eef0f5 day, #14161f night): the base-100 surface every step fills edge to edge. There are no frames between regions; regions are separated by the field itself.
- **Sheet** (#ffffff day, #1c1f2b night): a lifted surface one step above the field, used for inputs and the builder's string cards. Hairlines around it are #d6dae5 day and #2b2f45 night.
- **Ink** (#12141c day, #f4f5fa night): all text, rail glyphs and the solid primary action. The solid action inverts with the theme (paper-ink on ink).
- **Slate** (#2b2f45): the secondary surface; in night it is the hairline colour.
- **Now amber** (#ffc21a day, #ffcf3f night): reserved for "now". It fills the running time, the unseen-count badge on a rail glyph, the ring on a card that another person just added, and the pulse of a waiting knock. By day it is only ever a fill or a ring, never text on the field.
- **Status** (info, success, warning, error): used only for states the participant must act on: the tear-off target while over it, validation alerts, the insecure-context notice. Night values are lighter so they read on slate.

### Note inks (participant)
- **Mint, coral, periwinkle, lilac, pink, lime** (#7ce0c3, #ff9e7a, #9db8ff, #d1b0ff, #ff9ec7, #c8e66b): each author starts with their own ink, taken from join order (the first six people get one ink each; anyone after them gets an ink from a hash of their seat). "Ada's ink" is the same on every rung and every screen. An author may pick any of the six for their next cards, or recolour one of their own cards (ADR 0041). The card keeps that ink everywhere it appears. The same six inks in both themes. Note text is always #14161f.

The tonal ramps in the sidecar are synthesised from each canonical value; they are not taken from a
shipped scale. The note inks are fixed hues, not tonal families, and have no ramp.

### Named Rules
**The Amber Rule.** Amber means now: the running time, an unseen count, a card that just arrived. Nothing else is amber.

**The Ink Rule.** Note cards carry dark text on every ink, in both themes. A note's colour is its author's choice, never its state.

## Typography
**Display / Body / Label fonts:** Archivo (variable width) with the system sans fallback. There is no second family and no monospace in the stage; the proposals diff is the one exception and it is not a stage surface.

Archivo is used in two widths. The condensed heavy width (wdth 62, weight 800, uppercase) is the display voice: structure names, the time and the product name. Normal width carries prose, prompts and controls. Labels are small tracked capitals.

### Hierarchy
- **Display** (800 weight, condensed width, uppercase, line-height 0.92, tracking 0.005em, about 2rem on a phone and clamp(2.5rem, 4.2vw, 4rem) on a wide screen): structure names, the step title, the product name on the home page.
- **Time** (800 weight, condensed, tabular figures, about 1.5rem on a phone and 1.875rem wide): the one time display on the stage, inside a pill.
- **Prompt** (400 weight, about 1.125rem on a phone and clamp(1.125rem, 1.45vw, 1.5rem) wide, line-height 1.4, measure capped at 40ch): the step's words. The step's only prose on the stage.
- **Body** (400 weight, 1rem, line-height 1.5): sheets, chat, summaries and home copy.
- **Label** (600 weight, 0.75rem, tracking 0.14em, uppercase): section labels in sheets and the rail's glyph captions (about 0.625rem there).

## Layout
Narrow first. The stage is a grid of four rows: a top line of progress, the board, the anchor and
the rail. On a phone (under 48rem) the anchor sits beneath the board and takes at most 45% of the
height; the rail is a bottom dock of 4rem and its glyph buttons stretch across the width.

From 48rem up the grid is three columns: an anchor column of clamp(17rem, 28vw, 27rem) at the left
carrying the words, the board in the middle, and a rail of 6rem at the right edge with its
glyphs stacked vertically. A stage with no anchor gives its column back to the board; a stage with
no rail gives back the rail.

Gutters are 1rem on a phone and 1.5rem from 48rem up. The board is a size container, so cards
size with the board (`cqi` units) rather than the viewport. A card grid grows cards with the
width, so a wide screen gets fewer and larger cards, never a scatter of small ones.

Templates (fixed diagrams) keep their aspect and fit the screen whole; zoom in to read them at full
size, then scroll sideways. They never reflow. A place means the same zone on every screen.

## Elevation & Depth
Depth is tonal first. The field is the lowest layer; sheets and inputs lift a step above it with
a sheet colour and a hairline. There are no hard offset shadows and no coloured glows.

Cards are the one place that casts shadow, and they use the paper shadow. Lifted cards (held by a
finger or a pointer) use the lifted shadow. Both shadows are theme tokens: their values change
between day and night, so the card reads the same in both.

**Shadow Vocabulary:**
- **Paper** (`--shadow-paper`): every note card at rest and every sheet-style container; small contact shadow plus a broad soft drop.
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
**Rail glyphs** are the always-there actions: Instructions, Chat, Undo and History, plus Lobby (a
door) for the host once the session runs. Each is a 2.75rem circle with a 1px hairline ring that
fills with ink (inverted to field) when its sheet is open. Every glyph carries a tracked-caps label
beneath it, because a glyph alone is not enough for a first-time participant. Unseen counts and
knocks sit on the glyph as an amber pill. Undo is disabled, not hidden, when there is nothing to
undo. Before the session the same door glyph, with its knock count, heads the lobby in the host's
anchor column, where the host admits people next to Start.

**Composer** is one line that grows with its text: a field and a round + (or ✓) button, Enter to
post, Shift+Enter for a new line. No Save bars and no field labels on screen; the placeholder says
what to write. On a phone the composer is pinned at the board's lower edge and opens the anchor
strip: the strip's rule and shadow sit above the composer, so composer, prompt and step read as one
strip under the board.

**Time pill** is the single timer on the stage: a condensed, tabular numeral in a pill. While the
timer runs the pill is solid amber; while paused it is an outlined pill with the word "Paused"
shown beside the time, so everyone in the room can see it. It sits at the right of the top line.

**Progress line** is the top line: one segment per structure, the current structure subdivided
into its steps, each filling with elapsed time. It replaces any "step N of M" prose on screen.

**Anchor (the words)** holds who I am with (ink chips, shown only when the group is larger than
one), the step title in display type, the round label in tracked caps, and the prompt. On a phone
the prompt is clamped to three lines with a "Read all of it" link that opens Instructions, and the
anchor is a strip over the board's lower edge, with rounded top corners, a hairline and a soft
shadow, so a board scrolled under it reads as behind it.

**Console** (facilitators only) is a pill under the prompt: play or pause, Next step, and
Controls. Controls opens the full console as a wide sheet over the board. The time itself shows
once, in the time pill.

**Primary button** is a solid ink fill with paper text on the field radius; it is the one solid
action per screen (Create a room, Start). **Outline button** (the console's Controls and the sheets) has a
1px ink border on the field radius and inverts on press. Buttons are not uppercase: the tracked
caps belong to labels.

**Sticky note** is the universal artifact: every structure, the summary and the result panels show a
contribution as this card. Only the layout around it changes (grid, column, ladder, diagram). A
card has its ink, dark text, a paper shadow, a 0.85rem / 0.95rem padding, the note radius and one
type size. Cards size to their text up to a cap. Where a layout needs a smaller footprint, the card
shows fewer lines and opens on tap; its type never shrinks. One note is one card: results never
merge several notes into one card. The provenance mark (the rung it was born on) sits in the card's
foot. A card that another person has just added gets an amber ring until it is touched or about
four seconds pass. A held or kept card has a dashed hairline and an "Only you" tag (an eye-off
glyph with its label) in its foot. Tear-off is a quiet control in the card's corner, always
reachable on touch.

**Reply stack.** A card written in answer to another card sits under it in a stack. The replies are
indented and tuck slightly under the card above, at full card size, and the stack moves as one.
Stacks are one level deep.

**Composer** offers the six inks as swatches (the checked one carries a check glyph, not only its
colour) and an emoji button that inserts at the caret. Beside it, a glyph and label say who will see
the card: only you, your group, or the room.

**Structure glyphs.** Each structure has a line glyph. It sits beside the structure's name in the
builder, the templates and the step anchor, and never appears without the name.

**Sheets** open from the rail's edge over the board without blocking it: beside the rail on wide
screens, rising from the dock on narrow ones. They are non-modal, so the participant can keep
writing while chat is open. Escape or the close control returns focus to what opened them.

**Home** puts the product name in condensed display capitals low at the left over the field, one
line of what the product is, the name field and the Create a room primary action. No hero image,
no marketing claim.

## Do's and Don'ts
### Do:
- **Do** let each step fill the viewport: the board is the field, and the anchor and rail sit on its edges.
- **Do** keep one timer, one prompt and one home for a participant's notes on every screen.
- **Do** use Archivo's condensed heavy width for structure names, the step title, the time and the product name, and normal width for everything else.
- **Do** pair every rail glyph with its tracked-caps label; a glyph is a line drawn in the ink colour at 1.5px stroke.
- **Do** keep amber for now: the running time, an unseen count, a just-arrived card.
- **Do** keep every participant note in one of the six inks with dark text, in both themes, and let its author choose which.
- **Do** show who sees a card or a composer with a glyph and its label, never with colour.
- **Do** tilt cards by their deterministic ±2° jitter and nothing more.
- **Do** make every state change an instant change under reduced motion, with a brief outline on what moved.
- **Do** keep the "Read the original" link and the Liberating Structures attribution reachable from the info drawer and the footer, as PRODUCT.md requires.

### Don't:
- **Don't** draw a box around a region: separate regions by the field, not by a frame, border or card.
- **Don't** put amber on text over the field by day; it reads as a fill or ring only.
- **Don't** add a kicker or eyebrow above a display heading; a label is a label, never a line above a title.
- **Don't** use hard offset shadows, glows or gradients on cards; shadow is the paper token only.
- **Don't** use a system display face or a second family for headings.
- **Don't** show roster, capability strings, step counters as prose, the activity log, export controls or facilitator buttons during a participant's step.
- **Don't** animate anything longer than about one second, except the release cascade; nothing moves without a state change behind it.
- **Don't** let a note's colour encode its state; colour is its author's.
