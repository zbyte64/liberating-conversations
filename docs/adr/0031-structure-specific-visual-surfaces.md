# 31. Structure-specific visual surfaces, not a generic canvas

## Context

After using the app, the structures felt unrooted: every step rendered the same generic
panels (prompt, notes, roster, timer), and `docs/ISSUES.md` recorded "Interface is cluttered
without a graphical UI". The obvious fix — a shared whiteboard like Miro or Excalidraw —
would hand every group the same infinite canvas and full toolbar and push the work of
drawing each structure onto the facilitator. That contradicts what Liberating Structures
are: each one specifies its own space, materials, and configuration (the "Space and
Materials" design element), and the physical layouts carry meaning (a turned back, a
spectrum line, an ecocycle diagram).

A review of all 43 structures on liberatingstructures.com
(`docs/STRUCTURE_VISUAL_CATALOG.md`, 2026-12-01) inventoried the visual and interactive
elements each structure uses and ranked the shared primitives by how many structures they
unlock.

## Decision

Each structure renders a **purpose-built visual surface**: only the elements its current
step needs, pre-arranged and engine-driven. The surface a step renders is **declared in the
structure definition** (a view component fed by the step's artifacts), with the current
generic panels as the fallback for definitions that declare none. Physical gestures become
state, not pixels (turned-back = per-role visibility; standing on the line = a position
value). The catalog is the design inventory; ROADMAP Phases 7–8 schedule the work, and the
former integrations/hardening phases move to 9–10.

## Implementation (Phase 7)

The decision above landed as: a step's optional `surface: { component, artifacts? }` in the
structure schema (carried opaquely into the plan), a dispatcher in `apps/web/src/lib/surfaces/`
that maps the five component names to Svelte components with the generic panels as the
fallback, and two generic mechanics the surfaces needed — a `held` artifact with a
facilitator `release`, and per-entry `flagEntry` tags. The engine still names no structure:
`packages/engine/test/agnostic.test.ts` is unchanged and green.

## Consequences

- The UX contrast with Miro/Excalidraw is the product's point: the board is the structure,
  not a container for it. Progressive disclosure keeps a participant on the current step's
  interaction only.
- "Structures are data" (principle 6) holds: surfaces are declarations plus optional view
  components; the engine never learns structure-specific rendering. The Phase 3
  fifth-structure fixture and the engine-agnostic guard remain the proof.
- The schema grows declarative primitives (declared surfaces, Chatterfall, intra-group
  roles, template placement, axis positions, per-entry status, self-selected grouping) —
  each unlocks many structures at once; the catalog's gap analysis is the order.
- Every surface must work at the companion width (~360–420px, Phase 9); the narrow form is
  designed first.
- Canvas-family artifacts (Drawing Together, Social Network Webbing) are deferred to the
  post-v1 backlog until the cheaper primitives are proven.