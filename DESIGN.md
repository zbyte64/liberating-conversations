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
  icon-people: "#735600"
  icon-action: "#1d6829"
  icon-thing: "#9c4100"
  icon-describe: "#1a55bd"
  icon-social: "#a02a63"
  icon-question: "#6b3fb0"
  icon-negate: "#ab2128"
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

<!-- impeccable:design-map -->
Name: Liberating Conversations
World: pop-culture-shelf-vertical-video-feed-surface
Colors: base-100 surface; the step fills it edge to edge: field #eef0f5; all text, rail glyphs, solid primary action: ink #12141c; secondary surface; night hairline: slate #2b2f45 (+3 more in the sidecar)
Fonts: Archivo (display, time, prompt, body, label)
Type sizes: display 2rem, time 1.5rem, prompt 1.125rem, body 1rem, small 0.875rem, label 0.75rem
Spacing: gutter 1rem, gutter-wide 1.5rem, rail 6rem, dock 4rem
Radius: field 0.625rem, note 0.9rem, box 1rem, board 1.25rem, pill 9999px
North Star: "The Full-Bleed Step"
Rules:
- The Amber Rule. Amber means now: the running time, an unseen count, a card that just arrived.
- The Ink Rule. Note cards carry dark text on every ink, in both themes.
- The Category Rule. A category hue belongs to a structure and its prompts; its name is written once on a page.
- The Glyph Rule. A glyph's colour is its meaning: its category, or its Fitzgerald word class.
- The Paper Rule. A card casts a paper shadow and nothing else casts shadow.
- The Note Size Rule. A post-it is one size everywhere (`--note-w` by `--note-min-h`; `--note-col-w` by `--note-col-min-h` in the column view): on every step, round, wall, tray and summary, the same note keeps the same width and its face (text and foot) the same shape; an answer row only adds to the card's height, inside it; only a card placed on a diagram scales with it.
- The Face Rule. Everything that belongs to a note or asks something of it is inside the card, on its paper: its text, author line, provenance ("From 1"), the per-note glyphs in the foot, and, under one hairline at the card's foot, the answer row with what this step asks of the card (consent, done or drop, join, share flags, an outcome and time box, scores, review dates, Move to…). Nothing hangs under the card or beside it.
- The Corner Rule. A card's × (Set aside) sits in its top right corner, inside the card, on every card and every surface: never in the foot beside the reactions, never under or beside the card.
- The Answer Rule. A step's answer on a card looks and acts like the dot and the reactions: pills in the note's dark ink with a glyph and a short word, filled with ink when chosen. A pill keeps its width when it toggles, so the row never reflows.
- The Columns Rule. On a desktop board no list of notes is one card per row: cards sit several to a row, in the column view too (one `--note-col-w` width). A surface with sibling boards (lanes, slots, side boards, categories) shows them side by side as columns, up to three across a desktop board, each holding its own cards, and stacks them only on a phone; never one long board of stacked zones beside empty width.
- The Reply Rule. A person answers other people's notes, never their own: Reply (and any answer a step asks for on a card, such as an offer of help) shows only on someone else's note, and an answer is a sticky in the reply stack under that note, never a bespoke thread.
- The Dock Rule. A composer sits where its note will land. In the column view (Simple view, at any width) and on a phone, the writing composer floats at the board's lower edge on every step, short board or long, and looks the same on every step: a floating bar with its band, whether or not notes run under it, never drawn inside the poster on one step and floating on the next. When its notes can land in more than one place (categories, zones), the docked bar carries a picker of where the note goes. On a wide board view nothing docks: every composer is in flow on the poster inside the group it adds to, right after its cards (at the top of the column a new card joins), never at the poster's foot under other panels.
- The Keep Rule. A person's notes stay in view for the whole structure: a step that does not show them lists them read-only under "Your notes".
Elevation:
- Paper: --shadow-paper
- Lifted: --shadow-lifted
Don't:
- Don't draw a box around a region: separate regions by the field. The step poster is the one frame, because it is the prompt card itself.
- Don't put the step's prompt beside the board, in a side column or a panel.
- Don't put amber on text over the field by day; it reads as a fill or ring only.
- Don't add a kicker or eyebrow above a display heading; a label is a label, never a line above a title.
- Don't use hard offset shadows, glows or gradients on cards; shadow is the paper token only.
- Don't use a system display face or a second family for headings.
- Don't show roster, capability strings, step counters as prose, the activity log, export controls or facilitator buttons during a participant's step.
- Don't animate anything longer than about one second, except the release cascade; nothing moves without a state change behind it.
- Don't let a note's colour encode its state; colour is its author's.
- Don't colour a note with its prompt's category, or show a category hue without its glyph.
- Don't write the same glyph's name twice on a page, or repeat a category's name under a heading that already says it.
- Don't use a primary-colour scheme, cartoon art or exclamation marks to look "friendly": the people this serves are adults.
- Don't use emoji as interface icons; emoji are what people write (symbol cards).
- Don't hang a step widget, a note's data (provenance, tags, counts, due dates) or its × under or beside the card: they sit inside it. Don't leave a text button without a visible boundary.
- Don't put the × in a card's foot or on the reactions' line; it is the top right corner.
- Don't lay a desktop board's notes one per row, or stack a surface's sibling boards into one long board on a desktop.
- Don't name a level by a colour (Red, Amber, Green) without showing that colour: the level carries its colour (the status hues) beside its glyph and word.
- Don't show a lane nobody can fill on this step without one sentence saying how a card gets there.
- Don't draw a frame inside a frame: a column, lane or zone is one frame that grows with its notes, and no card ever covers its title.
- Don't show a column the structure never fills: a lane that names a state (Discussing, Discussed) holds the cards in that state as the session runs.
- Don't let one glyph stand for two things on a page: each scoring criterion, zone or option kind gets its own glyph.
- Don't use amber in a diagram except on a zone that is lit or active now.
Do:
- Do let each step fill the viewport: the board is the step's prompt card, and the rail sits on its edge.
- Do keep one timer, one prompt and one home for a participant's notes on every screen.
- Do draw every glyph as a 1.5px line in its meaning's colour: its category, or its Fitzgerald word class.
- Do write a glyph's name once on a page, and let the glyph stand alone with a tooltip after that.
- Do let regions grow with their content and the stage scroll; never clip a card or print over the text below.
- Do lay out cards that carry widgets (scores, consent, tags) in the same note grid as any other card, several to a row on a wide board, never one per row beside empty width.
- (+15 more)
Map: apps/web/src/lib/categories.ts
Map: apps/web/src/styles/categories.css
Map: apps/web/src/styles/iconography.css
Full: .impeccable/design-full.md (read a section when you need its detail)
