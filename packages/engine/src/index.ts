/**
 * `@libcon/engine` — isomorphic flow engine: structure interpreter, session state machine,
 * grouping, timers. Pure and deterministic; clock and RNG are injected.
 *
 * Phase 0 placeholder. Phase 2 adds the interpreter, command validation, event sourcing
 * and snapshots.
 */

/** Minimal clock injection so the engine never reads ambient time. */
export interface Clock {
  now(): number;
}

/** Placeholder status reported by the engine package skeleton. */
export const ENGINE_STATUS = 'skeleton' as const;
