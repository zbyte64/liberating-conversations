/**
 * Chronological ordering and de-duplication on the receiving side.
 *
 * Frames carry a per-sender sequence number (assigned by the sender, opaque to the relay)
 * and a normalised sender clock: `sentAt - clock.offset + clock.age` is comparable across
 * peers even when their wall clocks disagree. The hub orders by that key and falls back to
 * arrival time; the receiver drops duplicates by (sender, seq), which is what makes a
 * reconnect and a path switch safe.
 */

/** A frame ready for the hub's ordered queue. */
export interface SequencedFrame<T> {
  readonly from: string;
  readonly seq: number;
  /** Sender-clock-normalised timestamp (ms). */
  readonly at: number;
  /** Local arrival time (ms), used to break ties. */
  readonly receivedAt: number;
  readonly body: T;
}

/** Receiver-side de-duplication: keeps the highest seq seen per sender. */
export class DeDuplicator {
  readonly #highest = new Map<string, number>();

  /** True when the frame is new (and records it). */
  accept(from: string, seq: number): boolean {
    const highest = this.#highest.get(from);
    if (highest !== undefined && seq <= highest) return false;
    this.#highest.set(from, seq);
    return true;
  }

  /** Highest seq delivered for a sender (−1 before the first frame). */
  highest(from: string): number {
    return this.#highest.get(from) ?? -1;
  }

  /** After a resync, replay everything after `since`. */
  rewindTo(from: string, since: number): void {
    this.#highest.set(from, Math.min(this.#highest.get(from) ?? -1, since));
  }
}

/** Ordered delivery: stable by (sender clock, arrival, seq). */
export class OrderingBuffer<T> {
  readonly #pending: Array<SequencedFrame<T>> = [];
  readonly #capacity: number;

  constructor(capacity = 512) {
    this.#capacity = capacity;
  }

  push(frame: SequencedFrame<T>): void {
    this.#pending.push(frame);
    if (this.#pending.length > this.#capacity) this.#pending.shift();
  }

  get size(): number {
    return this.#pending.length;
  }

  /** Frames ordered by sender clock, arrival time, then sender and sequence. */
  drain(): Array<SequencedFrame<T>> {
    const sorted = [...this.#pending].sort(
      (a, b) =>
        a.at - b.at || a.receivedAt - b.receivedAt || a.from.localeCompare(b.from) || a.seq - b.seq,
    );
    this.#pending.length = 0;
    return sorted;
  }
}

/** Normalised sender timestamp for a body carrying the protocol `clock` stamp. */
export function normalisedAt(
  clock: { readonly offset: number; readonly age: number },
  sentAt: number,
): number {
  return sentAt - clock.offset + clock.age;
}
