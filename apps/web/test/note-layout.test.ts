import { describe, expect, it } from 'vitest';

import type { BoardCard } from '#lib/surfaces/board';
import { flowPosition } from '#lib/surfaces/board';
import {
  isNotePlaced,
  notePlace,
  orderedNotes,
  partitionNotes,
  placedLeft,
  placedTop,
} from '#lib/surfaces/note-layout';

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

describe('note board ordering', () => {
  const place = (entry: BoardCard, index: number) => notePlace(entry, index, new Map());

  it('keeps roots in the given order when not flowing or when ranked', () => {
    const roots = [card('a'), card('b')];
    expect(
      orderedNotes(roots, place, {
        flowing: false,
        ranked: false,
        column: false,
        ownPeerId: 'ada',
      }),
    ).toEqual(roots);
    expect(
      orderedNotes([roots[1]!, roots[0]!], place, {
        flowing: true,
        ranked: true,
        column: false,
        ownPeerId: 'ada',
      }),
    ).toEqual([roots[1], roots[0]]);
  });

  it('orders a flow by place, top to bottom then left to right', () => {
    const low = card('low', { pos: { x: 0.8, y: 0.7 } });
    const highRight = card('high-right', { pos: { x: 0.6, y: 0.1 } });
    const highLeft = card('high-left', { pos: { x: 0.2, y: 0.1 } });
    expect(
      orderedNotes([low, highRight, highLeft], place, {
        flowing: true,
        ranked: false,
        column: false,
        ownPeerId: 'ada',
      }).map((entry) => entry.noteId),
    ).toEqual(['high-left', 'high-right', 'low']);
  });

  it('puts my own cards first in the column view, keeping placement order inside each half', () => {
    const mineLow = card('mine-low', { owner: 'ada', pos: { x: 0, y: 0.9 } });
    const theirsHigh = card('theirs-high', { owner: 'bo', pos: { x: 0, y: 0.1 } });
    const mineHigh = card('mine-high', { owner: 'ada', pos: { x: 0, y: 0.2 } });
    const theirsLow = card('theirs-low', { owner: 'bo', pos: { x: 0, y: 0.8 } });
    expect(
      orderedNotes([mineLow, theirsHigh, mineHigh, theirsLow], place, {
        flowing: true,
        ranked: false,
        column: true,
        ownPeerId: 'ada',
      }).map((entry) => entry.noteId),
    ).toEqual(['mine-high', 'mine-low', 'theirs-high', 'theirs-low']);
  });

  it('lays unplaced cards out on a three-across flow grid and keeps an optimistic place', () => {
    const local = new Map([['b', { x: 0.9, y: 0.9 }]]);
    expect(notePlace(card('a'), 0, new Map())).toEqual(flowPosition(0));
    expect(notePlace(card('c'), 4, new Map())).toEqual(flowPosition(4));
    expect(notePlace(card('b'), 1, local)).toEqual({ x: 0.9, y: 0.9 });
  });
});

describe('note board tray and overflow', () => {
  const options = { ranked: false, replies: new Set(['reply']), localPos: new Map() };

  it('places a card with a shared place, and leaves one with none in the tray of a diagram', () => {
    const placed = card('a', { pos: { x: 0.5, y: 0.5 } });
    const loose = card('b');
    expect(isNotePlaced(placed, options)).toBe(true);
    expect(isNotePlaced(loose, options)).toBe(false);
    const split = partitionNotes([placed, loose], { ...options, geometry: true });
    expect(split.onBoard).toEqual([placed]);
    expect(split.tray).toEqual([loose]);
  });

  it('never places a reply itself, and a ranked board keeps its cards listed', () => {
    expect(isNotePlaced(card('reply', { pos: { x: 0.5, y: 0.5 } }), options)).toBe(false);
    expect(isNotePlaced(card('x'), { ...options, ranked: true })).toBe(false);
    expect(
      partitionNotes([card('x')], { ...options, ranked: true, geometry: false }).onBoard,
    ).toHaveLength(1);
  });

  it('keeps every card on the board for a streaming board, including the empty one', () => {
    expect(partitionNotes([], { ...options, geometry: false })).toEqual({ onBoard: [], tray: [] });
    const many = Array.from({ length: 30 }, (_, index) => card(`n${index}`));
    expect(partitionNotes(many, { ...options, geometry: false }).onBoard).toHaveLength(30);
  });

  it('clamps a long card’s left and top offsets to keep it on the board', () => {
    expect(placedLeft({ x: 0.75 })).toBe('min(75%, calc(100% - var(--placed-card-width, 0px)))');
    expect(placedTop({ y: 0.9 })).toBe('min(90%, calc(100% - var(--placed-card-min-height, 0px)))');
  });

  it('counts a reply under its parent without losing it in a long thread', () => {
    const replies = new Set(Array.from({ length: 20 }, (_, index) => `reply-${index}`));
    const all = [...replies].map((id) => card(id));
    expect(partitionNotes(all, { ...options, replies, geometry: true }).tray).toHaveLength(20);
  });
});
