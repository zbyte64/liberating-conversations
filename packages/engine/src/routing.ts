import type { Artifact } from './model.js';

/**
 * Blind routing for the card mill (the published method's milling, made digital). Each
 * author's card is dealt to the other authors so that nobody rates their own card and, across
 * rounds 1 to 5, nobody rates the same card twice (when there are six or more authors). Every
 * replica computes the same deal from the same cards, so no server state is needed.
 */

/** A card the routing deals out: its id and the person who wrote it. */
export interface RoutedCard {
  readonly noteId: string;
  readonly owner: string;
}

/** One score: the card it rates and the score, 1 to 5. */
export interface Rating {
  readonly noteId: string;
  readonly score: number;
}

/** 32-bit FNV-1a of a card id: the seed that orders the cards the same way on every replica. */
function seedOf(noteId: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < noteId.length; index += 1) {
    hash = Math.imul(hash ^ noteId.charCodeAt(index), 0x01000193) >>> 0;
  }
  return hash;
}

/**
 * The seated order: one card per author (the author's first card in `cards`), ordered by the
 * seed of each card's id, ties broken by id.
 */
export function routingOrder(cards: readonly RoutedCard[]): RoutedCard[] {
  const firsts = new Map<string, RoutedCard>();
  for (const card of cards) {
    if (!firsts.has(card.owner)) firsts.set(card.owner, card);
  }
  return [...firsts.values()].sort(
    (a, b) =>
      seedOf(a.noteId) - seedOf(b.noteId) ||
      (a.noteId < b.noteId ? -1 : a.noteId > b.noteId ? 1 : 0),
  );
}

/**
 * The card `rater` is handed in `round` of `order`, or `null` when they are handed none. In
 * round r the author at position i rates the card at position (i + r) mod n. When r is a
 * multiple of n that card is the rater's own, so nobody rates that round.
 */
export function routedTo(
  order: readonly RoutedCard[],
  round: number,
  rater: string,
): RoutedCard | null {
  const at = order.findIndex((card) => card.owner === rater);
  if (at < 0 || round % order.length === 0) return null;
  return order[(at + round) % order.length] ?? null;
}

/** Every rating of `round`: the rater and the noteId they rate. Empty when nobody rates. */
export function routeRound(
  order: readonly RoutedCard[],
  round: number,
): Array<{ readonly rater: string; readonly noteId: string }> {
  return order.flatMap((card) => {
    const routed = routedTo(order, round, card.owner);
    return routed === null ? [] : [{ rater: card.owner, noteId: routed.noteId }];
  });
}

/** The rating a `rating` artifact holds. The engine writes that text, so it always parses. */
export function ratingOf(artifact: Artifact): Rating {
  return JSON.parse(artifact.text) as Rating;
}
