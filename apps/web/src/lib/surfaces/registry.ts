/**
 * The surface component names this build can draw (Phase 7).
 *
 * The list is data, kept apart from the Svelte components so the dispatcher's coverage can be
 * unit-tested: a name the definition schema accepts but the app cannot draw would otherwise
 * fall back to the generic panels silently. `apps/web/test/surfaces.test.ts` compares this list
 * with the schema's own enum.
 */
export const SURFACE_COMPONENTS = [
  'merge-ladder',
  'chatterfall',
  'partner-card',
  'w3-ladder',
  'fifteen-card',
  'template-board',
  'axis-board',
  'network-map',
  'drawing-board',
  'spec-sieve',
  'reckoning-board',
  'troika-seats',
  'spotlight-stage',
  'station-map',
  'card-mill',
  // Drawn by the dispatcher; the schema accepts these names from ADR 0035.
  'chain-ladder',
  'placement-board',
  'topic-queue',
  'verdict-board',
  'statement-builder',
  'grid-board',
  'score-board',
  'side-boards',
  'bundle-board',
] as const;

/** A component name a definition may declare. */
export type SurfaceComponentName = (typeof SURFACE_COMPONENTS)[number];

/** True when this build ships a component for the name a step declares. */
export function isSurfaceComponent(name: string): name is SurfaceComponentName {
  return (SURFACE_COMPONENTS as readonly string[]).includes(name);
}
