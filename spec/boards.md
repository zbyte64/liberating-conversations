# SVG board markup contract

A board is an SVG drawn exactly as written, inside a sandboxed frame (ADR 0040). A structure
declares its boards once in `boards: [{ id, title, svg, axes?, slots? }]` and a step names one
with `surface.board: <id>`. The schema for those declarations is
[`schemas/structure.schema.json`](schemas/structure.schema.json) (`Board`, `BoardAxis`,
`BoardSlot`); the words a board draws live in the definition, never in the markup.

## Frame, sandbox and limits

- The board renders in `<iframe sandbox="allow-same-origin" srcdoc="…">` with no
  `allow-scripts`. Its document carries the CSP

  ```text
  default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:
  ```

  Scripts and event handlers do not run, nothing external is fetched (no image, font, CSS
  `url()`, `href` or tracking pixel), and the author's CSS cannot reach the room's controls.
  `data:` images and fonts are allowed; inline `<style>` and SMIL are allowed.
- The app never parses, sanitises or rewrites the markup. The frame takes no pointer events;
  the room page draws cards above it, reads the same-origin document to hit-test, fills
  `data-text`, sets state attributes, applies the theme properties and lays cards out in the
  board's `viewBox` whatever its aspect ratio.
- A board's `svg` must start with `<svg` (after optional whitespace, XML declaration or
  comments) and be at most **48 KiB** (49,152 UTF-8 bytes). All the boards of one string total
  at most **192 KiB** (196,608 UTF-8 bytes).
- `viewBox` is required for meaningful geometry; a board with none defaults to an 800×500
  viewBox (8:5).

## Zone, axis and word grammar

| In the markup | On | Meaning |
| --- | --- | --- |
| `data-zone="id"` | any element | A zone. A point is in the zone when the element or a descendant is under the point (`document.elementsFromPoint`). Zone ids are the ids declared on the notes artifact whose cards go in them: `{ id, label, prompt? }` (1–12 per artifact). A `data-zone` the step does not declare is drawing only: no card is ever in it. |
| `data-zone-role="spot"` | a zone element | An area laid over the regions (a trap or a centre): a card is in it only when its centre is inside its bounding box. Absent: a region, and a card on a shared edge can belong to both adjacent zones. |
| `data-axis="id"` | `line`, `polyline`, `path` | An axis: `0` at the start of the path and `1` at its end. A point's value is the nearest point on the path (`getTotalLength` / `getPointAtLength`). The axis ids must match the `axes` declared on the board and used by `position` / `placement` artifacts. |
| `data-text="ref"` | `text`, `tspan` | Text the room fills in from the definition or the run. Whatever the element already holds is shown until the text arrives, and stays when the reference resolves to nothing. |

`data-text` references are one of:

- `zone.<id>` — the label of notes zone `<id>`;
- `zone.<id>.prompt` — that zone's prompt;
- `axis.<id>.label`, `axis.<id>.low`, `axis.<id>.high` — the three words the board's
  `axes` declaration gives axis `<id>`;
- `slot.<id>` — the text of the board's `slots` declaration: either fixed `text` or the
  rank-th most-dotted card of an earlier `votes` artifact (`from: { artifact, rank }`).

A board writes every declared label as a reference instead of repeating the word, so one board
can serve several structures with different words. Words that are not declared labels may be
drawn as plain text; they are decoration. The room reports declared zone ids missing from the
markup and `data-text` references that resolve to nothing, so authors can check a board
against its definition (built-in boards are checked in the Playwright suite).

Keyboard, screen-reader, agent and export views read the declared words and zone ids, not the
SVG, so every zone and axis must also be declared in the definition.

## State set by the room

| Attribute | On | Meaning |
| --- | --- | --- |
| `data-active` | zone elements | The step's active zone (`surface.activeZone`, e.g. the page new cards land in). |
| `data-lit` | zone elements | Zones named by `surface.highlight` (e.g. traps). |
| `data-occupied` | zone elements | Zones currently holding at least one card. |

The attributes are set (`data-active=""` etc.) while true and removed while false. The board's
own CSS decides what they look like. A zone's CSS must not rely on state attributes being
absent initially; the room sets them after loading.

## Theme properties

The room writes the current theme onto the frame document's root, and updates them when the
theme changes:

| Property | Meaning |
| --- | --- |
| `--libcon-ink` | Primary text and line colour. |
| `--libcon-paper` | Surface/background colour. |
| `--libcon-accent` | Highlight colour (active/lit zones, marks). |
| `--libcon-font` | Font family stack. |

Boards should use these (with a readable fallback, e.g. `var(--libcon-ink, #12141c)`) so they
remain legible in the day and night themes. A board that ignores them may be hard to read in
the dark theme.

## Example

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 400">
  <style>
    .board { --ink: var(--libcon-ink, #12141c); --paper: var(--libcon-paper, #eef0f5); --accent: var(--libcon-accent, #ffc21a); }
    .zone { fill: var(--ink); fill-opacity: 0.025; stroke: var(--ink); stroke-opacity: 0.18; pointer-events: all; }
    [data-zone][data-occupied] .zone { fill-opacity: 0.08; }
    [data-zone][data-lit] .zone { fill: var(--accent); fill-opacity: 0.16; }
    [data-zone][data-active] .zone { fill: var(--accent); fill-opacity: 0.24; stroke: var(--accent); }
    .label { fill: var(--ink); font: 700 18px var(--libcon-font, system-ui); }
  </style>
  <rect class="board" x="0" y="0" width="600" height="400" fill="var(--paper)" />
  <g data-zone="now">
    <rect class="zone" x="20" y="20" width="270" height="360" rx="16" />
    <text class="label" data-text="zone.now" x="155" y="56" text-anchor="middle">now</text>
  </g>
  <g data-zone="next">
    <rect class="zone" x="310" y="20" width="270" height="360" rx="16" />
    <text class="label" data-text="zone.next" x="445" y="56" text-anchor="middle">next</text>
  </g>
</svg>
```

The definition for that board supplies the words:

```json
{
  "id": "where-next",
  "title": "Where next",
  "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 600 400\">…</svg>"
}
```

and the notes artifact declares zones `now` and `next` with their labels and prompts.

## Authoring helpers

`@libcon/structures` exports pure generators for the common shapes (ADR 0040 §9). They run only
while a definition is being written; their output is ordinary SVG stored in the definition and
is never regenerated by the room, engine or board component.

| Function | Parameters | Output |
| --- | --- | --- |
| `gridBoard` | `{ columns: string[], rows?: string[] }` | One zone per column, or `<row>-<column>` cells when rows are given. |
| `queueBoard` | `{ columns: string[] }` | One to four columns whose headings and prompts sit above undrawn zone boxes; the surface draws each box so it grows with its cards (the topic queue). |
| `planeBoard` | `{ x, y, quadrants?: [TL, TR, BL, BR], centre? }` | Two `data-axis` paths, optional four quadrant zones and a `data-zone-role="spot"` centre. |
| `spectrumBoard` | `{ axis, stops?: number }` | One horizontal `data-axis` path with `stops` (2–12, default 5) marks. |
| `radialBoard` | `{ arms: string[] }` | Three to eight `data-axis` paths from the centre (0) to the rim (1). |

Generated markup uses `data-zone`, `data-zone-role`, `data-axis`, `data-text` references with
id fallbacks, `--libcon-*` properties and zone state selectors, and bakes in no words.

Over the MCP bridge (`packages/mcp-bridge`):

- `generate_board { shape, …params }` returns `{ shape, svg }` for `grid`, `plane`, `spectrum`
  or `radial`; the SVG can be edited and placed in a definition's `boards`.
- `libcon://board` returns the current step's `{ stepId, stepTitle, board, zones, axes }`: the
  board markup with its declared axes and slots, and the zones the step's notes artifacts
  declare (`{ artifactId, id, label, prompt? }`).
- `place_in_zone { artifactId, noteId, zone }` sends `moveNote` with `zone` only (`contribute`)
  so an agent or headless host can place a card by meaning; the engine refuses an undeclared
  zone, an agents-excluded step and cards the sender does not own. The browser may supply a
  position too, which stores where the card is drawn alongside its zone.
