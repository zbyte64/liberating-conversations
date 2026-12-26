import { describe, expect, it } from 'vitest';

import type { BoardCard } from '#lib/surfaces/board';
import {
  journalPageOwners,
  journalZoneOf,
  quarterOf,
  spreadPlacedCards,
  templateDisplayItems,
  zoneOccupancy,
  type SpreadOptions,
} from '#lib/surfaces/template-layout';

function card(noteId: string, overrides: Partial<BoardCard> = {}): BoardCard {
  return {
    artifactId: 'notes',
    noteId,
    owner: 'ada',
    ownerName: 'Ada',
    text: noteId,
    stepId: 'step',
    bornStepId: 'step',
    held: false,
    ...overrides,
  };
}

const ZONES = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

/** Four quarter zones and cards a fifth of the board wide and a quarter tall. */
const QUARTERS: Record<string, { x: number; y: number; width: number; height: number }> = {
  'top-left': { x: 0, y: 0, width: 0.5, height: 0.5 },
  'top-right': { x: 0.5, y: 0, width: 0.5, height: 0.5 },
  'bottom-left': { x: 0, y: 0.5, width: 0.5, height: 0.5 },
  'bottom-right': { x: 0.5, y: 0.5, width: 0.5, height: 0.5 },
};
const SPREAD: SpreadOptions = {
  sizeOf: () => ({ width: 0.2, height: 0.25 }),
  zoneOf: (placed) => placed.zone,
  zoneAt: (point) => quarterOf(point),
  zoneBox: (zone) => QUARTERS[zone],
  obstacles: [],
  gap: { x: 0.02, y: 0.02 },
  chip: { width: 0.1, height: 0.05 },
};

type Box = { x: number; y: number; width: number; height: number };
const boxOf = (placed: BoardCard): Box => ({ ...placed.pos!, width: 0.2, height: 0.25 });
const overlap = (a: Box, b: Box): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe('spreading cards on a fixed board', () => {
  it('keeps a card whose place is free exactly where its author put it', () => {
    const placed = card('a', { zone: 'top-left', pos: { x: 0.1, y: 0.1 } });
    const spread = spreadPlacedCards([placed], SPREAD);
    expect(spread.cards[0]).toBe(placed);
    expect(spread.piles.size).toBe(0);
  });

  it('moves a card off another into free room that still reads as its zone', () => {
    const items = [
      card('a', { zone: 'top-left', pos: { x: 0.1, y: 0.1 } }),
      card('b', { zone: 'top-left', pos: { x: 0.12, y: 0.12 } }),
    ];
    const [a, b] = spreadPlacedCards(items, SPREAD).cards;
    expect(overlap(boxOf(a!), boxOf(b!))).toBe(false);
    const centre = { x: b!.pos!.x + 0.1, y: b!.pos!.y + 0.125 };
    expect(quarterOf(centre)).toBe('top-left');
    expect(b!.pos!.x + 0.2).toBeLessThanOrEqual(1);
    expect(b!.pos!.y + 0.25).toBeLessThanOrEqual(1);
  });

  it('never puts a card over a zone title', () => {
    const title = { x: 0, y: 0, width: 0.5, height: 0.1 };
    const [placed] = spreadPlacedCards([card('a', { zone: 'top-left', pos: { x: 0.1, y: 0 } })], {
      ...SPREAD,
      obstacles: [title],
    }).cards;
    expect(overlap(boxOf(placed!), title)).toBe(false);
  });

  it('folds a full zone’s extra cards under its first card and fans them out when opened', () => {
    // A zone one card fits: titles fill the rest of the quarter.
    const options: SpreadOptions = {
      ...SPREAD,
      obstacles: [
        { x: 0, y: 0.3, width: 0.5, height: 0.2 },
        { x: 0.28, y: 0, width: 0.22, height: 0.3 },
      ],
    };
    const items = ['a', 'b', 'c'].map((id) =>
      card(id, { zone: 'top-left', pos: { x: 0.05, y: 0.02 } }),
    );
    const folded = spreadPlacedCards(items, options);
    expect(folded.piles).toEqual(new Map([['a', ['b', 'c']]]));
    expect(folded.cards.map((placed) => placed.pos)).toEqual([
      { x: 0.05, y: 0.02 },
      { x: 0.05, y: 0.02 },
      { x: 0.05, y: 0.02 },
    ]);

    const fanned = spreadPlacedCards(items, { ...options, open: 'a' }).cards;
    for (let i = 0; i < fanned.length; i += 1) {
      for (let j = i + 1; j < fanned.length; j += 1) {
        expect(overlap(boxOf(fanned[i]!), boxOf(fanned[j]!))).toBe(false);
      }
    }
  });

  it('folds a zone too small for a card behind a chip inside it, never into another pile', () => {
    // Titles leave the bottom-left quarter a strip too short for a card but tall enough for a chip.
    const options: SpreadOptions = {
      ...SPREAD,
      obstacles: [
        { x: 0, y: 0.5, width: 0.5, height: 0.2 },
        { x: 0, y: 0.8, width: 0.5, height: 0.2 },
      ],
    };
    const items = [
      card('a', { zone: 'top-left', pos: { x: 0.05, y: 0.05 } }),
      card('b', { zone: 'bottom-left', pos: { x: 0.05, y: 0.6 } }),
      card('c', { zone: 'bottom-left', pos: { x: 0.2, y: 0.6 } }),
    ];
    const spread = spreadPlacedCards(items, options);
    expect(spread.fits).toBe(true);
    expect(spread.piles.size).toBe(0);
    expect(spread.chips).toHaveLength(1);
    const [chip] = spread.chips;
    expect(chip?.zone).toBe('bottom-left');
    expect(chip?.cards).toEqual(['b', 'c']);
    const chipBox = { ...chip!.place, width: 0.1, height: 0.05 };
    expect(quarterOf({ x: chipBox.x + 0.05, y: chipBox.y + 0.025 })).toBe('bottom-left');
    for (const title of options.obstacles) expect(overlap(chipBox, title)).toBe(false);
    // Opened, the chip's cards fan out clear of each other.
    const [, b, c] = spreadPlacedCards(items, { ...options, openChip: 'bottom-left' }).cards;
    expect(overlap(boxOf(b!), boxOf(c!))).toBe(false);
  });

  it('says the board does not fit when a zone has no room even for its chip', () => {
    const options: SpreadOptions = {
      ...SPREAD,
      obstacles: [{ x: 0, y: 0.5, width: 0.5, height: 0.5 }],
    };
    const items = [
      card('a', { zone: 'top-left', pos: { x: 0.05, y: 0.05 } }),
      card('b', { zone: 'bottom-left', pos: { x: 0.05, y: 0.6 } }),
    ];
    const spread = spreadPlacedCards(items, options);
    expect(spread.fits).toBe(false);
    expect(spread.piles.size).toBe(0);
    expect(spread.chips).toHaveLength(0);
    expect(spreadPlacedCards(items, SPREAD).fits).toBe(true);
  });

  it('keeps the card just moved where it was dropped and moves the other one', () => {
    const items = [
      card('a', { zone: 'top-left', pos: { x: 0.1, y: 0.1 } }),
      card('b', { zone: 'top-left', pos: { x: 0.12, y: 0.12 } }),
    ];
    const [a, b] = spreadPlacedCards(items, { ...SPREAD, pinned: 'b' }).cards;
    expect(b).toBe(items[1]);
    expect(overlap(boxOf(a!), boxOf(b!))).toBe(false);
  });

  it('leaves cards it has not measured where they are', () => {
    const placed = card('a', { zone: 'top-left', pos: { x: 0.9, y: 0.9 } });
    const spread = spreadPlacedCards([placed], { ...SPREAD, sizeOf: () => undefined });
    expect(spread.cards[0]).toBe(placed);
  });
});

describe('template board layout', () => {
  it('keeps a card with a place and places a zone-only card at its zone spot', () => {
    const placed = card('a', { pos: { x: 0.1, y: 0.2 } });
    const zoned = card('b', { zone: 'top-right' });
    const loose = card('c');
    const items = templateDisplayItems([placed, zoned, loose], (zone) =>
      zone === 'top-right' ? { x: 0.6, y: 0.2 } : null,
    );
    expect(items[0]).toBe(placed);
    expect(items[1]?.pos).toEqual({ x: 0.6, y: 0.2 });
    expect(items[1]?.zone).toBe('top-right');
    expect(items[2]?.pos).toBeUndefined();
  });

  it('leaves cards unchanged when the board cannot map a zone yet', () => {
    const zoned = card('b', { zone: 'top-right' });
    expect(templateDisplayItems([zoned], () => null)).toEqual([zoned]);
  });

  it('reads a quarter from a point and skips empty lists', () => {
    expect(quarterOf({ x: 0.25, y: 0.25 })).toBe('top-left');
    expect(quarterOf({ x: 0.8, y: 0.9 })).toBe('bottom-right');
    expect(templateDisplayItems([], () => ({ x: 0, y: 0 }))).toEqual([]);
  });

  it('gives a journal card its stored zone first, then the quarter under its centre', () => {
    expect(journalZoneOf(card('a', { zone: 'bottom-left' }), ZONES)).toBe('bottom-left');
    expect(journalZoneOf(card('b', { pos: { x: 0.8, y: 0.1 } }), ZONES)).toBe('top-right');
    expect(journalZoneOf(card('c'), ZONES)).toBeUndefined();
    expect(journalZoneOf(card('d', { pos: { x: 0.1, y: 0.1 } }), ['middle'])).toBeUndefined();
  });

  it('counts occupancy per zone, ignoring cards with no zone', () => {
    const items = [card('a', { zone: 'top-left' }), card('b', { zone: 'top-left' }), card('c')];
    expect(zoneOccupancy(items)).toEqual(new Map([['top-left', 2]]));
    expect(zoneOccupancy([])).toEqual(new Map());
  });

  it('keeps one journal page per author in first-seen order with long names', () => {
    const items = [
      card('a', { owner: 'bo', ownerName: 'Bo' }),
      card('b', { owner: 'ada', ownerName: 'Maximiliana Rodriguez-Smith' }),
      card('c', { owner: 'bo', ownerName: 'Bo' }),
      card('d', { owner: 'ada', ownerName: 'Maximiliana Rodriguez-Smith' }),
    ];
    expect(journalPageOwners(items)).toEqual([
      { owner: 'bo', ownerName: 'Bo' },
      { owner: 'ada', ownerName: 'Maximiliana Rodriguez-Smith' },
    ]);
    expect(journalPageOwners([])).toEqual([]);
  });
});
