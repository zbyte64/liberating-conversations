// Pure geometry and link rules for the network map (contract §6.2, Social Network Webbing).
// A person's `pos` is the centre of their chip as a fraction of the rings' square, so the same
// place means the same ring at every width. Chips are measured in pixels: a chip is a name, one
// line tall, and is never wider than its name needs (up to a cap). A crowded map narrows the cap
// before it lets two chips touch; the type never shrinks, a chip shows fewer letters instead.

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

/** What a chip is measured from: its height, and the width of a letter and of its side padding. */
export interface ChipType {
  readonly height: number;
  readonly charWidth: number;
  readonly padding: number;
}

/**
 * A chip on the map: 0.875rem semibold text, one line, 32px tall (a 44px touch target comes from
 * the chip's pseudo-element), 12px padding each side.
 */
export const MAP_CHIP: ChipType = { height: 32, charWidth: 7.5, padding: 24 };
/** A chip on a room step's small map: 0.75rem semibold text on a 24px pill, 4px each side. */
export const MINI_CHIP: ChipType = { height: 24, charWidth: 6.5, padding: 8 };

const CHIP_MIN_WIDTH = 64;
/**
 * The widest a chip may be, widest first. A crowded map tries narrower chips (fewer letters, the
 * whole name in the chip's tip) before it lets two chips touch.
 */
const CHIP_CAPS = [144, 112, 88, CHIP_MIN_WIDTH] as const;
/** The least clear space between two chips. */
const CHIP_GAP = 6;

/**
 * The least side a map's square needs for its people: about twice the area of a 112px chip and
 * its gap per person, so the chips sit clear of each other without narrowing far. A narrower
 * square (a phone) still places every chip clear, on narrower chips.
 */
export function squareFloor(count: number): number {
  return Math.ceil(Math.sqrt(count * 2 * (CHIP_CAPS[1] + CHIP_GAP) * (MAP_CHIP.height + CHIP_GAP)));
}

/** A chip sized to its name, within a readable range; a longer name ends in an ellipsis. */
export function chipBox(name: string, type: ChipType = MAP_CHIP, cap: number = CHIP_CAPS[0]): Box {
  const natural = Math.round(name.length * type.charWidth) + type.padding;
  return { width: Math.min(cap, Math.max(CHIP_MIN_WIDTH, natural)), height: type.height };
}

/** Ring radii as fractions of the square: Core inside `core`, Immediate between, Periphery outside. */
export const RING_RADIUS = { core: 0.18, immediate: 0.36 } as const;

/** Where a chip's tip opens (`.tip`'s `data-tip-side` and `data-tip-align`). */
export interface TipSide {
  readonly side: 'bottom' | undefined;
  readonly align: 'start' | 'end' | undefined;
}

/** What a node on the map carries: one person's chip. */
export type MapNodeData = {
  readonly kind: 'person';
  readonly name: string;
  readonly tip: TipSide;
  readonly colour: string;
  readonly ring: Ring;
  readonly own: boolean;
  readonly movable: boolean;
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

/**
 * Where a chip's tip (its whole name) opens so it stays on the map: below a chip in the top half,
 * above one in the lower half, and pinned to the chip's edge near the map's sides.
 */
export function tipSide(place: Place): TipSide {
  return {
    side: place.y < 0.5 ? 'bottom' : undefined,
    align: place.x < 0.3 ? 'start' : place.x > 0.7 ? 'end' : undefined,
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

/** Two rectangles are too close when their gap is under `gap` (the chip gap by default). */
function tooClose(a: Rect, b: Rect, gap: number = CHIP_GAP): boolean {
  return (
    a.x < b.x + b.width + gap &&
    b.x < a.x + a.width + gap &&
    a.y < b.y + b.height + gap &&
    b.y < a.y + a.height + gap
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

/** Where a chip went, and whether that spot is clear of every chip and label before it. */
interface Spot {
  readonly at: Place;
  readonly clear: boolean;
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
function firstClear(square: Square, target: Ring, box: Box, taken: readonly Rect[]): Spot {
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
        if (clearOf(square, at, box, taken)) return { at, clear: true };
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
        if (hits === 0) return { at: best, clear: true };
      }
    }
  }
  return { at: best, clear: false };
}

/**
 * The place nearest `at` where the chip is clear of `taken`: `at` itself when it is clear, so a
 * chosen place is kept exactly; else the nearest free grid spot on the same ring, so a chip moved
 * off a label or a neighbour keeps the ring it was put on (a small square's labels can fill a
 * ring's edge); else the nearest free grid spot anywhere.
 */
function nearestClear(square: Square, at: Place, box: Box, taken: readonly Rect[]): Spot {
  const start = topLeftOf(at, square, box);
  if (!taken.some((other) => tooClose(rectAt(start, box), other))) return { at, clear: true };
  const ring = ringOf(settle(at, square, box));
  let best: Place | undefined;
  let bestDistance = Infinity;
  let onRing: Place | undefined;
  let onRingDistance = Infinity;
  for (const top of gridRange(square.top, square.side - box.height)) {
    for (const left of gridRange(square.left, square.side - box.width)) {
      const distance = (left - start.x) ** 2 + (top - start.y) ** 2;
      // The nearest spot on the ring is never nearer than the nearest spot anywhere.
      if (distance >= onRingDistance) continue;
      const rect = rectAt({ x: left, y: top }, box);
      if (taken.some((other) => tooClose(rect, other))) continue;
      const place = placeOfTopLeft({ x: left, y: top }, square, box);
      if (distance < bestDistance) {
        best = place;
        bestDistance = distance;
      }
      if (distance < onRingDistance && ringOf(place) === ring) {
        onRing = place;
        onRingDistance = distance;
      }
    }
  }
  const found = onRing ?? best;
  return found === undefined
    ? { at: settle(at, square, box), clear: false }
    : { at: found, clear: true };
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
  return layOut(square, target, labels, placed, unplaced).spots;
}

/** `placePeople`, and whether every chip found a clear spot. */
function layOut(
  square: Square,
  target: Ring,
  labels: readonly Rect[],
  placed: readonly { readonly id: string; readonly box: Box; readonly at: Place }[],
  unplaced: readonly { readonly id: string; readonly box: Box }[],
): { readonly spots: Map<string, Place>; readonly clear: boolean } {
  const taken = [...labels];
  const spots = new Map<string, Place>();
  let clear = true;
  for (const { id, box, at } of placed) {
    const spot = nearestClear(square, at, box, taken);
    spots.set(id, spot.at);
    clear &&= spot.clear;
    taken.push(rectAt(topLeftOf(spot.at, square, box), box));
  }
  const widestFirst = [...unplaced].sort((a, b) => b.box.width - a.box.width);
  for (const { id, box } of widestFirst) {
    const spot = firstClear(square, target, box, taken);
    spots.set(id, spot.at);
    clear &&= spot.clear;
    taken.push(rectAt(topLeftOf(spot.at, square, box), box));
  }
  return { spots, clear };
}

/** A person to lay out: their id, name, and the place they have (if any). */
interface Seat {
  readonly id: string;
  readonly text: string;
  readonly at: Place | undefined;
}

/**
 * Every chip's box and place: at the widest cap where every chip is clear of the others and of
 * the labels. When even the narrowest chips crowd the square, the narrowest layout, which crowds
 * the fewest.
 */
function fitChips(
  square: Square,
  target: Ring,
  labels: readonly Rect[],
  seats: readonly Seat[],
  type: ChipType,
): { readonly boxes: Map<string, Box>; readonly spots: Map<string, Place> } {
  let fitted = { boxes: new Map<string, Box>(), spots: new Map<string, Place>() };
  for (const cap of CHIP_CAPS) {
    const boxes = new Map<string, Box>();
    const placed: { id: string; box: Box; at: Place }[] = [];
    const unplaced: { id: string; box: Box }[] = [];
    for (const { id, text, at } of seats) {
      const box = chipBox(text, type, cap);
      boxes.set(id, box);
      if (at === undefined) unplaced.push({ id, box });
      else placed.push({ id, box, at });
    }
    const { spots, clear } = layOut(square, target, labels, placed, unplaced);
    fitted = { boxes, spots };
    if (clear) break;
  }
  return fitted;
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

/**
 * The links whose both ends are live cards (ADR 0074 §2): a link whose end was torn off, or is
 * hidden from this reader, is skipped in surfaces, as in readable lines and exports. Works for
 * any relation; `endsOf` reads the link's two ends and `live` holds every live card's noteId.
 */
export function liveLinks<L>(
  links: readonly L[],
  endsOf: (link: L) => readonly [string, string],
  live: ReadonlySet<string>,
): L[] {
  return links.filter((link) => {
    const [a, b] = endsOf(link);
    return live.has(a) && live.has(b);
  });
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

/**
 * A relation label's box: 0.75rem text with 2px padding (`.svelte-flow__edge-label`), measured
 * wide so an estimate never undercounts a word.
 */
const LABEL_CHAR_WIDTH = 7;
const LABEL_HEIGHT = 20;
const LABEL_PADDING = 6;
/** The least clear space around a relation word. */
const LABEL_GAP = 2;

/**
 * The links whose relation word the map prints at the line's middle: only where the word is
 * clear of every chip, every ring label and every word printed before it. A crowded map prints
 * fewer words, never one over a name; the ledger names every link.
 */
export function clearRelationLabels(
  links: readonly (Link & { readonly noteId: string })[],
  chips: ReadonlyMap<string, Rect>,
  blocked: readonly Rect[],
  middle: (from: Rect, to: Rect) => Place,
): Set<string> {
  const taken = [...chips.values(), ...blocked];
  const shown = new Set<string>();
  for (const link of links) {
    const from = chips.get(link.a);
    const to = chips.get(link.b);
    if (from === undefined || to === undefined) continue;
    const centre = middle(from, to);
    const width = link.relation.length * LABEL_CHAR_WIDTH + LABEL_PADDING;
    const label: Rect = {
      x: centre.x - width / 2,
      y: centre.y - LABEL_HEIGHT / 2,
      width,
      height: LABEL_HEIGHT,
    };
    if (taken.some((other) => tooClose(label, other, LABEL_GAP))) continue;
    shown.add(link.noteId);
    taken.push(label);
  }
  return shown;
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
  const seats = people.map((person) => ({
    id: person.noteId,
    text: person.text,
    at: localPos.get(person.noteId) ?? person.pos,
  }));
  const labels = ringLabelRects(square);
  const { boxes, spots } = fitChips(square, bandOfStep(stepId), labels, seats, MAP_CHIP);
  return people.map((card) => ({
    card,
    box: boxes.get(card.noteId) ?? chipBox(card.text),
    place: spots.get(card.noteId) ?? { x: 0.5, y: 0.5 },
  }));
}

/**
 * The nominal square of the room step's small maps, in pixels. Each map box is about this wide
 * where the board allows (`.nm-mini-grid`), so a small map's chips scale by about one and their
 * 0.75rem names fit the pill.
 */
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
    const seats = nodes.map((person) => ({
      id: person.noteId,
      text: person.text,
      at: options.localPos.get(person.noteId) ?? person.pos,
    }));
    const { boxes, spots } = fitChips(square, bandOfStep(options.stepId), [], seats, MINI_CHIP);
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
