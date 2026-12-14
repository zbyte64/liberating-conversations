// Pure geometry and link rules for the network map (contract §6.2, Social Network Webbing).
// The map is a square world of MAP_SIZE units; a person's `pos` is a fraction of the square,
// so the same place means the same ring at every width.

import type { Drawing } from './template';

export interface Place {
  readonly x: number;
  readonly y: number;
}

export type Ring = 'core' | 'immediate' | 'periphery';

/** The map's world size, in the units Svelte Flow lays nodes out in. */
export const MAP_SIZE = 1000;
/** A person card's side, and a dot's (the narrow form), in map units. */
export const CARD_SIZE = 180;
export const DOT_SIZE = 60;

/** Ring radii as fractions of the map: Core inside `core`, Immediate between, Periphery outside. */
export const RING_RADIUS = { core: 0.18, immediate: 0.36 } as const;

/** Relations drawn with an arrowhead (catalog §2.1: the direction is the meaning). */
const ARROWED: Record<string, true> = { influences: true, advises: true };
export const isArrowed = (relation: string): boolean => ARROWED[relation] === true;

/** A person's ring, from the distance of their place from the centre. */
export function ringOf(place: Place): Ring {
  const distance = Math.hypot(place.x - 0.5, place.y - 0.5);
  if (distance < RING_RADIUS.core) return 'core';
  if (distance < RING_RADIUS.immediate) return 'immediate';
  return 'periphery';
}

/** The three rings as one drawing for `TemplateArt`: the periphery is the open ground outside. */
export const RING_DRAWING: Drawing = {
  id: 'network-rings',
  title: 'Core, immediate and periphery rings',
  aspect: 1,
  seed: 11,
  strokes: [
    { kind: 'ellipse', cx: 0.5, cy: 0.5, rx: RING_RADIUS.core, ry: RING_RADIUS.core },
    {
      kind: 'ellipse',
      cx: 0.5,
      cy: 0.5,
      rx: RING_RADIUS.immediate,
      ry: RING_RADIUS.immediate,
      dashed: true,
    },
  ],
};

/** What a node on the map carries: the rings backdrop, or a person (a card, or a dot when narrow). */
export type MapNodeData =
  | { readonly kind: 'rings' }
  | {
      readonly kind: 'person';
      readonly name: string;
      readonly colour: string;
      readonly ring: Ring;
      readonly compact: boolean;
      readonly own: boolean;
    };

/**
 * A card's top-left in map units for its place. The place maps onto the room the card has to
 * move in, so the place at 1 sits flush with the far edge.
 */
export function topLeftOf(place: Place, size: number): Place {
  const span = MAP_SIZE - size;
  return { x: clampFraction(place.x) * span, y: clampFraction(place.y) * span };
}

/** The place a card's top-left (after a drag) stands for; the inverse of `topLeftOf`. */
export function placeOfTopLeft(topLeft: Place, size: number): Place {
  const span = MAP_SIZE - size;
  return { x: clampFraction(topLeft.x / span), y: clampFraction(topLeft.y / span) };
}

function clampFraction(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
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
