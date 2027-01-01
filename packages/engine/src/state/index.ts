/**
 * Pure state: creating a session, applying one event, and taking/restoring snapshots.
 *
 * `applyEvent` is a total function of (state, event): it never reads a clock, never throws
 * for a well-formed event, and returns the next state. That is what makes event sourcing
 * honest here — the same events in the same order always give the same state, which
 * `test/engine.test.ts` proves by replaying a session onto a snapshot and comparing.
 *
 * A session walks its string: `sessionStarted` → steps of entry 0 → `summarized` (the screen
 * between two structures) → steps of entry 1 → … → a closing summary with `last: true`.
 * A single structure is a string of one entry, so there is one path, not two.
 */
import { BOARD_STEP_ID, type Event, type SessionState } from '../model.js';
import { cloneState } from './clone.js';
import { artifactReducers } from './artifacts.js';
import { flowReducers } from './flow.js';
import { membershipReducers } from './membership.js';
import type { Draft, EventReducers } from './shared.js';
import { turnReducers } from './turns.js';
export { BOARD_STEP_ID };

const EVENT_REDUCERS: EventReducers = {
  ...membershipReducers,
  ...artifactReducers,
  ...flowReducers,
  ...turnReducers,
};

/** Apply one event at host time `at`; returns the new state (the input is not mutated). */
export function applyEvent(state: SessionState, event: Event, at: number): SessionState {
  const next: Draft = cloneState(state);
  next.updatedAt = at;
  const reduce = EVENT_REDUCERS[event.type] as (next: Draft, event: Event, at: number) => void;
  reduce(next, event, at);
  return next;
}

export { cloneState } from './clone.js';
export {
  createSession,
  emptyString,
  plannedStringOf,
  seatsOf,
  closedSeatsOf,
  helpersOf,
  recordedHelpersOf,
  helperPartsOf,
  boardNotesOf,
  groupOf,
  memberOf,
  gateEligible,
  isGuestMember,
  isReachableMember,
  releasedAt,
  lobbyEntryOf,
} from './session.js';
export { unique } from './shared.js';
export { redactEventForAgent, redactForAgent } from './redact.js';
