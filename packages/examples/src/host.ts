/**
 * The engine host an example runs on: the runner builds one from scratch for a structure, and
 * the design review gallery builds one from a captured frame's state. Both use the same
 * generous throttle — an example is driven by a script and a reviewer, not one person clicking.
 */
import { SessionHost, type Clock, type RateLimit, type SessionState } from '@libcon/engine';

/** Commands one peer may send while an example runs: scripts and reviewers click rapidly. */
const EXAMPLE_RATE_LIMIT: RateLimit = { burst: 100_000, perSecond: 100_000 };

/** Options for an example's engine host. */
export interface ExampleHostOptions {
  readonly sessionId: string;
  readonly stateHost: string;
  /** The room owner's peer id, when different from the state host. */
  readonly roomHost?: string;
  /** The host's clock. */
  readonly clock: Clock;
  /** Override the example throttle (defaults to the example rate limit). */
  readonly rateLimit?: RateLimit;
  /** Adopt an existing state into the host (a captured frame). */
  readonly state?: SessionState;
}

/** Create a fresh engine host for an example run or a captured frame. */
export function hostForExample(options: ExampleHostOptions): SessionHost {
  const host = new SessionHost({
    sessionId: options.sessionId,
    stateHost: options.stateHost,
    ...(options.roomHost !== undefined ? { roomHost: options.roomHost } : {}),
    clock: options.clock,
    rateLimit: options.rateLimit ?? EXAMPLE_RATE_LIMIT,
  });
  if (options.state !== undefined) host.adopt(options.state);
  return host;
}
