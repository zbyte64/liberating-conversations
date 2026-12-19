import { describe, expect, it } from 'vitest';

import { surfaceSchema } from '@libcon/structures';

import { rungStates } from '#lib/surfaces/ladder';
import { SURFACE_COMPONENTS, isSurfaceComponent } from '#lib/surfaces/registry';
import {
  clamp01,
  colorIndexOf,
  dropPlace,
  flowPosition,
  narrowOrder,
  NOTE_COLORS,
  reorderPlace,
  tiltOf,
} from '#lib/surfaces/board';

describe('the ladder rail', () => {
  it('marks the rungs behind the room done and the ones in front ahead', () => {
    expect(rungStates(2, 4)).toEqual(['done', 'done', 'current', 'ahead']);
  });

  it('marks the first and last rungs current at the ends of the ladder', () => {
    expect(rungStates(0, 4)[0]).toBe('current');
    expect(rungStates(3, 4)[3]).toBe('current');
    expect(rungStates(3, 4).filter((state) => state === 'current')).toHaveLength(1);
  });

  it('marks exactly one rung current when the step index is out of range', () => {
    for (const index of [-3, 0, 9]) {
      const states = rungStates(index, 4);
      expect(states, `index ${index}`).toHaveLength(4);
      expect(
        states.filter((state) => state === 'current'),
        `index ${index}`,
      ).toHaveLength(1);
    }
  });

  it('draws one rung for a session that has not started', () => {
    expect(rungStates(0, 0)).toEqual(['current']);
  });
});

describe('the surface dispatcher', () => {
  it('can draw every component name the definition schema accepts', () => {
    // A name the schema accepts but the app cannot draw would fall back to the generic panels
    // without a word: the two lists are compared, not assumed to agree.
    expect([...SURFACE_COMPONENTS].sort()).toEqual(
      [...surfaceSchema.shape.component.options].sort(),
    );
  });

  it('refuses a component name this build does not ship', () => {
    expect(isSurfaceComponent('whiteboard')).toBe(false);
    expect(isSurfaceComponent('merge-ladder')).toBe(true);
  });

  it('lists the wave-2 component names so the coverage test stays consistent', () => {
    for (const name of [
      'chain-ladder',
      'placement-board',
      'topic-queue',
      'verdict-board',
      'statement-builder',
    ]) {
      expect(isSurfaceComponent(name)).toBe(true);
    }
  });
});

describe('the sticky-note board helpers', () => {
  it('gives one author one color, stable across calls', () => {
    const first = colorIndexOf('ada');
    expect(colorIndexOf('ada')).toBe(first);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(NOTE_COLORS.length);
    // Different authors spread across the palette (not all on one color).
    const colors = new Set(
      ['ada', 'bo', 'cy', 'dee', 'eli', 'fay'].map((owner) => colorIndexOf(owner)),
    );
    expect(colors.size).toBeGreaterThan(1);
  });

  it('gives the first six people in join order distinct inks, and keeps a seat’s ink across a rejoin', () => {
    const roster = [
      { peer: 'p1', seat: 'seat-a', joinedAt: 0 },
      { peer: 'p2', seat: 'seat-b', joinedAt: 1 },
      { peer: 'p3', seat: 'seat-c', joinedAt: 2 },
      { peer: 'p4', seat: 'seat-d', joinedAt: 3 },
      { peer: 'p5', seat: 'seat-e', joinedAt: 4 },
      { peer: 'p6', seat: 'seat-f', joinedAt: 5 },
      { peer: 'p7', seat: 'seat-g', joinedAt: 6 },
    ];
    expect(roster.slice(0, 6).map((member) => colorIndexOf(member.peer, roster))).toEqual([
      0, 1, 2, 3, 4, 5,
    ]);
    const beyond = colorIndexOf('p7', roster);
    expect(beyond).toBe(colorIndexOf('p7', roster));
    // A rejoin changes the peer id and the roster order, but keeps the seat and join order.
    const rejoined = [...roster]
      .reverse()
      .map((member) => (member.peer === 'p2' ? { ...member, peer: 'p9' } : member));
    expect(colorIndexOf('p9', rejoined)).toBe(colorIndexOf('p2', roster));
    expect(colorIndexOf('p7', rejoined)).toBe(beyond);
  });

  it('tilts each card deterministically within ±2 degrees', () => {
    for (const noteId of ['n1', 'n2', 'n17', 'n123']) {
      const tilt = tiltOf(noteId);
      expect(tilt).toBe(tiltOf(noteId));
      expect(Math.abs(tilt)).toBeLessThanOrEqual(2);
    }
  });

  it('lays unplaced cards in a loose grid, in order', () => {
    expect(flowPosition(0)).toEqual({ x: 0.04, y: 0.04 });
    expect(flowPosition(1).x).toBeGreaterThan(flowPosition(0).x);
    expect(flowPosition(3).y).toBeGreaterThan(flowPosition(0).y);
    expect(flowPosition(3).x).toBe(flowPosition(0).x);
  });

  it('clamps a dragged place to the board', () => {
    expect(clamp01(-0.3)).toBe(0);
    expect(clamp01(1.4)).toBe(1);
    expect(clamp01(0.5)).toBe(0.5);
  });

  it('orders the narrow form by placement: top to bottom, then left to right, then input order', () => {
    const items = [
      { id: 'a', x: 0.5, y: 0.2 },
      { id: 'b', x: 0.1, y: 0.2 },
      { id: 'c', x: 0.9, y: 0.1 },
      { id: 'd', x: 0.1, y: 0.2 },
    ];
    expect(narrowOrder(items, (item) => item).map((item) => item.id)).toEqual(['c', 'b', 'd', 'a']);
  });

  describe('a narrow-form reorder', () => {
    const places = [0, 1, 2].map(flowPosition);

    it('moves a card up before its target, between the board top and the target', () => {
      const place = reorderPlace(places, 2, 0);
      expect(place?.x).toBeCloseTo(0.68);
      expect(place?.y).toBeCloseTo(0.02);
    });

    it('splits x when the new neighbours share a y', () => {
      const place = reorderPlace(places, 0, 1);
      expect(place?.x).toBeCloseTo(0.52);
      expect(place?.y).toBeCloseTo(0.04);
    });

    it('moves a card down after the last card, toward the board bottom', () => {
      const place = reorderPlace(places, 0, 2);
      expect(place?.x).toBeCloseTo(0.04);
      expect(place?.y).toBeCloseTo(0.52);
    });

    it('does nothing when the card stays put', () => {
      expect(reorderPlace(places, 1, 1)).toBeNull();
    });

    it('splits x on a tie at the board top', () => {
      const place = reorderPlace(
        [
          { x: 0.5, y: 0 },
          { x: 0.2, y: 0.3 },
        ],
        1,
        0,
      );
      expect(place?.x).toBeCloseTo(0.25);
      expect(place?.y).toBeCloseTo(0);
    });

    it('yields the new order once applied and re-sorted', () => {
      const moved = reorderPlace(places, 2, 0);
      expect(moved).not.toBeNull();
      const after = places.map((place, index) => (index === 2 && moved ? moved : place));
      expect(narrowOrder([0, 1, 2], (index) => after[index] ?? { x: 0, y: 0 })).toEqual([2, 0, 1]);
    });
  });

  describe('a drop on the board', () => {
    const board = { left: 100, top: 80, width: 800, height: 400 };

    it('places the card top-left as fractions of the board', () => {
      const place = dropPlace({ x: 500, y: 300 }, { x: 50, y: 20 }, board);
      expect(place?.x).toBeCloseTo(0.4375);
      expect(place?.y).toBeCloseTo(0.5);
    });

    it('clamps a drop left of the board to its edge', () => {
      expect(dropPlace({ x: 20, y: 300 }, { x: 50, y: 20 }, board)?.x).toBe(0);
    });

    it('refuses a board with no size', () => {
      expect(dropPlace({ x: 500, y: 300 }, { x: 0, y: 0 }, { ...board, width: 0 })).toBeNull();
    });
  });
});
