import type { Clock } from '@libcon/engine';

/** A clock reads milliseconds since the epoch; it is injected so previews can stand still. */
export type { Clock };

/** The live room's clock: the browser's own time, read on demand. */
export function systemClock(): Clock {
  return { now: () => Date.now() };
}
