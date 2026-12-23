---
version: 1
slug: "src-routes-layout-svelte"
primary_target: "src/routes/+layout.svelte"
related_targets: ["src/routes/+page.svelte","src/routes/r/[...roomId]/+page.svelte"]
---

## Scope

Redesign of all of `apps/web`: the home page (create a room), the room (lobby, building the string before Start, every structure surface, facilitator console, summaries, export), history and about. `/build` is retired: the host builds the string as the first screen inside the room, before Start.

## Mode

Operate. Participants and the facilitator carry equal weight (PRODUCT.md).

## Constraints from the user (2026-12-14)

- Tailwind v4 + daisyUI 5. Standard daisyUI components for controls.
- Interactive elements use as much of the screen as the device offers, from 360px companion width to wide desktop.
- Nothing irrelevant to participation is on screen. Chat, undo, instructions and history are always reachable.
- The string is built inside the room by the host before Start, not on a separate page and not at room creation.
- The facilitator console is an overlay over the board, collapsed by default to the timer and Next.
- Both light and dark mode, following the system with a manual override.
- The e2e `data-testid` contract is preserved.

## Constraints from the user (2026-12-23): cognitive and nonverbal access

- Colours convey data: a category per structure, shown as hue + glyph + name together, on prompt cards, the progress line and the builder. Replies keep author ink, never the prompt's colour.
- A sophisticated, spectrum-ordered palette (the neurodiversity infinity sign), never the primary-colour puzzle scheme. Autistic people are adults: no cartoon tone or childish copy.
- Iconography for quick comprehension: a pictogram strip on every step, derived from the step's facts.
- Nonverbal targets: symbol cards, one-tap answers on every prompt card (ADR 0056), calm mode.
- The board is immersive: the step's prompt, target and instructions are a prompt card on the board; notes stack under the prompt card they answer; each zone has its own prompt card. The anchor column remains for pre-start only.
- Phone: the column view (one column of prompt cards and their grouped notes), default under 48rem, switchable at any width in the View sheet. ADR 0057.

## Direction contract

THESIS: Each step owns the whole viewport. The board is the item, and everything else is either a rail of glyphs at the edge or a line anchored low. This refuses the whiteboard default of toolbars, frames, side panels and the infinite canvas.

OWN-WORLD: A full-bleed field: deep slate at night, cool daylight grey by day. White (night) or ink (day) line glyphs sit in a vertical rail. A soft scrim carries the anchored text. Participant notes are bright, rounded cards with a slight tilt that float on the field. Amber is reserved for "now": the running time and anything unseen. Archivo: condensed heavy capitals for structure names and the time, normal width for prose, tracked small caps for labels. Buttons are outlined or solid with tracked caps. No boxes around regions.

STORY: A participant opens the link and sees the step's prompt low at the left, their board filling the rest, and the composer at hand. Without searching they write, move, vote, undo, read the instructions, open chat or look back at history. The host opens a room, builds the string on the same stage, admits people from a glyph that counts knocks, and presses Start. Each Next slides the next step in as one complete screen.

FIRST VIEWPORT: Room, participant, during a step. A thin top line of progress segments (one per structure, subdivided per step, filling with elapsed time) carries the time in condensed numerals at the right. The board fills the field edge to edge. The anchor column (lower left on wide screens, a bottom sheet strip on narrow ones) holds who I'm with, the prompt at 28–32px, and, for a facilitator, the collapsed console (timer control, Next step, Controls) under the prompt. The composer belongs to each surface and sits at the board's lower edge, beside the anchor column. The right rail (a bottom dock on narrow screens) holds Instructions, Chat, Undo and History, plus Lobby with an amber count for the host once the session runs. Before the session, the lobby is inline in the host's anchor column. Home: the product name in condensed display capitals low at the left over the field, one line saying what it is, the name field and Create room as the primary action.

FORM: Full-Bleed Step, the catalog challenger `pop-culture-shelf-vertical-video-feed-surface` (competitive), chosen by the user over the assigned #7 Two-Ink Riso, steered to support both light and dark. seed:eafc1757a9163307

FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"

## Signature interaction and motion

The step snap. When a step advances, the outgoing step slides up as one complete item and the incoming one settles in from below. Cards that carry over travel to their new places instead of vanishing. Reduced motion swaps this for an instant change with a brief highlight. Pressing a rail glyph opens its sheet from the same edge.

## Open decisions

- The History sheet shows this session's timeline (completed steps and the activity log). The device-level history page stays at `/history`.
