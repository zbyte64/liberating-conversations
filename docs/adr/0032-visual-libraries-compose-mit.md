# 32. Visual libraries: compose MIT libraries, not a whiteboard SDK

## Context

ADR 31 made every structure a purpose-built board with a tactile sticky-note feel, a clutter
budget and a motion grammar (`docs/STRUCTURE_VISUAL_CATALOG.md` §1–§2). The first boards were
hand-built (`NoteBoard.svelte`, `surfaces/animation.ts`), and the catalog's template, axis,
seat, graph and drawing surfaces would mean much more of the same. We reviewed adopting an
SDK instead, with a move to React acceptable if it fit better:

- **Whiteboard SDKs** (tldraw, Excalidraw, Quickdraw, Plait, BlockSuite) model an infinite
  canvas with a toolbar, which catalog §1.1 says not to borrow. Excalidraw and Quickdraw
  cannot render custom cards, and Plait has no Svelte binding. tldraw fits technically but
  needs a production licence key per deployment: the free hobby licence is discretionary and
  requires an on-canvas watermark. That conflicts with free self-hosting (ROADMAP §1–§2) and
  with the no-inline-attribution rule (catalog §1.4). Our CC BY-SA 4.0 licence permits
  commercial use, so the project is not "non-commercial" either.
- **Canvas drawing libraries** (Konva, Fabric.js, PixiJS, Leafer) would trade the DOM's buttons,
  focus, ARIA and test ids for pixels.
- The catalog is mostly cards placed in regions with motion between them. The hardest
  requirement is the motion grammar (carry-over glide, regrouping, cascade, grab mid-glide).
  Motion now offers its layout and shared-element animations (`animateLayout`,
  `data-layout-id`) without React, which removes the reason to switch frameworks.

## Decision

Stay on Svelte 5 and **compose MIT-licensed, framework-free libraries** behind the existing
surface components: **Motion** for the motion grammar, **dnd-kit** for drag and drop,
**auto-animate** for small non-card lists, **rough.js** for template drawing, **Svelte Flow**
for Social Network Webbing only, and **perfect-freehand** for bounded drawing pages. The
engine stays the store of record; no library keeps a synced document.
`docs/VISUAL_LIBRARIES.md` is the integration guide.

## Consequences

- Surfaces keep their props contracts; the engine and protocol are untouched by the swap.
  The hand-rolled drag code in `NoteBoard.svelte` and `surfaces/animation.ts` are replaced.
- Every dependency, transitive ones included, must carry a permissive licence (MIT,
  Apache-2.0, ISC, BSD-2/3-Clause or 0BSD), with no licence key, watermark or telemetry.
  GSAP (free but proprietary) is only a fallback and would need its own ADR.
- **Amended for the canvas family (integration guide §5 step 4).** The rule first read "MIT
  or Apache-2.0". Svelte Flow is MIT, but `@xyflow/system` depends on nine d3 packages: eight
  ISC and `d3-ease` BSD-3-Clause. Both licences are permissive and impose nothing MIT does
  not, so the rule now names the permissive family instead of two licences. Copyleft and
  source-available licences stay excluded.
- dnd-kit's Svelte binding is pre-1.0: pinned exactly and confined to the board and zone
  components.
- The combination of Motion layout animation and dnd-kit drag on one card is unproven; the
  Phase 7 spike in the integration guide must pass before more surfaces move to it.
- Functional e2e runs under reduced motion; one visual spec covers motion.
- Engine gaps surfaced by the libraries are scheduled as model work, not worked around in the
  view: a stack command. The narrow-form reorder needs no model change: it rewrites the moved
  card's `pos.y` between its new neighbours in one `moveNote` (integration guide §4.5).
