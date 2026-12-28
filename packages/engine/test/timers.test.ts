/**
 * Timers under skewed clocks (Phase 2 exit criterion 2.2): "timers agree across peers to
 * within 1 second".
 *
 * The state host broadcasts end timestamps on its own clock. Each peer renders with its own
 * clock and its own estimate of the host's offset, which Phase 1's clock sync produces from
 * ping/pong samples. This test builds a real skew (each peer's wall clock is minutes off),
 * measures the offset the way `packages/transport/src/clock.ts` does, and asserts that the
 * remaining time every peer renders agrees within 1 s of the host's, and with each other.
 */
import { describe, expect, it } from 'vitest';

import {
  fixedClock,
  formatRemaining,
  remainingForClient,
  remainingOnHostClock,
  runningRound,
  SessionHost,
  type TimerState,
} from '../src/index.js';
import { agreeFrame, ONE_TWO_FOUR_ALL, oneStep, startOf } from './fixtures.js';

/** One simulated peer: a wall clock that is `skewMs` off the host's, and a network delay. */
interface Peer {
  readonly name: string;
  readonly localNow: () => number;
  readonly offset: number;
}

/**
 * Estimate a peer's offset to the host the way Phase 1's clock sync does: it pings, the host
 * answers `t1` on its clock, the peer records `t3` on its own, and the median of the samples
 * is the estimate. Each exchange has a latency `delay`.
 *
 * This re-implements `estimateOffset` from `packages/transport/src/clock.ts` rather than
 * importing it: the engine is a dependency of the transport, so importing the transport here
 * would make the package graph cyclic (and `pnpm build` refuses cycles). The arithmetic is
 * the same — median of `(t1 − t0 + t1 − t3) / 2` — and `timers.test.ts` also asserts the
 * invariant that matters (agreement within 1 s), so a drift between the two would still be
 * caught over the real transport by `packages/transport/test/flow-over-transport.test.ts`.
 */
function estimatePeerOffset(
  hostNow: () => number,
  localNow: () => number,
  delay: number,
  samples = 5,
): number {
  const offsets: number[] = [];
  for (let index = 0; index < samples; index += 1) {
    const t0 = localNow();
    // The ping arrives `delay` later; the host answers with its own time.
    const t1 = hostNow() + delay;
    const t3 = t0 + delay * 2;
    offsets.push((t1 - t0 + (t1 - t3)) / 2);
  }
  const sorted = [...offsets].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? (sorted[middle] as number)
      : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
  return Math.round(median);
}

function peersAround(hostNow: () => number, skews: readonly number[]): Peer[] {
  return skews.map((skew, index) => {
    const localNow = (): number => hostNow() + skew;
    return {
      name: `peer-${index}`,
      localNow,
      offset: estimatePeerOffset(hostNow, localNow, 10 + index),
    };
  });
}

describe('timers agree across peers to within one second', () => {
  it('every peer renders the same remaining time as the host, with clocks minutes apart', () => {
    const clock = fixedClock(1_700_000_000_000);
    const host = new SessionHost({
      sessionId: 'timers',
      stateHost: 'host',
      clock,
    });
    host.addMember({
      peer: 'host',
      name: 'Host',
      capabilities: [
        'host:admit',
        'host:grant',
        'host:kick',
        'host:settings',
        'facilitate',
        'contribute',
      ],
      agent: false,
      joinedAt: 0,
    });
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.run('host', { type: 'startTimer' });

    // Clocks off by ±minute-scale amounts, and one peer a full 12 hours behind.
    const peers = peersAround(() => clock.now(), [0, 3_700, -8_200, 42_000, -43_200_000]);
    for (const peer of peers) {
      const rendered = remainingForClient(host.state.timer, peer.offset, peer.localNow());
      const expected = remainingOnHostClock(host.state.timer, clock.now());
      // The offset estimate is within a millisecond of the true skew with symmetric delays,
      // so the rendered time must be too.
      expect(
        Math.abs(rendered - expected),
        `${peer.name} offset ${peer.offset}`,
      ).toBeLessThanOrEqual(1_000);
    }

    // Run the timer forward and check again part-way, at the pause, and after a resume.
    clock.advance(90_000);
    for (const peer of peers) {
      const rendered = remainingForClient(host.state.timer, peer.offset, peer.localNow());
      expect(Math.abs(rendered - 150_000), `${peer.name} at 90 s`).toBeLessThanOrEqual(1_000);
    }
    host.run('host', { type: 'pauseTimer' });
    clock.advance(30_000);
    for (const peer of peers) {
      // A paused timer is a fixed number: every peer shows exactly the same value.
      expect(remainingForClient(host.state.timer, peer.offset, peer.localNow())).toBe(150_000);
    }
    host.run('host', { type: 'resumeTimer' });
    clock.advance(30_000);
    for (const peer of peers) {
      const rendered = remainingForClient(host.state.timer, peer.offset, peer.localNow());
      expect(Math.abs(rendered - 120_000), `${peer.name} after resume`).toBeLessThanOrEqual(1_000);
    }
  });

  it('two peers with different skews agree with each other', () => {
    const clock = fixedClock(500_000);
    const timer: TimerState = {
      round: 1,
      rounds: 1,
      durationMs: 300_000,
      endsAt: clock.now() + 120_000,
    };
    const fast = peersAround(() => clock.now(), [125_000])[0] as Peer;
    const slow = peersAround(() => clock.now(), [-240_000])[0] as Peer;
    const a = remainingForClient(timer, fast.offset, fast.localNow());
    const b = remainingForClient(timer, slow.offset, slow.localNow());
    expect(Math.abs(a - b)).toBeLessThanOrEqual(1_000);
    expect(formatRemaining(a)).toBe('2:00');
    expect(formatRemaining(b)).toBe('2:00');
  });

  it('an unskewed peer at the moment of expiry renders zero, never a negative time', () => {
    const timer: TimerState = { round: 1, rounds: 1, durationMs: 60_000, endsAt: 1_000 };
    expect(remainingForClient(timer, 0, 1_000)).toBe(0);
    expect(remainingForClient(timer, 0, 5_000)).toBe(0);
    expect(formatRemaining(0)).toBe('0:00');
  });

  it('extend and skip reach every peer as one new end timestamp', () => {
    const clock = fixedClock(2_000_000);
    const host = new SessionHost({
      sessionId: 'timers-2',
      stateHost: 'host',
      clock,
    });
    host.addMember({
      peer: 'host',
      name: 'Host',
      capabilities: ['facilitate', 'host:settings', 'contribute'],
      agent: false,
      joinedAt: 0,
    });
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.run('host', { type: 'startTimer' });
    const peer = peersAround(() => clock.now(), [9_000])[0] as Peer;
    const before = remainingForClient(host.state.timer, peer.offset, peer.localNow());
    host.run('host', { type: 'extendTimer', byMs: 60_000 });
    const after = remainingForClient(host.state.timer, peer.offset, peer.localNow());
    expect(after - before).toBe(60_000);
    host.run('host', { type: 'skipTimer' });
    expect(remainingForClient(host.state.timer, peer.offset, peer.localNow())).toBe(0);
  });

  it('skipping a round timer keeps the round: the next advance is round 2, not round 1 again', () => {
    const plan = oneStep({
      id: 'rounds-fixture',
      steps: [
        {
          id: 'why',
          title: 'Ask why',
          prompt: 'Ask why again.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          rounds: 3,
          artifacts: [
            {
              id: 'notes',
              kind: { kind: 'notes' },
              label: 'Notes',
              scope: 'participant',
              carry: 'none',
            },
          ],
          visibility: 'all',
        },
      ],
    });
    const host = new SessionHost({
      sessionId: 'rounds',
      stateHost: 'host',
      clock: fixedClock(0),
    });
    host.addMember({
      peer: 'host',
      name: 'Host',
      capabilities: ['facilitate', 'host:settings', 'contribute'],
      agent: false,
      joinedAt: 0,
    });
    host.run('host', {
      type: 'start',
      structureId: plan.id,
      string: {
        id: 'rounds',
        title: plan.title,
        summary: plan.summary,
        invitation: plan.invitation,
        steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
        structures: [plan],
      },
    });
    agreeFrame(host);
    expect(runningRound(host.state)).toBe(1);
    expect(host.run('host', { type: 'skipTimer' }).accepted).toBe(true);
    expect(host.state.timer).toBeNull();
    expect(host.state.stepRound).toBe(1);
    expect(host.run('host', { type: 'advanceStep' }).accepted).toBe(true);
    expect(runningRound(host.state)).toBe(2);
    expect(host.state.timer?.round).toBe(2);
  });
});
