import { describe, expect, it } from 'vitest';

import { arcSeats, clientQueue, roundCount, stageOf } from '#lib/surfaces/spotlight';

describe('the Wise Crowds stage helpers', () => {
  it('reads the part of the structure a step is from its id', () => {
    expect(stageOf('reflect')).toEqual({ kind: 'reflect', round: 0 });
    expect(stageOf('select')).toEqual({ kind: 'select', round: 0 });
    expect(stageOf('r2-consult')).toEqual({ kind: 'consult', round: 2 });
    expect(stageOf('r3-satellites')).toEqual({ kind: 'satellites', round: 3 });
    expect(stageOf('r1-insights')).toEqual({ kind: 'other', round: 0 });
    expect(stageOf('closing')).toEqual({ kind: 'other', round: 0 });
  });

  it('counts the rounds by their pick steps', () => {
    expect(roundCount(['reflect', 'select', 'r1-pick', 'r1-share', 'r2-pick', 'r2-share'])).toBe(2);
    expect(roundCount(['reflect', 'select', 'closing'])).toBe(0);
  });

  it('marks the client queue done, current and next against the step round', () => {
    const names: Record<string, string> = { ada: 'Ada', ben: 'Ben' };
    const queue = clientQueue(
      3,
      [
        { round: 1, client: 'ada' },
        { round: 2, client: 'ben' },
      ],
      2,
      (peer) => names[peer] ?? peer,
    );
    expect(queue).toEqual([
      { round: 1, name: 'Ada', state: 'done' },
      { round: 2, name: 'Ben', state: 'current' },
      { round: 3, name: null, state: 'next' },
    ]);
  });

  it('seats consultants on a symmetric, distinct arc inside the stage', () => {
    for (const count of [1, 2, 3]) {
      const seats = arcSeats(count);
      expect(seats).toHaveLength(count);
      for (const seat of seats) {
        expect(seat.x).toBeGreaterThanOrEqual(0);
        expect(seat.x).toBeLessThanOrEqual(1);
        expect(seat.y).toBeGreaterThanOrEqual(0);
        expect(seat.y).toBeLessThanOrEqual(1);
      }
    }
    const three = arcSeats(3);
    expect(three[0]?.x).toBeCloseTo(1 - (three[2]?.x ?? 0));
    expect(three[0]?.y).toBeCloseTo(three[2]?.y ?? 0);
    expect(new Set(three.map((seat) => `${seat.x}:${seat.y}`)).size).toBe(3);
  });
});
