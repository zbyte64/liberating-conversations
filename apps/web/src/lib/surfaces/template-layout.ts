/**
 * The fixed board's layout arithmetic (`TemplateBoard.svelte`): placing a zone-only card at its
 * zone's deterministic spot, spreading placed cards so none covers another or the diagram's
 * words, which journal quarter a card falls in, how many cards sit in each zone, and the order
 * of the journal's pages. Pure, so the node tests pin empty, single, crowded and long-text cases.
 */
import { clamp01, type BoardCard } from './board';
import type { BoardRect } from './svg-board';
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

/** A placed card's drawn box (face and strip), as fractions of the board's width and height. */
export interface CardBox {
  readonly width: number;
  readonly height: number;
}

export interface SpreadOptions {
  /** A card's measured box; a card not measured yet keeps its place and blocks nothing. */
  readonly sizeOf: (noteId: string) => CardBox | undefined;
  /** The zone a card means: its stored zone, else the zone under its place. */
  readonly zoneOf: (card: BoardCard) => string | undefined;
  /** The zone a point on the board reads as (a spot wins over the region under it). */
  readonly zoneAt: (point: Place) => string | undefined;
  /** A zone's bounding box on the board. */
  readonly zoneBox: (zoneId: string) => BoardRect | undefined;
  /** What no card may cover: the zones' titles. */
  readonly obstacles: readonly BoardRect[];
  /**
   * The diagram's other words (axis titles, slots): kept clear while there is room, covered
   * only when a zone has no other place for its first card.
   */
  readonly words?: readonly BoardRect[];
  /** The space kept around every box, as board fractions. */
  readonly gap: Place;
  /** The card its author just moved: it stays exactly where it was put and the others yield. */
  readonly pinned?: string | undefined;
  /** Cards that take their place before the others of their zone (the reader's own). */
  readonly prefer?: (card: BoardCard) => boolean;
  /** The pile its reader opened (its top card's id): its cards fan out around the top card. */
  readonly open?: string | undefined;
  /** The size of a zone's chip: the pile control alone, for a zone too small for a card. */
  readonly chip: CardBox;
  /** The zone whose chip its reader opened: its cards fan out around the chip. */
  readonly openChip?: string | undefined;
}

/** A zone too small for even one card: its cards fold behind a chip that sits inside it. */
export interface ZoneChip {
  readonly zone: string;
  readonly place: Place;
  /** The zone's cards, in board order. */
  readonly cards: readonly string[];
}

/** The board's cards as drawn, and the piles a crowded zone folds its extra cards into. */
export interface Spread<T extends BoardCard> {
  readonly cards: T[];
  /** Each pile's top card and the cards folded under it, all of one zone, in board order. */
  readonly piles: ReadonlyMap<string, readonly string[]>;
  /** The zones whose cards all fold behind a chip. */
  readonly chips: readonly ZoneChip[];
  /**
   * Whether the board holds every card: each zone with cards has its first card, or its chip,
   * inside it, and each card without a zone has a free place. When false the diagram cannot
   * show the cards truthfully, and the surface lists them by zone instead.
   */
  readonly fits: boolean;
}

/** How finely a card may slide to find room: a quarter of its width, a sixth of its height. */
const STEPS = { x: 4, y: 6 } as const;

const overlaps = (a: BoardRect, b: BoardRect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const grown = (box: BoardRect, gap: Place): BoardRect => ({
  x: box.x - gap.x / 2,
  y: box.y - gap.y / 2,
  width: box.width + gap.x,
  height: box.height + gap.y,
});

/** Every place a box of this size may take inside the board, nearest the wanted place first. */
function candidatesFor(size: CardBox, wanted: Place): Place[] {
  const maxX = Math.max(0, 1 - size.width);
  const maxY = Math.max(0, 1 - size.height);
  const stepX = Math.max(size.width / STEPS.x, 0.01);
  const stepY = Math.max(size.height / STEPS.y, 0.01);
  const places: Place[] = [
    { x: Math.min(clamp01(wanted.x), maxX), y: Math.min(clamp01(wanted.y), maxY) },
  ];
  for (let y = 0; y <= maxY + 1e-9; y += stepY) {
    for (let x = 0; x <= maxX + 1e-9; x += stepX) places.push({ x, y });
  }
  for (let y = 0; y <= maxY + 1e-9; y += stepY) places.push({ x: maxX, y });
  for (let x = 0; x <= maxX + 1e-9; x += stepX) places.push({ x, y: maxY });
  const distance = (place: Place): number => Math.hypot(place.x - wanted.x, place.y - wanted.y);
  return places.sort((a, b) => distance(a) - distance(b));
}

/**
 * Placed cards as drawn on a fixed board: each keeps the place its author gave it when that is
 * free, and otherwise takes the nearest place where its whole box sits inside the board, covers
 * no other card and none of the diagram's words, and its centre still reads as its zone. A zone
 * with no room left folds its extra cards into a pile under its first card, which says how many
 * it holds and fans them out when opened; a pile only ever holds its own zone's cards. A zone's
 * first card with no clear place may cover an axis title, never a zone's title or another card.
 * Small zones (a spot such as Robust) are laid out first, so their few places go to their own
 * cards; the just-moved card stays exactly where it was put. A zone whose first card finds no
 * place shows a chip instead (the pile control alone, a word's size) and folds all its cards
 * behind it; a zone with no room even for its chip, or a card with no zone and no free place,
 * means the board does not fit (`fits`).
 */
export function spreadPlacedCards<T extends BoardCard>(
  cards: readonly T[],
  options: SpreadOptions,
): Spread<T> {
  const { sizeOf, zoneOf, zoneAt, zoneBox, gap, pinned, prefer } = options;
  const titles = options.obstacles.map((box) => grown(box, gap));
  const words = (options.words ?? []).map((box) => grown(box, gap));
  /** Every card laid out so far, with the gap around it. */
  const taken: BoardRect[] = [];
  let fits = true;
  const placed = new Map<string, Place>();
  /** The first card laid out in each zone: the top of the zone's pile. */
  const topOf = new Map<string, string>();
  const piles = new Map<string, string[]>();
  const chips = new Map<string, { place: Place; cards: string[] }>();
  const areaOf = (zone: string | undefined): number => {
    const box = zone === undefined ? undefined : zoneBox(zone);
    return box === undefined ? Infinity : box.width * box.height;
  };
  const queue = cards
    .map((card, index) => ({
      card,
      index,
      zone: card.pos === undefined ? undefined : zoneOf(card),
    }))
    .filter((entry) => entry.card.pos !== undefined && sizeOf(entry.card.noteId) !== undefined)
    .sort(
      (a, b) =>
        Number(b.card.noteId === pinned) - Number(a.card.noteId === pinned) ||
        areaOf(a.zone) - areaOf(b.zone) ||
        Number(prefer?.(b.card) ?? false) - Number(prefer?.(a.card) ?? false) ||
        a.index - b.index,
    );
  for (const { card, zone } of queue) {
    const size = sizeOf(card.noteId);
    const wanted = card.pos;
    if (size === undefined || wanted === undefined) continue;
    const area = zone === undefined ? undefined : zoneBox(zone);
    const chip = zone === undefined ? undefined : chips.get(zone);
    if (chip !== undefined) {
      chip.cards.push(card.noteId);
      continue;
    }
    /**
     * The nearest place for a box of `extent` clear of `blocked` that reads as the card's zone
     * (any place, for a card with no zone).
     */
    const search = (extent: CardBox, blocked: readonly BoardRect[]): Place | undefined => {
      for (const place of card.noteId === pinned ? [] : candidatesFor(extent, wanted)) {
        const box = { ...place, ...extent };
        if (blocked.some((other) => overlaps(box, other))) continue;
        if (area === undefined) return place;
        // A card reads as its zone when its centre is in the zone, or when it sits over the
        // zone's middle (a spot smaller than the card).
        const centre = { x: place.x + extent.width / 2, y: place.y + extent.height / 2 };
        const middle = { x: area.x + area.width / 2, y: area.y + area.height / 2 };
        const inArea =
          centre.x >= area.x &&
          centre.x <= area.x + area.width &&
          centre.y >= area.y &&
          centre.y <= area.y + area.height;
        const overMiddle =
          (extent.width >= area.width || extent.height >= area.height) &&
          middle.x >= box.x &&
          middle.x <= box.x + box.width &&
          middle.y >= box.y &&
          middle.y <= box.y + box.height;
        if ((inArea && zoneAt(centre) === zone) || overMiddle) return place;
      }
      return undefined;
    };
    const clear = card.noteId === pinned ? wanted : search(size, [...titles, ...words, ...taken]);
    const top = zone === undefined ? undefined : topOf.get(zone);
    if (clear === undefined && top !== undefined) {
      const pile = piles.get(top) ?? [];
      pile.push(card.noteId);
      piles.set(top, pile);
      continue;
    }
    const place = clear ?? search(size, [...titles, ...taken]);
    if (place !== undefined) {
      placed.set(card.noteId, place);
      taken.push(grown({ ...place, ...size }, gap));
      if (zone !== undefined && !topOf.has(zone)) topOf.set(zone, card.noteId);
      continue;
    }
    // A zone too small for its first card shows its chip, clear of the words if it can be.
    const chipPlace =
      zone === undefined
        ? undefined
        : (search(options.chip, [...titles, ...words, ...taken]) ??
          search(options.chip, [...titles, ...taken]));
    if (zone === undefined || chipPlace === undefined) {
      fits = false;
      continue;
    }
    chips.set(zone, { place: chipPlace, cards: [card.noteId] });
    taken.push(grown({ ...chipPlace, ...options.chip }, gap));
  }
  /**
   * Folded, a pile's cards sit under its top card (or its chip); opened, they fan out around it,
   * clear of each other, over the cards nearby until the pile closes.
   */
  const fan = (pile: readonly string[], from: BoardRect, open: boolean): void => {
    const fanned: BoardRect[] = [grown(from, gap)];
    for (const noteId of pile) {
      const size = sizeOf(noteId);
      let place: Place = from;
      if (open && size !== undefined) {
        place =
          candidatesFor(size, from).find(
            (candidate) => !fanned.some((other) => overlaps({ ...candidate, ...size }, other)),
          ) ?? from;
        fanned.push(grown({ ...place, ...size }, gap));
      }
      placed.set(noteId, { x: place.x, y: place.y });
    }
  };
  for (const [top, pile] of piles) {
    const topPlace = placed.get(top);
    const topSize = sizeOf(top);
    if (topPlace === undefined || topSize === undefined) continue;
    fan(pile, { ...topPlace, ...topSize }, top === options.open);
  }
  for (const [zone, chip] of chips) {
    fan(chip.cards, { ...chip.place, ...options.chip }, zone === options.openChip);
  }
  return {
    cards: cards.map((card) => {
      const place = placed.get(card.noteId);
      if (place === undefined || (card.pos?.x === place.x && card.pos.y === place.y)) return card;
      return { ...card, pos: place };
    }),
    piles,
    chips: [...chips].map(([zone, chip]) => ({ zone, ...chip })),
    fits,
  };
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
