/**
 * The state host's view of a session: receive a command, validate it, number the events and
 * keep the authoritative state (ROADMAP §3 "Commands → events").
 *
 * Deliberately small and pure: it owns a state, a clock (injected) and the structure lookup.
 * It never talks to a transport; the caller decides how `SequencedEvent`s travel. That makes
 * the host testable one command at a time, which is how `test/commands.test.ts` drives it.
 *
 * The seq is monotonic across the whole session: every event that a command produces takes
 * the next number, and the composed snapshot carries the last number. A peer that receives a
 * number it did not expect knows it missed something and asks for a snapshot.
 */
import { validateCommand, type StructureLookup } from './commands.js';
import { applyEvent, createSession } from './state.js';
import type {
  Command,
  Event,
  RejectionReason,
  SequencedEvent,
  SessionMember,
  SessionState,
} from './model.js';

/** The injected clock. The engine never reads ambient time. */
export interface Clock {
  /** Milliseconds since the epoch, on the host's clock. */
  now(): number;
}

/** A clock a test can move forward without sleeping. */
export interface ManualClock extends Clock {
  advance(ms: number): number;
}

/** A clock fixed at `at`, advanced only by the test. */
export function fixedClock(at = 0): ManualClock {
  let current = at;
  return {
    now: () => current,
    advance(ms: number): number {
      current += ms;
      return current;
    },
  };
}

/** The result of one host step: the sequenced events and whether the command was refused. */
export type HostResult =
  | {
      readonly accepted: true;
      readonly events: readonly SequencedEvent[];
      readonly state: SessionState;
    }
  | {
      readonly accepted: false;
      readonly reason: RejectionReason;
      readonly detail: string;
      readonly state: SessionState;
    };

export class SessionHost {
  #state: SessionState;
  readonly #clock: Clock;
  readonly #lookup: StructureLookup;

  constructor(options: {
    readonly sessionId: string;
    readonly structure: string;
    readonly stateHost: string;
    readonly clock: Clock;
    readonly lookup: StructureLookup;
  }) {
    this.#state = createSession(options);
    this.#clock = options.clock;
    this.#lookup = options.lookup;
  }

  get state(): SessionState {
    return this.#state;
  }

  /**
   * Run one command from `from` at the host's current time.
   *
   * On success the produced events are numbered after the current seq, applied in order, and
   * returned for broadcast. On refusal nothing changes and the reason travels back to the
   * sender only: a refusal is not an event, it is nobody else's business.
   */
  run(from: string, command: Command): HostResult {
    const now = this.#clock.now();
    const result = validateCommand(this.#state, from, command, { now, lookup: this.#lookup });
    if (!result.ok) {
      return { accepted: false, reason: result.reason, detail: result.detail, state: this.#state };
    }
    const events: SequencedEvent[] = [];
    let state = this.#state;
    for (const event of result.events) {
      const seq = state.seq + 1;
      state = { ...applyEvent(state, event, now), seq };
      events.push({ seq, at: now, by: from, event });
    }
    this.#state = state;
    return { accepted: true, events, state };
  }

  /**
   * Admit a member without a command. Only the transport-level admission (who owns the room)
   * bypasses commands, and it is the one place the state host acts on its own behalf.
   */
  addMember(member: SessionMember): SequencedEvent {
    return this.#append({ type: 'memberJoined', member }, 'host');
  }

  /**
   * Record a knock in the lobby. A knock is not a command: it is the transport telling the
   * state host that somebody with the room key is waiting, so it carries no capability.
   * A banned peer's knock is ignored by the reducer.
   */
  knock(knock: {
    readonly peer: string;
    readonly name: string;
    readonly agent?: boolean;
    readonly requested?: readonly string[];
  }): SequencedEvent {
    return this.#append(
      {
        type: 'lobbyJoined',
        knock: {
          peer: knock.peer,
          name: knock.name,
          agent: knock.agent ?? false,
          requested: [...(knock.requested ?? [])],
          at: this.#clock.now(),
        },
      },
      knock.peer,
    );
  }

  /** Number, apply and record one event produced outside the command path. */
  #append(event: Event, by: string): SequencedEvent {
    const now = this.#clock.now();
    const seq = this.#state.seq + 1;
    const sequenced: SequencedEvent = { seq, at: now, by, event };
    this.#state = { ...applyEvent(this.#state, event, now), seq };
    return sequenced;
  }
}
