// The arrow-key move for a chip on the network map. It reaches the chip through context, not the
// node's data: Svelte Flow expects node data it can clone, and a function cannot be cloned.

import { getContext, setContext } from 'svelte';

/** Moves a person's chip by a fraction of the square, as a drag would. */
export type Nudge = (id: string, dx: number, dy: number) => void;

const KEY = Symbol('libcon.network-nudge');

export function setNudgeContext(nudge: Nudge): Nudge {
  return setContext(KEY, nudge);
}

/** The map's nudge, or undefined for a chip drawn outside a network map. */
export function getNudgeContext(): Nudge | undefined {
  return getContext<Nudge | undefined>(KEY);
}
