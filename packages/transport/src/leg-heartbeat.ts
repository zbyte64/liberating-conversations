import type { RelayLeg } from './envelope-box.js';

/**
 * Relay liveness, for the participant's leg and the hub's leg alike. An open leg that stops
 * answering gives no close event (a half-open path, or a socket the platform keeps in CLOSING),
 * so the leg asks for proof of life itself: a ping every interval, and the leg is given up on
 * when a ping has gone unanswered for the timeout. A dead leg is therefore found within
 * interval + timeout (18 s at most). Any inbound frame is proof of life, and the check compares
 * timestamps, so a timer that a background tab delays cannot raise a false alarm.
 */
export const HEARTBEAT_INTERVAL_MS = 10_000;
export const HEARTBEAT_TIMEOUT_MS = 8_000;

/** The keep-alive frame; the relay answers `pong` (`workers/signaling/src/protocol.ts`). */
const PING_FRAME = { type: 'ping' } as const;

/**
 * The heartbeat of one relay leg. The owner calls `start` once the leg's socket is open,
 * `received` for every inbound frame that is the leg's current one, and `stop` when the leg is
 * retired. `onSilent` fires once, after the heartbeat has stopped itself: the owner then tears
 * the leg down. A heartbeat is per leg; a new leg gets a new one.
 */
export class LegHeartbeat {
  readonly #leg: RelayLeg;
  readonly #now: () => number;
  readonly #onSilent: (reason: string) => void;
  #lastInboundAt = 0;
  #stopInterval: (() => void) | null = null;
  /** Clears the deadline of the ping in flight; null when none is armed. */
  #stopPong: (() => void) | null = null;

  constructor(leg: RelayLeg, now: () => number, onSilent: (reason: string) => void) {
    this.#leg = leg;
    this.#now = now;
    this.#onSilent = onSilent;
  }

  start(): void {
    this.#lastInboundAt = this.#now();
    const interval = setInterval(() => this.#probe(), HEARTBEAT_INTERVAL_MS);
    this.#stopInterval = () => clearInterval(interval);
  }

  received(): void {
    this.#lastInboundAt = this.#now();
  }

  stop(): void {
    this.#stopInterval?.();
    this.#stopPong?.();
    this.#stopInterval = null;
    this.#stopPong = null;
  }

  /** One tick: ping the leg and arm the deadline for its answer, if none is armed. */
  #probe(): void {
    if (!this.#leg.isOpen) {
      this.#silent('the relay socket closed without saying so');
      return;
    }
    const sentAt = this.#now();
    this.#leg.send(PING_FRAME);
    if (this.#stopPong !== null) return;
    const timer = setTimeout(() => this.#checkPong(sentAt), HEARTBEAT_TIMEOUT_MS);
    this.#stopPong = () => clearTimeout(timer);
  }

  /** The deadline of one ping: anything that arrived since it was sent is an answer. */
  #checkPong(sentAt: number): void {
    this.#stopPong = null;
    if (this.#lastInboundAt < sentAt) this.#silent('the relay stopped answering');
  }

  #silent(reason: string): void {
    this.stop();
    this.#onSilent(reason);
  }
}
