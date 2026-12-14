import { describe, expect, it } from 'vitest';
import fc from 'fast-check';

import { routedTo, routeRound, routingOrder, type RoutedCard } from '../src/routing.js';

/** One card per author: the author's index names both the owner and the card. */
function crowdOf(size: number, salt: string): RoutedCard[] {
  return Array.from({ length: size }, (_, index) => ({
    noteId: `${salt}-card-${index}`,
    owner: `person-${index}`,
  }));
}

const crowd = fc.record({
  size: fc.integer({ min: 6, max: 30 }),
  salt: fc.string({ maxLength: 6 }),
});

describe('25/10 blind routing', () => {
  it('never hands a card to its author', () => {
    fc.assert(
      fc.property(crowd, ({ size, salt }) => {
        const order = routingOrder(crowdOf(size, salt));
        for (let round = 1; round <= 5; round += 1) {
          for (const card of order) {
            const routed = routedTo(order, round, card.owner);
            if (routed !== null) expect(routed.owner).not.toBe(card.owner);
          }
        }
      }),
    );
  });

  it('gives nobody the same card twice across rounds 1 to 5 once there are six cards', () => {
    fc.assert(
      fc.property(crowd, ({ size, salt }) => {
        const order = routingOrder(crowdOf(size, salt));
        for (const card of order) {
          const seen = new Set<string>();
          for (let round = 1; round <= 5; round += 1) {
            const routed = routedTo(order, round, card.owner);
            if (routed === null) continue;
            expect(seen.has(routed.noteId)).toBe(false);
            seen.add(routed.noteId);
          }
        }
      }),
    );
  });

  it('deals each card to exactly one rater per round', () => {
    fc.assert(
      fc.property(crowd, ({ size, salt }) => {
        const order = routingOrder(crowdOf(size, salt));
        for (let round = 1; round <= 5; round += 1) {
          const dealt = routeRound(order, round).map((rating) => rating.noteId);
          expect(new Set(dealt).size).toBe(dealt.length);
          expect(dealt.length).toBe(round % order.length === 0 ? 0 : order.length);
        }
      }),
    );
  });

  it('seats the cards the same way whatever order they arrive in', () => {
    fc.assert(
      fc.property(crowd, ({ size, salt }) => {
        const cards = crowdOf(size, salt);
        expect(routingOrder([...cards].reverse())).toEqual(routingOrder(cards));
      }),
    );
  });

  it('keeps one card per author, the first one they wrote', () => {
    const cards: RoutedCard[] = [
      { noteId: 'a-1', owner: 'ada' },
      { noteId: 'b-1', owner: 'ben' },
      { noteId: 'a-2', owner: 'ada' },
    ];
    expect(
      routingOrder(cards)
        .map((card) => card.noteId)
        .sort(),
    ).toEqual(['a-1', 'b-1']);
  });
});
