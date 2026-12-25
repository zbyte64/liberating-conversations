// Pure geometry and link rules for the network map (contract §6.2, Social Network Webbing).
// A person's `pos` is the centre of their chip as a fraction of the rings' square, so the same
// place means the same ring at every width. Chips are measured in pixels: a chip is a name, one
// line tall, and is never wider than its name needs (up to a cap).

export interface Place {
  readonly x: number;
  readonly y: number;
}

export type Ring = 'core' | 'immediate' | 'periphery';

/** The square the rings sit in, in pixels of the map box: its side and its offset in that box. */
export interface Square {
  readonly side: number;
  readonly left: number;
  readonly top: number;
}

/** A chip's size in pixels. */
export interface Box {
  readonly width: number;
  readonly height: number;
}

/** A chip's rectangle in map pixels. */
export interface Rect extends Box {
  readonly x: number;
  readonly y: number;
}

/** The largest square that fits a box, centred in it. */
export function squareIn(width: number, height: number): Square {
  const side = Math.max(0, Math.min(width, height));
  return { side, left: (width - side) / 2, top: (height - side) / 2 };
}

/** One line of text, 32px tall: a 44px touch target comes from the chip's pseudo-element. */
export const CHIP_HEIGHT = 32;
const CHIP_MIN_WIDTH = 64;
const CHIP_MAX_WIDTH = 144;
/** Width per character of 13px semibold text, and the chip's side padding (12px each side). */
const CHIP_CHAR_WIDTH = 7.5;
const CHIP_PADDING = 24;
/** The least clear space between two chips. */
const CHIP_GAP = 6;

/** A chip sized to its name, within a readable range; a longer name ends in an ellipsis. */
export function chipBox(name: string): Box {
  const natural = Math.round(name.length * CHIP_CHAR_WIDTH) + CHIP_PADDING;
  return {
    width: Math.min(CHIP_MAX_WIDTH, Math.max(CHIP_MIN_WIDTH, natural)),
    height: CHIP_HEIGHT,
  };
}

/** Ring radii as fractions of the square: Core inside `core`, Immediate between, Periphery outside. */
export const RING_RADIUS = { core: 0.18, immediate: 0.36 } as const;

/** What a node on the map carries: one person's chip. */
export type MapNodeData = {
  readonly kind: 'person';
  readonly name: string;
  readonly colour: string;
  readonly ring: Ring;
  readonly own: boolean;
  readonly movable: boolean;
  readonly nudge: (dx: number, dy: number) => void;
};

/** Relations drawn with an arrowhead (catalog §2.1: the direction is the meaning). */
const ARROWED: Record<string, true> = { influences: true, advises: true };
export const isArrowed = (relation: string): boolean => ARROWED[relation] === true;

/** A person's ring, from the distance of their place's centre from the centre of the square. */
export function ringOf(place: Place): Ring {
  const distance = Math.hypot(place.x - 0.5, place.y - 0.5);
  if (distance < RING_RADIUS.core) return 'core';
  if (distance < RING_RADIUS.immediate) return 'immediate';
  return 'periphery';
}

/** The ring a step puts unplaced people on: "Us at the core", "Who we know", "Who is missing". */
export function bandOfStep(stepId: string): Ring {
  return stepId === 'immediate' || stepId === 'periphery' ? stepId : 'core';
}

/**
 * The top-left of a chip, in map pixels, for its place (the centre). The chip is kept whole on
 * the square: a place at the edge sits flush with the edge.
 */
export function topLeftOf(place: Place, square: Square, box: Box): Place {
  return {
    x: clampTo(
      square.left + place.x * square.side - box.width / 2,
      square.left,
      square.left + square.side - box.width,
    ),
    y: clampTo(
      square.top + place.y * square.side - box.height / 2,
      square.top,
      square.top + square.side - box.height,
    ),
  };
}

/** The place a chip's top-left (after a drag) stands for; the inverse of `topLeftOf`. */
export function placeOfTopLeft(topLeft: Place, square: Square, box: Box): Place {
  if (square.side <= 0) return { x: 0.5, y: 0.5 };
  return {
    x: clampFraction((topLeft.x + box.width / 2 - square.left) / square.side),
    y: clampFraction((topLeft.y + box.height / 2 - square.top) / square.side),
  };
}

/** A chip's rectangle at a top-left. */
export function rectAt(topLeft: Place, box: Box): Rect {
  return { x: topLeft.x, y: topLeft.y, width: box.width, height: box.height };
}

/**
 * The three ring labels as boxes in the same px space as the chips, so a chip is never placed on
 * one. They sit where `.nm-label-*` puts them: Core just above its ring's top, Immediate just below
 * the immediate ring's bottom, Periphery at the top of the square. Immediate cannot sit beside its
 * ring: on a phone the square fills the board, so there is no room left of it.
 */
export function ringLabelRects(square: Square): Rect[] {
  const height = 20;
  const centre = square.left + square.side / 2;
  const labelled = (x: number, y: number, width: number): Rect => ({ x, y, width, height });
  return [
    labelled(centre - 26, square.top + square.side * 0.32 - 4 - height, 52),
    labelled(centre - 44, square.top + square.side * (0.5 + RING_RADIUS.immediate) + 4, 88),
    labelled(centre - 46, square.top, 92),
  ];
}

function clampTo(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function clampFraction(value: number): number {
  return Number.isFinite(value) ? clampTo(value, 0, 1) : 0;
}

/** Moves a place by a fraction step, kept on the square. */
export function nudged(place: Place, dx: number, dy: number): Place {
  return { x: clampFraction(place.x + dx), y: clampFraction(place.y + dy) };
}

/** Two rectangles are too close when their gap is under the chip gap. */
function tooClose(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width + CHIP_GAP &&
    b.x < a.x + a.width + CHIP_GAP &&
    a.y < b.y + b.height + CHIP_GAP &&
    b.y < a.y + a.height + CHIP_GAP
  );
}

const BAND_ORDER: readonly Ring[] = ['core', 'immediate', 'periphery'];
const BAND_SPAN: Record<Ring, readonly [number, number]> = {
  core: [0, RING_RADIUS.core],
  immediate: [RING_RADIUS.core, RING_RADIUS.immediate],
  periphery: [RING_RADIUS.immediate, 0.5],
};
const ANGLES = 16;
const GRID_STEP = 4;

/** The target band first, then the bands next to it: the outer one before the inner one. */
function bandsFrom(target: Ring): Ring[] {
  const at = (ring: Ring) => BAND_ORDER.indexOf(ring);
  return [...BAND_ORDER].sort(
    (a, b) => Math.abs(at(a) - at(target)) - Math.abs(at(b) - at(target)) || at(b) - at(a),
  );
}

/** Radii sampled in a band: its middle, then a quarter and three quarters across it. */
function radiiOf(ring: Ring): number[] {
  const [low, high] = BAND_SPAN[ring];
  const span = high - low;
  return [low + span / 2, low + span * 0.25, low + span * 0.75];
}

/** The place a chip's centre gets when it is put at `at`: after the drawn clamp to the square. */
function settle(at: Place, square: Square, box: Box): Place {
  return placeOfTopLeft(topLeftOf(at, square, box), square, box);
}

function clearOf(square: Square, at: Place, box: Box, taken: readonly Rect[]): boolean {
  const rect = rectAt(topLeftOf(at, square, box), box);
  return !taken.some((other) => tooClose(rect, other));
}

/** The grid positions from `low` to `low + span`, every grid step. */
function gridRange(low: number, span: number): number[] {
  const values: number[] = [];
  for (let value = low; value <= low + span; value += GRID_STEP) values.push(value);
  return values;
}

/**
 * A place for one chip: the first spot on the target band, at evenly spaced angles, that no taken
 * chip is too close to; then the next band; then the first free grid spot on the square. When
 * nothing is free (more chips than the square can hold), the grid spot that crowds the fewest
 * chips, so chips never stack on one spot.
 */
function firstClear(square: Square, target: Ring, box: Box, taken: readonly Rect[]): Place {
  for (const ring of bandsFrom(target)) {
    for (const radius of radiiOf(ring)) {
      for (let k = 0; k < ANGLES; k += 1) {
        const angle = -Math.PI / 2 + (2 * Math.PI * k) / ANGLES;
        const at = settle(
          { x: 0.5 + radius * Math.cos(angle), y: 0.5 + radius * Math.sin(angle) },
          square,
          box,
        );
        if (ringOf(at) !== ring) continue;
        if (clearOf(square, at, box, taken)) return at;
      }
    }
  }
  let best = settle({ x: 0.5, y: 0.5 }, square, box);
  let fewest = Infinity;
  for (const top of gridRange(square.top, square.side - box.height)) {
    for (const left of gridRange(square.left, square.side - box.width)) {
      const rect = rectAt({ x: left, y: top }, box);
      const hits = taken.filter((other) => tooClose(rect, other)).length;
      if (hits < fewest) {
        fewest = hits;
        best = placeOfTopLeft({ x: left, y: top }, square, box);
        if (hits === 0) return best;
      }
    }
  }
  return best;
}

/**
 * The place nearest `at` where the chip is clear of `taken`: `at` itself when it is clear, so a
 * chosen place is kept exactly; else the nearest free grid spot.
 */
function nearestClear(square: Square, at: Place, box: Box, taken: readonly Rect[]): Place {
  const start = topLeftOf(at, square, box);
  if (!taken.some((other) => tooClose(rectAt(start, box), other))) return at;
  let best: Place | undefined;
  let bestDistance = Infinity;
  for (const top of gridRange(square.top, square.side - box.height)) {
    for (const left of gridRange(square.left, square.side - box.width)) {
      const distance = (left - start.x) ** 2 + (top - start.y) ** 2;
      if (distance >= bestDistance) continue;
      const rect = rectAt({ x: left, y: top }, box);
      if (taken.some((other) => tooClose(rect, other))) continue;
      best = placeOfTopLeft({ x: left, y: top }, square, box);
      bestDistance = distance;
    }
  }
  return best ?? settle(at, square, box);
}

/**
 * Where every person's chip goes on the square, clear of the ring labels and of each other. A
 * person with a place keeps it unless something is in the way: then the nearest clear spot, so a
 * chosen place moves only as far as it must. People with no place yet go on the step's band,
 * widest chip first, so a long name finds a clear run and the small chips fill the gaps.
 */
export function placePeople(
  square: Square,
  target: Ring,
  labels: readonly Rect[],
  placed: readonly { readonly id: string; readonly box: Box; readonly at: Place }[],
  unplaced: readonly { readonly id: string; readonly box: Box }[],
): Map<string, Place> {
  const taken = [...labels];
  const spots = new Map<string, Place>();
  for (const { id, box, at } of placed) {
    const spot = nearestClear(square, at, box, taken);
    spots.set(id, spot);
    taken.push(rectAt(topLeftOf(spot, square, box), box));
  }
  const widestFirst = [...unplaced].sort((a, b) => b.box.width - a.box.width);
  for (const { id, box } of widestFirst) {
    const at = firstClear(square, target, box, taken);
    spots.set(id, at);
    taken.push(rectAt(topLeftOf(at, square, box), box));
  }
  return spots;
}

/** Pairs are unordered: a key that reads the same whichever way round the ends are given. */
export function pairKey(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

export interface Link {
  readonly a: string;
  readonly b: string;
  readonly relation: string;
}

/** The relations already drawn between two people, so a picker can leave them out. */
export function relationsBetween(
  links: readonly Link[],
  a: string,
  b: string,
): ReadonlySet<string> {
  const key = pairKey(a, b);
  return new Set(links.filter((link) => pairKey(link.a, link.b) === key).map((l) => l.relation));
}

/** A reference to one link card, with who wrote it, for the room's side-by-side maps. */
export interface MapLinkRef {
  readonly id: string;
  readonly owner: string;
}

/** One person's map in the room step: their group's people and the links they drew. */
export interface OwnerMap {
  readonly owner: string;
  /** The people on this map: the owner's group (or the owner alone when there is no group). */
  readonly members: readonly string[];
  /** The links this person drew (ids in `links` order). */
  readonly linkIds: readonly string[];
}

/**
 * Split the room's links into one small map per author: each map carries their group's people
 * and only the links they drew, so the maps sit side by side instead of piling every edge on
 * one picture. An owner with no group (a solo step) gets a map of just their own people.
 */
export function ownerMaps(
  owners: readonly string[],
  groups: readonly { readonly members: readonly string[] }[],
  links: readonly MapLinkRef[],
): OwnerMap[] {
  return owners.map((owner) => {
    const group = groups.find((candidate) => candidate.members.includes(owner));
    const members = group === undefined ? [owner] : [...group.members];
    return {
      owner,
      members,
      linkIds: links.filter((link) => link.owner === owner).map((link) => link.id),
    };
  });
}

export interface Triangle {
  readonly a: string;
  readonly b: string;
  /** The contact both people already know. */
  readonly via: string;
}

/**
 * The open triangles: two people with no link between them (of any relation) who share a
 * contact. Introducing them closes the triangle. One entry per pair, in `people` order.
 */
export function closingTriangles(people: readonly string[], links: readonly Link[]): Triangle[] {
  const linked = new Set(links.map((link) => pairKey(link.a, link.b)));
  const contacts = new Map<string, Set<string>>();
  for (const { a, b } of links) {
    contacts.set(a, (contacts.get(a) ?? new Set<string>()).add(b));
    contacts.set(b, (contacts.get(b) ?? new Set<string>()).add(a));
  }
  const triangles: Triangle[] = [];
  for (let i = 0; i < people.length; i += 1) {
    for (let j = i + 1; j < people.length; j += 1) {
      const a = people[i] as string;
      const b = people[j] as string;
      if (linked.has(pairKey(a, b))) continue;
      const via = people.find(
        (candidate) =>
          candidate !== a &&
          candidate !== b &&
          (contacts.get(a)?.has(candidate) ?? false) &&
          (contacts.get(b)?.has(candidate) ?? false),
      );
      if (via !== undefined) triangles.push({ a, b, via });
    }
  }
  return triangles;
}

/**
 * A link is new when it was born in the weave step or later (catalog §2.1: dashed). `steps` is
 * the structure's step ids in order; `weaveFrom` is the step the weave begins at.
 */
export function isNewLink(
  bornStepId: string,
  weaveFrom: string | undefined,
  steps: readonly string[],
): boolean {
  if (weaveFrom === undefined) return false;
  const start = steps.indexOf(weaveFrom);
  const born = steps.indexOf(bornStepId);
  return start >= 0 && born >= start;
}

/** A person's card on the network map: identity, name and their shared place (when placed). */
export interface NetworkPerson {
  readonly noteId: string;
  readonly text: string;
  readonly pos?: Place | undefined;
}

/** One person's chip as laid out on the map: their card, chip box and centre place. */
export interface PlacedChip<C extends NetworkPerson> {
  readonly card: C;
  readonly box: Box;
  readonly place: Place;
}

/**
 * Every person's chip and place on the square: a person with a place keeps it unless a label
 * or another chip is in the way, and an unplaced person goes on the step's band. `localPos`
 * holds my optimistic places until the room echoes them. The result stays in `people` order.
 */
export function placeChips<C extends NetworkPerson>(
  people: readonly C[],
  localPos: ReadonlyMap<string, Place>,
  stepId: string,
  square: Square,
): PlacedChip<C>[] {
  const known: { id: string; box: Box; at: Place }[] = [];
  const unplaced: { id: string; box: Box }[] = [];
  for (const person of people) {
    const box = chipBox(person.text);
    const at = localPos.get(person.noteId) ?? person.pos;
    if (at === undefined) unplaced.push({ id: person.noteId, box });
    else known.push({ id: person.noteId, box, at });
  }
  const spots = placePeople(square, bandOfStep(stepId), ringLabelRects(square), known, unplaced);
  return people.map((card) => ({
    card,
    box: chipBox(card.text),
    place: spots.get(card.noteId) ?? { x: 0.5, y: 0.5 },
  }));
}

/** The nominal square of the room step's small maps, in pixels (scaled to each map box). */
export const MINI_MAP_SIDE = 320;

/** The map link fields a small map reads. */
export interface MiniMapLink {
  readonly noteId: string;
  readonly owner: string;
  readonly a: string;
  readonly b: string;
  readonly relation: string;
}

/** One author's small map in the room step, laid out with the same ring rules as the big map. */
export interface MiniMap<C extends NetworkPerson> extends OwnerMap {
  readonly mapLinks: readonly MiniMapLink[];
  readonly nodes: readonly C[];
  readonly boxes: ReadonlyMap<string, Box>;
  readonly spots: ReadonlyMap<string, Place>;
  readonly square: Square;
  readonly ownerName: string;
}

/**
 * The room step's small maps: one per author who put a person on a map or drew a link. Each
 * map carries the owner's group's people and only their own links, placed with `placePeople`
 * on a nominal square so every map reads at the same scale before CSS scales it to its box.
 */
export function miniMaps<
  C extends NetworkPerson & { readonly owner: string; readonly ownerName: string },
>(options: {
  readonly people: readonly C[];
  readonly groups: readonly { readonly members: readonly string[] }[];
  readonly links: readonly MiniMapLink[];
  readonly mapOwners: readonly string[];
  readonly localPos: ReadonlyMap<string, Place>;
  readonly stepId: string;
  readonly roster: readonly { readonly peer: string; readonly name: string }[];
}): MiniMap<C>[] {
  const maps = ownerMaps(
    options.mapOwners,
    options.groups,
    options.links.map((link) => ({ id: link.noteId, owner: link.owner })),
  );
  const square: Square = { side: MINI_MAP_SIDE, left: 0, top: 0 };
  return maps.map((map) => {
    const linkIds = new Set(map.linkIds);
    const mapLinks = options.links.filter((link) => linkIds.has(link.noteId));
    const endpoints = new Set(mapLinks.flatMap((link) => [link.a, link.b]));
    const nodes = options.people.filter(
      (person) => map.members.includes(person.owner) || endpoints.has(person.noteId),
    );
    const boxes = new Map(nodes.map((person) => [person.noteId, chipBox(person.text)]));
    const known = nodes.flatMap((person) => {
      const at = options.localPos.get(person.noteId) ?? person.pos;
      const box = boxes.get(person.noteId);
      return at === undefined || box === undefined ? [] : [{ id: person.noteId, box, at }];
    });
    const placedIds = new Set(known.map((entry) => entry.id));
    const unplaced = nodes.flatMap((person) => {
      if (placedIds.has(person.noteId)) return [];
      const box = boxes.get(person.noteId);
      return box === undefined ? [] : [{ id: person.noteId, box }];
    });
    const spots = placePeople(square, bandOfStep(options.stepId), [], known, unplaced);
    const ownerName =
      nodes.find((person) => person.owner === map.owner)?.ownerName ??
      options.roster.find((member) => member.peer === map.owner)?.name ??
      'Someone';
    return { ...map, mapLinks, nodes, boxes, spots, square, ownerName };
  });
}

/** The artifact ids the network map's steps declare. */
export const PEOPLE_ARTIFACT = 'people';
export const ROLES_ARTIFACT = 'roles';
export const LINKS_ARTIFACT = 'links';
export const COMMITMENTS_ARTIFACT = 'commitments';
export const INTRODUCTIONS_ARTIFACT = 'introductions';
