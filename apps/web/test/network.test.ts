import { describe, expect, it } from 'vitest';
import {
  chipBox,
  clearRelationLabels,
  closingTriangles,
  isArrowed,
  isNewLink,
  liveLinks,
  miniMaps,
  ownerMaps,
  placeChips,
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

describe('network map layout', () => {
  const phone = { side: 224, left: 71, top: 0 };

  function person(noteId: string, text = noteId, owner = 'ada', pos?: { x: number; y: number }) {
    return {
      noteId,
      text,
      owner,
      ownerName: owner === 'ada' ? 'Ada' : 'Bo',
      ...(pos !== undefined ? { pos } : {}),
    };
  }

  it('places nothing for an empty map, and one unplaced person on the step band', () => {
    expect(placeChips([], new Map(), 'core', square)).toEqual([]);
    const chips = placeChips([person('a')], new Map(), 'periphery', phone);
    expect(chips).toHaveLength(1);
    expect(ringOf(chips[0]!.place)).toBe('periphery');
  });

  it('keeps a chosen place when it is clear and uses an optimistic place first', () => {
    const chosen = { x: 0.25, y: 0.25 };
    const local = new Map([['b', { x: 0.7, y: 0.7 }]]);
    const chips = placeChips(
      [person('a', 'Ada', 'ada', chosen), person('b', 'Bo', 'bo', { x: 0.2, y: 0.8 })],
      local,
      'core',
      square,
    );
    expect(chips[0]?.place).toEqual(chosen);
    expect(chips[1]?.place).toEqual({ x: 0.7, y: 0.7 });
  });

  it('keeps a crowded phone square with long names inside the square and clear of each other', () => {
    const names = ['Ben', 'Pat', 'Ana', 'Kim', 'Lee', 'Maximiliana Rodriguez-Smith'];
    const people = names.map((name, index) => person(`p${index}`, name));
    const chips = placeChips(people, new Map(), 'core', phone);
    const rects = chips.map(({ box, place }) => rectAt(topLeftOf(place, phone, box), box));
    for (const rect of rects) {
      expect(rect.x).toBeGreaterThanOrEqual(phone.left);
      expect(rect.y).toBeGreaterThanOrEqual(phone.top);
      expect(rect.x + rect.width).toBeLessThanOrEqual(phone.left + phone.side);
      expect(rect.y + rect.height).toBeLessThanOrEqual(phone.top + phone.side);
    }
    for (const [index, rect] of rects.entries()) {
      for (const other of rects.slice(index + 1)) expect(overlapping(rect, other)).toBe(false);
    }
  });

  it('keeps a chip dropped in a small square corner on the periphery when a label is in the way', () => {
    const small = { side: 190, left: 466, top: 0 };
    const box = chipBox('Ada');
    const corner = placeOfTopLeft({ x: 0, y: 14 }, small, box);
    const chips = placeChips(
      [person('a', 'Ada', 'ada', corner), person('g', 'Grace'), person('l', 'Linus')],
      new Map(),
      'core',
      small,
    );
    expect(ringOf(chips[0]!.place)).toBe('periphery');
  });

  it('narrows the chips of a crowded phone square of long names instead of overlapping them', () => {
    const square = { side: 340, left: 0, top: 0 };
    const people = Array.from({ length: 18 }, (_, index) =>
      person(`p${index}`, `Person ${index} — a long description of who they are to us`),
    );
    const chips = placeChips(people, new Map(), 'core', square);
    const rects = chips.map(({ box, place }) => rectAt(topLeftOf(place, square, box), box));
    for (const [index, rect] of rects.entries()) {
      for (const label of ringLabelRects(square)) expect(overlapping(rect, label)).toBe(false);
      for (const other of rects.slice(index + 1)) expect(overlapping(rect, other)).toBe(false);
    }
    const widest = Math.max(...chips.map(({ box }) => box.width));
    expect(widest).toBeLessThan(chipBox(people[0]!.text).width);
  });

  it('prints a relation word only where it is clear of the chips and of the words before it', () => {
    const chips = new Map<string, Rect>([
      ['a', { x: 0, y: 0, width: 80, height: 32 }],
      ['b', { x: 200, y: 0, width: 80, height: 32 }],
      ['c', { x: 0, y: 100, width: 80, height: 32 }],
    ]);
    const middle = (from: Rect, to: Rect) => ({
      x: (from.x + from.width / 2 + to.x + to.width / 2) / 2,
      y: (from.y + from.height / 2 + to.y + to.height / 2) / 2,
    });
    const shown = clearRelationLabels(
      [
        { noteId: 'ab', a: 'a', b: 'b', relation: 'knows' },
        { noteId: 'ba', a: 'b', b: 'a', relation: 'advises' },
        { noteId: 'ac', a: 'a', b: 'c', relation: 'knows' },
      ],
      chips,
      [{ x: 0, y: 56, width: 80, height: 20 }],
      middle,
    );
    // a–b's middle is clear; b–a's word would sit on it; a–c's middle is on a ring label.
    expect([...shown]).toEqual(['ab']);
  });

  it('drops links whose end card is torn off or not live', () => {
    const links = [
      { noteId: 'ab', a: 'a', b: 'b', relation: 'knows' },
      { noteId: 'ac', a: 'a', b: 'c', relation: 'advises' },
      { noteId: 'cd', a: 'c', b: 'd', relation: 'influences' },
    ];
    const live = new Set(['a', 'b', 'c']);
    expect(liveLinks(links, (link) => [link.a, link.b], live)).toEqual([
      { noteId: 'ab', a: 'a', b: 'b', relation: 'knows' },
      { noteId: 'ac', a: 'a', b: 'c', relation: 'advises' },
    ]);
    expect(liveLinks(links, (link) => [link.a, link.b], new Set(['a']))).toEqual([]);
  });

  it('places a full wall of people on a desktop square without losing any', () => {
    const desktop = { side: 700, left: 0, top: 0 };
    const people = Array.from({ length: 24 }, (_, index) => person(`p${index}`, `Person ${index}`));
    const chips = placeChips(people, new Map(), 'core', desktop);
    expect(chips).toHaveLength(24);
    expect(new Set(chips.map((chip) => chip.card.noteId)).size).toBe(24);
    for (const chip of chips) {
      expect(chip.place.x).toBeGreaterThanOrEqual(0);
      expect(chip.place.x).toBeLessThanOrEqual(1);
      expect(chip.place.y).toBeGreaterThanOrEqual(0);
      expect(chip.place.y).toBeLessThanOrEqual(1);
    }
  });

  it('builds no mini map for owners with no people or links', () => {
    expect(
      miniMaps({
        people: [],
        groups: [],
        links: [],
        mapOwners: [],
        localPos: new Map(),
        stepId: 'core',
        roster: [],
      }),
    ).toEqual([]);
  });

  it('splits the room step into small maps with scaled spots and the fallback owner name', () => {
    const maps = miniMaps({
      people: [
        person('a', 'Ada', 'ada', { x: 0.5, y: 0.5 }),
        person('b', 'Maximiliana Rodriguez-Smith', 'bo', { x: 0.2, y: 0.2 }),
      ],
      groups: [{ members: ['ada', 'bo'] }],
      links: [
        { noteId: 'l1', owner: 'ada', a: 'a', b: 'b', relation: 'knows' },
        { noteId: 'l2', owner: 'bo', a: 'a', b: 'b', relation: 'knows' },
      ],
      mapOwners: ['ada', 'bo', 'solo'],
      localPos: new Map(),
      stepId: 'core',
      roster: [{ peer: 'ada', name: 'Ada' }],
    });
    expect(maps).toHaveLength(3);
    expect(maps[0]?.mapLinks.map((link) => link.noteId)).toEqual(['l1']);
    expect(maps[1]?.mapLinks.map((link) => link.noteId)).toEqual(['l2']);
    expect(maps[0]?.square).toEqual({ side: 320, left: 0, top: 0 });
    expect(maps[0]?.ownerName).toBe('Ada');
    expect(maps[1]?.ownerName).toBe('Bo');
    expect(maps[2]?.ownerName).toBe('Someone');
    expect(maps[2]?.nodes).toEqual([]);
    for (const map of maps) {
      for (const place of map.spots.values()) {
        expect(place.x).toBeGreaterThanOrEqual(0);
        expect(place.x).toBeLessThanOrEqual(1);
      }
    }
  });
});
