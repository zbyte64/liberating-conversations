import { describe, expect, it } from 'vitest';
import { phaseOf, roundOf, seatsOf } from '#lib/surfaces/troika';

describe('the Troika seat map helpers', () => {
  it('reads the phase from a round step id, and gives none to reflect or plenary', () => {
    expect(phaseOf('r1-present')).toBe('present');
    expect(phaseOf('r2-questions')).toBe('questions');
    expect(phaseOf('r3-consult')).toBe('consult');
    expect(phaseOf('r4-takeaways')).toBe('takeaways');
    expect(phaseOf('reflect')).toBeNull();
    expect(phaseOf('plenary')).toBeNull();
  });

  it('reads the round a pad belongs to', () => {
    expect(roundOf('r1-present')).toBe(1);
    expect(roundOf('r3-takeaways')).toBe(3);
    expect(roundOf('reflect')).toBeNull();
  });

  it('seats a trio round the table in group order, the client marked, first names on the chairs', () => {
    const seats = seatsOf(
      [
        { peer: 'a', name: 'Ada Lovelace' },
        { peer: 'b', name: 'Grace Hopper' },
        { peer: 'c', name: 'Alan' },
      ],
      'b',
    );
    expect(seats.map((seat) => seat.label)).toEqual(['Ada', 'Grace', 'Alan']);
    expect(seats.filter((seat) => seat.isClient).map((seat) => seat.peer)).toEqual(['b']);
    const [first, second, third] = seats;
    // The first chair is at the top, the second on the right, the third on the left.
    expect(first?.x).toBeCloseTo(0.5);
    expect(first?.y).toBeLessThan(0.5);
    expect(second?.x).toBeGreaterThan(0.5);
    expect(third?.x).toBeLessThan(0.5);
  });

  it('gives no chair the client mark when the group has no client, and keeps chairs apart', () => {
    const seats = seatsOf(
      [
        { peer: 'a', name: 'Ada' },
        { peer: 'b', name: 'Grace' },
        { peer: 'c', name: 'Alan' },
        { peer: 'd', name: 'Edsger' },
      ],
      undefined,
    );
    expect(seats.some((seat) => seat.isClient)).toBe(false);
    const spots = seats.map((seat) => `${seat.x.toFixed(3)},${seat.y.toFixed(3)}`);
    expect(new Set(spots).size).toBe(4);
  });
});
