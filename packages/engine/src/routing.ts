import type { Artifact } from './model.js';

/**
 * Blind routing for the card mill (the published method's milling, made digital). Each
 * author's card is dealt to the other authors so that nobody rates their own card and every
 * author holds a card in every round. Within a room of n authors each person is handed every
 * other card once before any card repeats, so a card repeats only once that is exhausted. Every
 * replica computes the same deal from the same cards, so no server state is needed.
 *
 * Two deals are offered (ADR 0035 §9):
 *
 * - `rotate` (the default, 25/10): the seat shift — round r hands the card r seats on;
 * - `shuffle`: a deterministic derangement per round, seeded by the card ids and the round, so
 *   every rater receives one card and (with two or more authors) nobody receives their own.
 */

/** Which deal a routed step uses (ADR 0035 §9). */
export type RoutingDeal = 'rotate' | 'shuffle';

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
 * The seat shift of `round`: in round r the author at position i is handed the card at position
 * (i + shift) mod n. Shifts 1 to n-1 each skip the author's own card, and they are used in turn,
 * so the first n-1 rounds hand everyone cards they have not seen. Later rounds repeat them. A
 * single author is handed their own card, the only one there is.
 */
function shiftOf(round: number, size: number): number {
  return size === 1 ? 0 : ((round - 1) % (size - 1)) + 1;
}

/** A deterministic seed for a shuffle deal, from the seated card ids and the round. */
function dealSeed(order: readonly RoutedCard[], round: number): number {
  let hash = 0x811c9dc5;
  const mix = (value: number): void => {
    hash = Math.imul(hash ^ value, 0x01000193) >>> 0;
  };
  for (const card of order) {
    for (let index = 0; index < card.noteId.length; index += 1) mix(card.noteId.charCodeAt(index));
    mix(0);
  }
  for (const char of String(round)) mix(char.charCodeAt(0));
  return hash;
}

/** One mulberry32 step: returns the next state and a number in [0, 1). */
function randomStep(state: number): readonly [number, number] {
  const next = (state + 0x6d2b79f5) >>> 0;
  let value = next;
  value = Math.imul(value ^ (value >>> 15), value | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  return [next, ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296];
}

/**
 * The receiver-to-card index mapping of a `shuffle` deal for `round`: a permutation with no
 * fixed point when there are two or more cards. The seed comes from the card ids and the round,
 * so every replica deals the same way; a single author receives their own card, the only one.
 */
export function shuffleMapping(
  order: readonly RoutedCard[],
  round: number,
): readonly number[] {
  if (order.length <= 1) return order.map(() => 0);
  const base = dealSeed(order, round);
  for (let attempt = 0; attempt < 16; attempt += 1) {
    let state = (base + Math.imul(attempt, 0x9e3779b9)) >>> 0;
    const mapping = order.map((_, index) => index);
    for (let index = mapping.length - 1; index > 0; index -= 1) {
      const [next, value] = randomStep(state);
      state = next;
      const swap = Math.floor(value * (index + 1));
      const held = mapping[index] as number;
      mapping[index] = mapping[swap] as number;
      mapping[swap] = held;
    }
    if (mapping.every((cardIndex, receiver) => cardIndex !== receiver)) return mapping;
  }
  // A derangement always exists for two or more cards; rotating the seat by one is one.
  return order.map((_, index) => (index + 1) % order.length);
}

/**
 * The card `rater` is handed in `round` of `order`, or `null` when they are not an author in
 * `order`. Every author is handed a card every round.
 */
export function routedTo(
  order: readonly RoutedCard[],
  round: number,
  rater: string,
  deal: RoutingDeal = 'rotate',
): RoutedCard | null {
  const at = order.findIndex((card) => card.owner === rater);
  if (at < 0) return null;
  if (deal === 'shuffle') return order[shuffleMapping(order, round)[at] as number] ?? null;
  return order[(at + shiftOf(round, order.length)) % order.length] ?? null;
}

/** Every rating of `round`: the rater and the noteId they rate. */
export function routeRound(
  order: readonly RoutedCard[],
  round: number,
  deal: RoutingDeal = 'rotate',
): Array<{ readonly rater: string; readonly noteId: string }> {
  if (deal === 'shuffle') {
    const mapping = shuffleMapping(order, round);
    return order.map((card, receiver) => ({
      rater: card.owner,
      noteId: order[mapping[receiver] as number]?.noteId ?? '',
    }));
  }
  return order.map((card) => ({
    rater: card.owner,
    noteId: routedTo(order, round, card.owner, deal)?.noteId ?? '',
  }));
}

/** The rating a `rating` artifact holds. The engine writes that text, so it always parses. */
export function ratingOf(artifact: Artifact): Rating {
  return JSON.parse(artifact.text) as Rating;
}
