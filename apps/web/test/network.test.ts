import { describe, expect, it } from 'vitest';
import {
  chipBox,
  closingTriangles,
  isArrowed,
  isNewLink,
  ownerMaps,
  placeOfTopLeft,
  placePeople,
  ringLabelRects,
  type Rect,
  rectAt,
  relationsBetween,
  ringOf,
  squareIn,
  topLeftOf,
} from '#lib/surfaces/network';

const square = { side: 300, left: 0, top: 0 };
const box = { width: 100, height: 32 };

function overlapping(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

describe('the network map helpers', () => {
  it('rings a place by its distance from the centre', () => {
    expect(ringOf({ x: 0.5, y: 0.5 })).toBe('core');
    expect(ringOf({ x: 0.5, y: 0.8 })).toBe('immediate');
    expect(ringOf({ x: 0.02, y: 0.02 })).toBe('periphery');
  });

  it('centres a chip on its place and reads the same place back', () => {
    const topLeft = topLeftOf({ x: 0.3, y: 0.6 }, square, box);
    expect(topLeft.x + box.width / 2).toBeCloseTo(0.3 * square.side);
    expect(topLeft.y + box.height / 2).toBeCloseTo(0.6 * square.side);
    const back = placeOfTopLeft(topLeft, square, box);
    expect(back.x).toBeCloseTo(0.3);
    expect(back.y).toBeCloseTo(0.6);
  });

  it('keeps a chip that is dragged past the map on the map', () => {
    expect(placeOfTopLeft({ x: 5000, y: -40 }, square, box)).toEqual({ x: 1, y: 0 });
  });

  it('puts the first unplaced person on the band the step asks for', () => {
    const spots = placePeople(square, 'periphery', [], [], [{ id: 'a', box }]);
    expect(ringOf(spots.get('a') ?? { x: 0.5, y: 0.5 })).toBe('periphery');
  });

  it('places unplaced people clear of each other and of the people already placed', () => {
    const names = [
      'Ada',
      'Grace',
      'Maria Gonzalez',
      'Ben',
      'Chidi Anagonye',
      'Sam',
      'Priya',
      'Lee',
      'Noor',
      'Tomas',
      'Esi Mensah',
      'Jo',
    ];
    const centre = { id: 'centre', box, at: { x: 0.5, y: 0.5 } };
    const unplaced = names.map((name, index) => ({ id: `p${index}`, box: chipBox(name) }));
    const spots = placePeople(square, 'core', [], [centre], unplaced);
    expect(spots.get('centre')).toEqual({ x: 0.5, y: 0.5 });
    const rects = [centre, ...unplaced].map(({ id, box: size }) =>
      rectAt(topLeftOf(spots.get(id) ?? { x: 0.5, y: 0.5 }, square, size), size),
    );
    for (const [index, rect] of rects.entries()) {
      for (const other of rects.slice(index + 1)) expect(overlapping(rect, other)).toBe(false);
    }
  });

  it('keeps a chosen place that is clear, and moves a chip that collides only as far as it must', () => {
    const at = { x: 0.2, y: 0.2 };
    const spots = placePeople(
      square,
      'core',
      [],
      [
        { id: 'a', box, at },
        { id: 'b', box, at },
      ],
      [],
    );
    expect(spots.get('a')).toEqual(at);
    const a = topLeftOf(at, square, box);
    const b = topLeftOf(spots.get('b') ?? at, square, box);
    expect(overlapping(rectAt(a, box), rectAt(b, box))).toBe(false);
    expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThan(2 * box.width);
  });

  it('keeps six people with one long name clear of each other and of the ring labels on a phone-sized square', () => {
    const phoneSquare = { side: 224, left: 71, top: 0 };
    const names = ['Ben', 'Pat', 'Ana', 'Kim', 'Lee', 'Maximiliana Rodriguez-Smith'];
    const unplaced = names.map((name, index) => ({ id: `p${index}`, box: chipBox(name) }));
    const labels = ringLabelRects(phoneSquare);
    const spots = placePeople(phoneSquare, 'core', labels, [], unplaced);
    const rects = unplaced.map(({ id, box: size }) =>
      rectAt(topLeftOf(spots.get(id) ?? { x: 0.5, y: 0.5 }, phoneSquare, size), size),
    );
    for (const [index, rect] of rects.entries()) {
      for (const label of labels) expect(overlapping(rect, label)).toBe(false);
      for (const other of rects.slice(index + 1)) expect(overlapping(rect, other)).toBe(false);
    }
  });

  // The boards a map sits in: a phone's board is as tall as it is wide (the rings' square fills
  // it); the desktop board is wider than the square, which sits centred in it.
  const boards = {
    'phone 360': { width: 336, height: 336 },
    'phone 390': { width: 366, height: 366 },
    'phone 412': { width: 388, height: 388 },
    desktop: { width: 786, height: 341 },
  } as const;
  const names = [
    'Ada',
    'Grace',
    'Maria Gonzalez',
    'Ben',
    'Chidi Anagonye',
    'Sam',
    'Priya',
    'Lee',
    'Noor',
    'Tomas',
    'Esi Mensah',
    'Jo',
    'Kim',
    'Pat',
    'Eli',
    'Omar',
    'Ana',
    'Dana',
    'Maya',
    'Linus',
  ];

  it.each(Object.entries(boards))(
    'keeps 2 to 20 people clear of each other and of the labels, and the labels on the board (%s)',
    (_, board) => {
      const square = squareIn(board.width, board.height);
      const labels = ringLabelRects(square);
      for (const rect of labels) {
        expect(rect.x).toBeGreaterThanOrEqual(0);
        expect(rect.y).toBeGreaterThanOrEqual(0);
        expect(rect.x + rect.width).toBeLessThanOrEqual(board.width);
        expect(rect.y + rect.height).toBeLessThanOrEqual(board.height);
      }
      for (let count = 2; count <= names.length; count += 1) {
        const people = names.slice(0, count).map((name, index) => ({
          id: `p${index}`,
          box: chipBox(name),
        }));
        // Half have a place, and several of those share one starting spot; the rest are new.
        const half = Math.floor(count / 2);
        const known = people.slice(0, half).map((p, index) => ({
          ...p,
          at: index % 2 === 0 ? { x: 0.5, y: 0.5 } : { x: 0.3, y: 0.7 },
        }));
        const spots = placePeople(square, 'immediate', labels, known, people.slice(half));
        const rects = people.map(({ id, box: size }) =>
          rectAt(topLeftOf(spots.get(id) ?? { x: 0.5, y: 0.5 }, square, size), size),
        );
        for (const [index, rect] of rects.entries()) {
          for (const label of labels) expect(overlapping(rect, label)).toBe(false);
          for (const other of rects.slice(index + 1)) {
            expect(overlapping(rect, other)).toBe(false);
          }
        }
      }
    },
  );

  it('finds the open triangles: unlinked people with a shared contact', () => {
    const people = ['a', 'b', 'c'];
    expect(
      closingTriangles(people, [
        { a: 'a', b: 'c', relation: 'knows' },
        { a: 'b', b: 'c', relation: 'advises' },
      ]),
    ).toEqual([{ a: 'a', b: 'b', via: 'c' }]);
  });

  it('closes a triangle once the pair is linked by any relation', () => {
    const people = ['a', 'b', 'c'];
    const links = [
      { a: 'a', b: 'c', relation: 'knows' },
      { a: 'b', b: 'c', relation: 'knows' },
      { a: 'b', b: 'a', relation: 'influences' },
    ];
    expect(closingTriangles(people, links)).toEqual([]);
  });

  it('finds no triangle among people with no shared contact', () => {
    expect(closingTriangles(['a', 'b'], [])).toEqual([]);
  });

  it('reads the relations between a pair whichever way round it is given', () => {
    const links = [{ a: 'a', b: 'b', relation: 'knows' }];
    expect([...relationsBetween(links, 'b', 'a')]).toEqual(['knows']);
    expect(relationsBetween(links, 'a', 'c').size).toBe(0);
  });

  it('draws only influences and advises with an arrowhead', () => {
    expect(isArrowed('influences')).toBe(true);
    expect(isArrowed('advises')).toBe(true);
    expect(isArrowed('knows')).toBe(false);
  });

  it('splits the room step into one map per author, each with their group people and own links', () => {
    const maps = ownerMaps(
      ['ada', 'grace', 'solo'],
      [{ members: ['ada', 'grace'] }],
      [
        { id: 'l1', owner: 'ada' },
        { id: 'l2', owner: 'grace' },
        { id: 'l3', owner: 'ada' },
      ],
    );
    expect(maps).toEqual([
      { owner: 'ada', members: ['ada', 'grace'], linkIds: ['l1', 'l3'] },
      { owner: 'grace', members: ['ada', 'grace'], linkIds: ['l2'] },
      { owner: 'solo', members: ['solo'], linkIds: [] },
    ]);
  });

  it('marks a link new from the weave step on, never before', () => {
    const steps = ['roles', 'core', 'weave', 'room'];
    expect(isNewLink('core', 'weave', steps)).toBe(false);
    expect(isNewLink('weave', 'weave', steps)).toBe(true);
    expect(isNewLink('room', 'weave', steps)).toBe(true);
    expect(isNewLink('room', undefined, steps)).toBe(false);
  });
});
