import { describe, expect, it } from 'vitest';

import type { PlacementCardView, PlacementView } from '@libcon/agent-peer';

import {
  PLACED_GROUP_ID,
  dotKey,
  dotPoints,
  placementColumns,
  placementPercent,
  placementPointText,
  placementSpreadText,
  valuesOnAxis,
  zoneMostChose,
} from '#lib/surfaces/placement-layout';
import {
  axisPairOf,
  spreadOffsets,
  summarizeSpread,
  type SpreadLike,
} from '#lib/surfaces/placement';

const BOARD = {
  axes: [
    { id: 'effort', label: 'Effort', low: 'Low', high: 'High' },
    { id: 'impact', label: 'Impact', low: 'Small', high: 'Big' },
  ],
};

function card(
  noteId: string,
  text = noteId,
  mine: Record<string, number> | null = null,
): PlacementCardView {
  return {
    noteId,
    text,
    owner: 'ada',
    ownerName: 'Ada',
    placements: [],
    spread: {},
    mine,
  };
}

function placement(
  cards: PlacementCardView[],
  axes: readonly string[] = ['effort', 'impact'],
): PlacementView {
  return { artifactId: 'place', of: 'options', axes, revealed: false, cards, mine: {} };
}

const spread = (values: readonly number[]): SpreadLike => ({
  count: values.length,
  min: values.length === 0 ? null : Math.min(...values),
  max: values.length === 0 ? null : Math.max(...values),
  minOwners: values.length === 0 ? [] : ['ada'],
  maxOwners: values.length === 0 ? [] : ['ada'],
});

describe('placement column grouping', () => {
  const zones = [
    { id: 'quick', label: 'Quick wins' },
    { id: 'major', label: 'Major projects' },
  ];

  it('puts nothing in any group for an empty placement', () => {
    expect(
      placementColumns(
        [],
        () => true,
        zones,
        () => 'quick',
      ),
    ).toEqual({
      groups: [
        { id: 'quick', label: 'Quick wins', cards: [] },
        { id: 'major', label: 'Major projects', cards: [] },
      ],
      unplaced: [],
    });
  });

  it('groups one placed card and leaves an unplaced card out of the groups', () => {
    const placed = card('a', 'A long card text that still groups by its zone');
    const unplaced = card('b', 'B');
    const result = placementColumns(
      [placed, unplaced],
      (entry) => entry.noteId === 'a',
      zones,
      () => 'quick',
    );
    expect(result.groups[0]?.cards).toEqual([placed]);
    expect(result.groups[1]?.cards).toEqual([]);
    expect(result.unplaced).toEqual([unplaced]);
  });

  it('keeps the rest of the placed cards under "On the map" in card order', () => {
    const cards = [card('a'), card('b'), card('c'), card('d')];
    const zoneOf = (entry: PlacementCardView) =>
      entry.noteId === 'a' ? 'major' : entry.noteId === 'b' ? 'quick' : undefined;
    const result = placementColumns(cards, () => true, zones, zoneOf);
    expect(result.groups.map((group) => group.id)).toEqual(['quick', 'major', PLACED_GROUP_ID]);
    expect(result.groups.at(-1)?.cards.map((entry) => entry.noteId)).toEqual(['c', 'd']);
  });

  it('places many cards across zones without losing or duplicating one', () => {
    const cards = Array.from({ length: 40 }, (_, index) => card(`n${index}`));
    const zoneOf = (entry: PlacementCardView) =>
      Number(entry.noteId.slice(1)) % 2 === 0 ? 'quick' : 'major';
    const result = placementColumns(cards, () => true, zones, zoneOf);
    const ids = result.groups.flatMap((group) => group.cards.map((entry) => entry.noteId));
    expect(ids).toHaveLength(40);
    expect(new Set(ids).size).toBe(40);
  });
});

describe('placement readouts', () => {
  const axes = axisPairOf(['effort', 'impact']);

  it('reads a position on both axes, one axis, an unplaced card and a missing axis', () => {
    expect(placementPointText({ effort: 0.4, impact: 0.7 }, axes, BOARD)).toBe(
      'Effort 40%, Impact 70%',
    );
    expect(placementPointText({ effort: 0.456 }, axisPairOf(['effort']), BOARD)).toBe('Effort 46%');
    expect(placementPointText(undefined, axes, BOARD)).toBe('Not placed yet');
    expect(placementPointText({}, axes, BOARD)).toBe('Not placed yet');
  });

  it('formats a missing percentage as a dash and rounds half up', () => {
    expect(placementPercent(null)).toBe('—');
    expect(placementPercent(0.005)).toBe('1%');
    expect(placementPercent(0.999)).toBe('100%');
  });

  it('reads a spread with no placements, one, agreement and long outlier names', () => {
    expect(placementSpreadText(summarizeSpread(undefined), 'effort', BOARD, () => 'Ada')).toBe(
      'Effort: no placements yet.',
    );
    expect(placementSpreadText(summarizeSpread(spread([0.4])), 'effort', BOARD, () => 'Ada')).toBe(
      'Effort: one placement at 40%.',
    );
    expect(
      placementSpreadText(summarizeSpread(spread([0.5, 0.5])), 'effort', BOARD, () => 'Ada'),
    ).toBe('Effort: everyone at 50% (2).');
    const longName = 'Maximiliana Rodriguez-Smith';
    expect(
      placementSpreadText(summarizeSpread(spread([0.1, 0.9])), 'impact', BOARD, () => longName),
    ).toBe(
      `Impact: range 10%–90% across 2 people; outliers ${longName} at 10%, ${longName} at 90%.`,
    );
  });

  it('moves one axis from an unplaced card or keeps the other axis value', () => {
    expect(valuesOnAxis(['effort', 'impact'], undefined, 'effort', 0.25)).toEqual({
      effort: 0.25,
      impact: 0.5,
    });
    expect(
      valuesOnAxis(['effort', 'impact'], { effort: 0.1, impact: 0.8 }, 'effort', 0.333),
    ).toEqual({ effort: 0.333, impact: 0.8 });
  });
});

describe('placement dots', () => {
  it('collects my dot and, once revealed, everyone else’s at the same place', () => {
    const entry = { owner: 'bo', ownerName: 'Bo', values: { effort: 0.5, impact: 0.5 } };
    const cardWithMine: PlacementCardView = { ...card('a'), mine: { effort: 0.5, impact: 0.5 } };
    const revealed: PlacementView = {
      ...placement([{ ...cardWithMine, placements: [entry] }]),
      revealed: true,
    };
    const points = dotPoints({
      placements: [revealed],
      ownOwnerOf: () => 'ada',
      valuesOf: (view, card) => card.mine ?? view.mine[card.noteId] ?? undefined,
      pointOf: (values) => ({ x: values['effort'] ?? 0.5, y: values['impact'] ?? 0.5 }),
    });
    expect(points).toEqual([
      // Mine first: when dots are moved apart, the one I hold keeps its place.
      { id: dotKey('place', 'a', 'ada'), x: 0.5, y: 0.5 },
      { id: dotKey('place', 'a', 'bo'), x: 0.5, y: 0.5 },
    ]);
  });

  it('skips dots the board cannot map yet and placements with no cards', () => {
    const points = dotPoints({
      placements: [placement([])],
      ownOwnerOf: () => 'ada',
      valuesOf: () => ({ effort: 0.2 }),
      pointOf: () => null,
    });
    expect(points).toEqual([]);
  });

  it('handles many cards on a narrow board without dropping a dot', () => {
    const cards = Array.from({ length: 25 }, (_, index) => ({
      ...card(`n${index}`),
      mine: { effort: index / 24, impact: 0.5 },
    }));
    const points = dotPoints({
      placements: [placement(cards)],
      ownOwnerOf: () => 'ada',
      valuesOf: (_view, card) => card.mine ?? undefined,
      pointOf: (values) => ({ x: values['effort'] ?? 0.5, y: values['impact'] ?? 0.5 }),
    });
    expect(points).toHaveLength(25);
  });
});

describe('a crowded map someone watches', () => {
  const place = (owner: string, effort: number) => ({
    owner,
    ownerName: owner,
    values: { effort, impact: 0.5 },
  });
  const zoneAt = (values: Readonly<Record<string, number>>): string =>
    (values['effort'] ?? 0) < 0.5 ? 'easy' : 'hard';

  it('stands a card where most put it, and calls a level room split', () => {
    const at = (...efforts: readonly number[]) =>
      zoneMostChose({ placements: efforts.map((effort, i) => place(`p${i}`, effort)) }, zoneAt);
    expect(at(0.1, 0.2, 0.9)).toBe('easy');
    expect(at(0.1, 0.9)).toBeUndefined();
    expect(at()).toBeUndefined();
  });

  it('moves a dot off a neighbour’s number, a little, and leaves the first and the far ones', () => {
    const frame = { width: 600, height: 400 };
    const points = [
      { id: 'mine', x: 0.5, y: 0.5 },
      { id: 'near', x: 0.505, y: 0.505 },
      { id: 'same', x: 0.5, y: 0.5 },
      { id: 'far', x: 0.9, y: 0.1 },
    ];
    const offsets = spreadOffsets(points, frame);
    expect(offsets.get('mine')).toEqual({ dx: 0, dy: 0 });
    expect(offsets.get('far')).toEqual({ dx: 0, dy: 0 });
    const drawn = points.map((point) => {
      const offset = offsets.get(point.id) ?? { dx: 0, dy: 0 };
      expect(Math.hypot(offset.dx, offset.dy)).toBeLessThanOrEqual(23);
      return { x: point.x * frame.width + offset.dx, y: point.y * frame.height + offset.dy };
    });
    for (const [index, dot] of drawn.entries()) {
      for (const other of drawn.slice(index + 1)) {
        expect(Math.hypot(dot.x - other.x, dot.y - other.y)).toBeGreaterThanOrEqual(14);
      }
    }
  });

  it('counts agents as agents', () => {
    expect(
      placementSpreadText(
        summarizeSpread(spread([0.5, 0.5])),
        'effort',
        BOARD,
        () => 'Seat A',
        (count) => `${count} agents`,
      ),
    ).toBe('Effort: everyone at 50% (2).');
    expect(
      placementSpreadText(
        summarizeSpread(spread([0.1, 0.9])),
        'effort',
        BOARD,
        () => 'Seat A',
        (count) => `${count} agents`,
      ),
    ).toContain('across 2 agents');
  });
});
