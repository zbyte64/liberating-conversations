/**
 * Reconnect with exponential backoff and jitter.
 *
 * Sequence: `base` × 2^attempt, capped at `max`, multiplied by a random factor in
 * [1 − jitter, 1 + jitter] so a room full of peers does not stampede the relay at once.
 * Reset after a connection that stayed up for `resetAfter`.
 */
export interface BackoffOptions {
  readonly baseMs?: number;
  readonly maxMs?: number;
  readonly jitter?: number;
  readonly resetAfterMs?: number;
  readonly random?: () => number;
}

/** The relay reconnect schedule: 200 ms doubling to 4 s, ±25% jitter, reset after 10 s stable. */
export const DEFAULT_BACKOFF = { baseMs: 200, maxMs: 4_000, jitter: 0.25, resetAfterMs: 10_000 };

export class Backoff {
  readonly #baseMs: number;
  readonly #maxMs: number;
  readonly #jitter: number;
  readonly #resetAfterMs: number;
  readonly #random: () => number;
  #attempt = 0;
  #lastAttemptAt: number | null = null;

  constructor(options: BackoffOptions = {}) {
    this.#baseMs = options.baseMs ?? 250;
    this.#maxMs = options.maxMs ?? 8_000;
    this.#jitter = options.jitter ?? 0.2;
    this.#random = options.random ?? Math.random;
    this.#resetAfterMs = options.resetAfterMs ?? 10_000;
  }

  get attempt(): number {
    return this.#attempt;
  }

  /** Delay before the next attempt, and advance the counter. */
  next(now = Date.now()): number {
    const exponent = Math.min(this.#attempt, 16);
    const raw = Math.min(this.#maxMs, this.#baseMs * 2 ** exponent);
    const factor = 1 - this.#jitter + this.#random() * this.#jitter * 2;
    this.#attempt += 1;
    this.#lastAttemptAt = now;
    return Math.max(0, Math.round(raw * factor));
  }

  /** A connection that lasted `now − lastAttemptAt` ≥ resetAfter resets the counter. */
  resetIfStable(now = Date.now()): void {
    if (this.#lastAttemptAt !== null && now - this.#lastAttemptAt >= this.#resetAfterMs) {
      this.reset();
    }
  }

  reset(): void {
    this.#attempt = 0;
    this.#lastAttemptAt = null;
  }
}

/** Sleep helper that resolves early on abort. */
export function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new Error('aborted'));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new Error('aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
