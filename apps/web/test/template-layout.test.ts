import { describe, expect, it } from 'vitest';

import type { BoardCard } from '#lib/surfaces/board';
import {
  journalPageOwners,
  journalZoneOf,
  quarterOf,
  templateDisplayItems,
  zoneOccupancy,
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
