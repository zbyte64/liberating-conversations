/**
 * Shared state plumbing: the mutable draft the reducers work on, and the small generic helpers they share.
 */
import type { Event, SessionState } from '../model.js';

/** The mutable working shape the reducer fills in before freezing the result. */
export type Draft = {
  -readonly [Key in keyof SessionState]: SessionState[Key];
};

/** Unique values, in first-seen order. */
export function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

/** One reducer per event type: the state draft is mutated in place. */
export type EventReducers = {
  readonly [K in Event['type']]: (
    next: Draft,
    event: Extract<Event, { readonly type: K }>,
    at: number,
  ) => void;
};
