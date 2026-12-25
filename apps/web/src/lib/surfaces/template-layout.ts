/**
 * The fixed board's layout arithmetic (`TemplateBoard.svelte`): placing a zone-only card at its
 * zone's deterministic spot, which journal quarter a card falls in, how many cards sit in each
 * zone, and the order of the journal's pages. Pure, so the node tests pin empty, single, crowded
 * and long-text cases.
 */
import { clamp01, type BoardCard } from './board';
import { CARD_CENTRE, type Place } from './template';

/** The card's centre as board fractions, for hit-testing the zone under it. */
export function cardCentre(pos: { readonly x: number; readonly y: number }): Place {
  return { x: pos.x + CARD_CENTRE.x, y: pos.y + CARD_CENTRE.y };
}

/** A card as drawn: a card with only a zone sits at the zone's deterministic spot when known. */
export function templateDisplayItems<T extends BoardCard>(
  items: readonly T[],
  spotOf: (zoneId: string, noteId: string) => Place | null | undefined,
): T[] {
  return items.map((card) => {
    const spot =
      card.pos === undefined && card.zone !== undefined ? spotOf(card.zone, card.noteId) : null;
    return spot === undefined || spot === null ? card : { ...card, pos: spot };
  });
}

/** The journal quarter a board fraction belongs to: top/bottom and left/right of the middle. */
export function quarterOf(place: { readonly x: number; readonly y: number }): string {
  return `${place.y < 0.5 ? 'top' : 'bottom'}-${place.x < 0.5 ? 'left' : 'right'}`;
}

/**
 * The quarter a journal card belongs to: its stored zone when the board declares it, otherwise
 * the quarter under its centre (a card with no place belongs to none).
 */
export function journalZoneOf(
  card: {
    readonly zone?: string | undefined;
    readonly pos?: { readonly x: number; readonly y: number };
  },
  zoneIds: readonly string[],
): string | undefined {
  if (card.zone !== undefined && zoneIds.includes(card.zone)) return card.zone;
  if (card.pos === undefined) return undefined;
  const quarter = quarterOf(cardCentre(card.pos));
  return zoneIds.includes(quarter) ? quarter : undefined;
}

/** How many of the board's cards sit in each zone, by stored zone. */
export function zoneOccupancy(items: readonly BoardCard[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const card of items) {
    if (card.zone === undefined) continue;
    counts.set(card.zone, (counts.get(card.zone) ?? 0) + 1);
  }
  return counts;
}

/** The journal's pages: one per card author, in the order the cards first appear. */
export function journalPageOwners(
  items: readonly BoardCard[],
): { readonly owner: string; readonly ownerName: string }[] {
  const owners = new Map<string, string>();
  for (const card of items) {
    if (!owners.has(card.owner)) owners.set(card.owner, card.ownerName);
  }
  return [...owners].map(([owner, ownerName]) => ({ owner, ownerName }));
}

/** A zone's card place from a centre (the inverse of `cardCentre`), clamped to the board. */
export function cardPlaceAt(centre: { readonly x: number; readonly y: number }): Place {
  return { x: clamp01(centre.x - CARD_CENTRE.x), y: clamp01(centre.y - CARD_CENTRE.y) };
}

/**
 * The zones holding a card on a fixed board: a card's stored zone counts directly, and an
 * older card with only a place is hit-tested at its centre (`zonesAt` returns the zone ids
 * under the point). Returned in first-seen order, so an SVG `occupied` list is stable.
 */
export function templateOccupiedZones(
  items: readonly {
    readonly zone?: string | undefined;
    readonly pos?: { readonly x: number; readonly y: number } | undefined;
  }[],
  zonesAt: (centre: { readonly x: number; readonly y: number }) => readonly string[],
): string[] {
  const occupied = new Set<string>();
  for (const card of items) {
    if (card.zone !== undefined) {
      occupied.add(card.zone);
      continue;
    }
    if (card.pos === undefined) continue;
    for (const id of zonesAt(cardCentre(card.pos))) occupied.add(id);
  }
  return [...occupied];
}
