/**
 * A peer's replica of the session state, and snapshots (ROADMAP §3 "Peers apply events in
 * order. On a gap they request a snapshot").
 *
 * The replica is the receiving half of event sourcing: `apply` takes sequenced events from
 * the state host and applies each one in seq order. Three things can arrive:
 *
 * - the next number → apply it;
 * - a number already applied (a duplicate from the relay) → ignore it;
 * - a number past the next one (a gap: a reconnect, a dropped frame) → do not apply it, and
 *   ask for a snapshot. The snapshot carries a seq; the replica adopts it and then requires
 *   events after that seq.
 *
 * `snapshotOf`/`restore` are the two halves of that recovery and the exact property the
 * Phase 2 exit criteria ask for: a snapshot plus every event after it equals the live state.
 */
import { applyEvent, cloneState } from './state/index.js';
import type { SessionState, SequencedEvent } from './model.js';

/** What a replica did with an event. */
export type ApplyOutcome =
  | { readonly kind: 'applied'; readonly seq: number }
  | { readonly kind: 'duplicate'; readonly seq: number }
  | { readonly kind: 'gap'; readonly expected: number; readonly received: number };

/** A portable copy of the state at a seq, as the state host hands it to a lagging peer. */
export interface Snapshot {
  readonly seq: number;
  /** The host clock when the snapshot was taken, for the UI ("state as of …"). */
  readonly at: number;
  readonly state: SessionState;
}

/** Take a snapshot of `state` at `at`. The state is deep-copied, so later changes cannot leak in. */
export function snapshotOf(state: SessionState, at: number): Snapshot {
  return { seq: state.seq, at, state: cloneState(state) };
}

/** Restore a snapshot into a fresh replica; a copy, so the snapshot stays reusable. */
export function restore(snapshot: Snapshot): SessionState {
  return cloneState(snapshot.state);
}

/** One peer's copy of the session state. */
export class Replica {
  #state: SessionState;

  constructor(initial: SessionState) {
    this.#state = cloneState(initial);
  }

  get state(): SessionState {
    return this.#state;
  }

  /** The next seq this replica is waiting for. */
  get expected(): number {
    return this.#state.seq + 1;
  }

  /** Apply one broadcast event; see {@link ApplyOutcome}. */
  apply(sequenced: SequencedEvent): ApplyOutcome {
    if (sequenced.seq <= this.#state.seq) return { kind: 'duplicate', seq: sequenced.seq };
    if (sequenced.seq > this.#state.seq + 1) {
      return { kind: 'gap', expected: this.#state.seq + 1, received: sequenced.seq };
    }
    this.#state = { ...applyEvent(this.#state, sequenced.event, sequenced.at), seq: sequenced.seq };
    return { kind: 'applied', seq: sequenced.seq };
  }

  /**
   * Adopt a snapshot from the current state host.
   *
   * A snapshot at the replica's own seq is adopted rather than refused: after a migration the
   * promoted host's state can carry the same seq as a survivor's but differ, because the dead
   * host's last own command was broadcast to the room and never acknowledged by the deputy
   * (ADR 0026's own-command window). The current host's snapshot is the authoritative one, so
   * only a strictly older snapshot — a frame still in flight from an earlier moment — is
   * ignored.
   */
  adopt(snapshot: Snapshot): boolean {
    if (snapshot.seq < this.#state.seq) return false;
    this.#state = restore(snapshot);
    return true;
  }
}

/**
 * How a peer recovers from a gap: apply what arrives, and when a gap shows up, ask for a
 * snapshot. `requestSnapshot` is the caller's channel to the state host (in the room wiring
 * it is a message over the Phase 1 transport); the helper returns what to request, if
 * anything, so the caller owns the I/O.
 */
export function applyOrRequestSnapshot(
  replica: Replica,
  event: SequencedEvent,
): { readonly outcome: ApplyOutcome; readonly request: { readonly afterSeq: number } | null } {
  const outcome = replica.apply(event);
  if (outcome.kind === 'gap') {
    return { outcome, request: { afterSeq: replica.state.seq } };
  }
  return { outcome, request: null };
}

/**
 * Replay a list of events onto a starting state. Used by tests to prove that event sourcing
 * is complete: replaying the log onto the initial state gives the live state, and replaying
 * the events after a snapshot onto that snapshot gives it as well.
 */
export function replay(start: SessionState, events: readonly SequencedEvent[]): SessionState {
  let state = cloneState(start);
  for (const sequenced of events) {
    state = { ...applyEvent(state, sequenced.event, sequenced.at), seq: sequenced.seq };
  }
  return state;
}
