/**
 * Clock synchronisation (ROADMAP Phase 1: "Clock sync: ping-based offset estimate per
 * peer, used later for timers").
 *
 * NTP-style, over the encrypted control channel: a pinger sends `t0` (its clock), the
 * responder answers with its own time `t1` (and echoes `t0`); the pinger records `t3` when
 * the answer arrives. For sample *i*:
 *
 *   offset_i = ((t1 − t0) + (t1 − t3)) / 2   =  t1 − (t0 + t3) / 2
 *   rtt_i    = (t3 − t0)                     (the whole round trip; no echo time)
 *
 * `offset` is *responder clock − my clock*. The estimate is the **median** of the samples:
 * one delayed packet shifts every sample it touches, and the median ignores it. Samples
 * whose RTT is a wild outlier (the usual cause of a bad offset) are discarded first.
 */

/** One measurement. All times are milliseconds; offsets can be large (skewed clocks). */
export interface ClockSample {
  /** When the ping left the pingers. */
  readonly t0: number;
  /** When the responder answered (responder clock). */
  readonly t1: number;
  /** When the answer arrived at the pinger (pinger clock). */
  readonly t3: number;
}

/** Result of estimating the offset to one peer. */
export interface ClockEstimate {
  /** responder − local, in ms (median of the accepted samples). */
  readonly offset: number;
  /** Round-trip time of the accepted samples, median, in ms. */
  readonly rtt: number;
  /** Number of samples accepted (the rest were outliers). */
  readonly samples: number;
  /** Confidence 0…1: 1 means every sample was accepted. */
  readonly confidence: number;
}

/** Compute offset and RTT for one exchange. */
export function sampleFrom(t0: number, t1: number, t3: number): { offset: number; rtt: number } {
  const offset = (t1 - t0 + (t1 - t3)) / 2;
  const rtt = t3 - t0;
  return { offset, rtt };
}

/** Build a sample from a ping/pong pair. */
export function sampleOf(ping: {
  readonly t0: number;
  readonly t1: number;
  readonly t3: number;
}): ClockSample {
  return { t0: ping.t0, t1: ping.t1, t3: ping.t3 };
}

/** Median of a non-empty list (average of the middle pair for even counts). */
export function median(values: readonly number[]): number {
  if (values.length === 0) throw new Error('median of no values');
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] as number;
  return ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

/** Default estimator: median offset and RTT, dropping RTT outliers beyond `outlierFactor`. */
export function estimateOffset(
  samples: readonly ClockSample[],
  outlierFactor = 4,
): ClockEstimate | null {
  if (samples.length === 0) return null;
  const measured = samples.map((sample) => sampleFrom(sample.t0, sample.t1, sample.t3));
  const medianRtt = median(measured.map((entry) => entry.rtt));
  const cutoff = Math.max(50, medianRtt * outlierFactor);
  const accepted = measured.filter((entry) => entry.rtt <= cutoff && entry.rtt >= 0);
  const usable = accepted.length > 0 ? accepted : measured;
  return {
    offset: Math.round(median(usable.map((entry) => entry.offset))),
    rtt: Math.round(median(usable.map((entry) => entry.rtt))),
    samples: usable.length,
    confidence: usable.length / measured.length,
  };
}

/**
 * Collects samples for one remote peer. Bounded: keeps the most recent `capacity`
 * samples so a long session does not drift with stale network conditions.
 */
export class ClockSync {
  readonly #capacity: number;
  readonly #samples: ClockSample[] = [];

  constructor(capacity = 15) {
    this.#capacity = Math.max(3, capacity);
  }

  add(sample: ClockSample): void {
    this.#samples.push(sample);
    if (this.#samples.length > this.#capacity) this.#samples.shift();
  }

  get size(): number {
    return this.#samples.length;
  }

  /** Current estimate (median offset), or null before the first sample. */
  estimate(): ClockEstimate | null {
    return estimateOffset(this.#samples);
  }
}
