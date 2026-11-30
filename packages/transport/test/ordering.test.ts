import { describe, expect, it } from 'vitest';

import { DeDuplicator } from '../src/ordering.js';

/**
 * The rule the fan-out depends on: **the receiver keeps the highest `seq` seen per sender,
 * and drops anything not greater** (ROADMAP §3 "Commands → events": a receiver that sees a
 * lower number knows a frame was lost, not that it should reorder).
 *
 * The consequence, which is easy to get wrong in the middle of the room: a sender that puts
 * *itself* on the same number series as the hub numbers the hub's bodies with must not
 * overtake the hub. The participant used one counter for both directions, so after a peer
 * said a single line every later hub body (admit, roster, chat, pong) carried a lower number
 * and was dropped as stale: the peer went silent for the rest of the session, and the only
 * symptom was a message that never arrived.
 */
describe('receiver ordering (and the one number series a peer may use)', () => {
  it('accepts an increasing series and drops repeats and older frames', () => {
    const dedupe = new DeDuplicator();
    expect(dedupe.accept('p1', 0)).toBe(true);
    expect(dedupe.accept('p1', 1)).toBe(true);
    expect(dedupe.accept('p1', 1)).toBe(false);
    expect(dedupe.accept('p1', 0)).toBe(false);
    expect(dedupe.highest('p1')).toBe(1);
  });

  it('tracks senders separately', () => {
    const dedupe = new DeDuplicator();
    expect(dedupe.accept('p1', 5)).toBe(true);
    expect(dedupe.accept('p2', 0)).toBe(true);
    expect(dedupe.highest('p2')).toBe(0);
  });

  it('shows why one shared counter breaks a peer: its own line overtakes the hub', () => {
    // What the participant did before the fix: one counter for outbound *and* inbound
    // bodies. The peer says one line (0), then bumps the counter again while fanning the
    // hub's next body out, so the hub's own bodies are numbered 1, 2, 3, …
    const receiver = new DeDuplicator();
    receiver.accept('p7', 0); // the peer's first outbound body
    const hubBodies = [0, 0, 0, 0, 0]; // admit, roster, chat, pong: all numbered from 0
    receiver.accept('p7', 200); // the peer's second outbound body
    const delivered = hubBodies.filter((_, index) => receiver.accept('p7', index));
    expect(delivered).toEqual([]); // every hub body after that is dropped as stale
  });
});
