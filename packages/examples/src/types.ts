/**
 * The shape of a structure example: a small, realistic session run through the engine so the
 * real room screen can be rendered without a transport, and so the engine's behaviour stays
 * exercised for every structure we ship.
 *
 * A `StructureExample` is plain data except for two kind of references inside its commands:
 *
 * - **card references** — a note card's id is minted from the host's seq, so it cannot be
 *   written down in advance. Commands name a card with a short token instead (`@own:notes`,
 *   `@card:proposals:priya`, `@slot:pieces:who`, `@routed:ideas`, `@station:stations` …);
 *   the runner resolves the token against the live state before the command is sent.
 * - **conditions** — a command that only applies to a role holder, a non-client or the next
 *   free seat is skipped cleanly by the runner instead of being refused by the engine.
 */
import type { Command, SessionState } from '@libcon/engine';

/** The two parts a persona plays in an example. */
export type ExamplePersonaRole = 'facilitator' | 'participant';

/** One person in an example session. */
export interface ExamplePersona {
  readonly id: string;
  readonly name: string;
  readonly role: ExamplePersonaRole;
}

/**
 * When a command applies:
 *
 * - `role` — the sender holds the running step's role (its client, seat or derived holder);
 * - `not-role` — the sender does not hold that role (a consultant, a non-client, an observer);
 * - `seat-available` — the running step has an open seat the sender may take.
 */
export type ExampleCondition = 'role' | 'not-role' | 'seat-available';

/** One persona's command in one step or round. */
export interface ExampleCommand {
  /** The persona id (`ExamplePersona.id`) the command is sent as. */
  readonly by: string;
  readonly command: Command;
  readonly when?: ExampleCondition;
}

/** The commands a room runs in one step and round, before its screen is captured. */
export interface ExampleStep {
  readonly stepIndex: number;
  readonly round: number;
  readonly commands: readonly ExampleCommand[];
}

/**
 * A realistic run of one shipped structure.
 *
 * `steps` has one entry per step and round the structure runs, in order. Every entry after
 * the first starts with the facilitator's `advanceStep` command, so the example carries its
 * own transitions; the runner only applies what it is given.
 */
export interface StructureExample {
  readonly structureId: string;
  readonly personas: readonly ExamplePersona[];
  readonly steps: readonly ExampleStep[];
}

/** One captured screen: the state after a step and round's commands have run. */
export interface Frame {
  /** `${structureId}/${stepIndex}.${round}` */
  readonly id: string;
  readonly stepIndex: number;
  readonly round: number;
  readonly state: SessionState;
}

/** Which form of an example to run. */
export type ExampleVariant = 'base' | 'stress' | 'full';

/** Every variant, in the order the gallery offers them. */
export const EXAMPLE_VARIANTS: readonly ExampleVariant[] = ['base', 'stress', 'full'];

/** The variant a URL parameter names; anything else is `base`. */
export function parseExampleVariant(value: string | null): ExampleVariant {
  return EXAMPLE_VARIANTS.find((variant) => variant === value) ?? 'base';
}

export interface RunExampleOptions {
  /**
   * `base` runs the authored example; `stress` adds people (to twelve) and long text; `full`
   * fills the room (`ROOM_CAPACITY`) with the authored text. Default `base`.
   */
  readonly variant?: ExampleVariant;
}
