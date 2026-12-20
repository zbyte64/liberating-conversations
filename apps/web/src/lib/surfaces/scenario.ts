import type { FlowView } from '@libcon/agent-peer';

import { clamp01 } from './board';
import { CARD_CENTRE, type BoardTemplate, type Place } from './template';

/** The four futures of the scenario matrix, by the standard plane quadrant zone ids. */
export type Quadrant = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

/** The four quadrants, in the order groups take them (catalog: "quadrants are assigned in group order"). */
export const SCENARIO_QUADRANTS: readonly Quadrant[] = [
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
];

const ORDER: readonly Quadrant[] = SCENARIO_QUADRANTS;

/** The standard plane's four quadrant boxes, in board fractions. */
const PLANE_QUADRANTS: Readonly<Record<Quadrant, Rect>> = {
  'top-left': { x: 0, y: 0, w: 0.5, h: 0.5 },
  'top-right': { x: 0.5, y: 0, w: 0.5, h: 0.5 },
  'bottom-left': { x: 0, y: 0.5, w: 0.5, h: 0.5 },
  'bottom-right': { x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
};

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

function quadrantRect(template: BoardTemplate, quadrant: Quadrant): Rect {
  const zone = template.zones.find((candidate) => candidate.id === quadrant);
  if (zone?.shape.kind !== 'rect') throw new Error(`no rectangle for quadrant ${quadrant}`);
  return zone.shape;
}

/**
 * Which quadrant each person writes in. Every human group takes the next quadrant in
 * `groups` order, wrapping after four; agent members do not hold a quadrant of their own.
 */
export function quadrantsOf(
  groups: readonly { readonly members: readonly string[] }[],
  isAgent: (peer: string) => boolean,
): Map<string, Quadrant> {
  const held = new Map<string, Quadrant>();
  let index = 0;
  for (const group of groups) {
    const humans = group.members.filter((peer) => !isAgent(peer));
    if (humans.length === 0) continue;
    const quadrant = ORDER[index % ORDER.length];
    index += 1;
    if (quadrant === undefined) continue;
    for (const peer of humans) held.set(peer, quadrant);
  }
  return held;
}

const within = (value: number, low: number, high: number): number =>
  Math.min(Math.max(value, low), high);

/**
 * A card's place kept inside its own future on a standard two-by-two plane (an SVG board): its
 * centre stays within the quadrant, and a card dragged across the centre lines lands at the
 * nearest edge of its own quadrant.
 */
export function clampToPlaneQuadrant(pos: Place, quadrant: Quadrant): Place {
  const rect = PLANE_QUADRANTS[quadrant];
  return {
    x: clamp01(within(pos.x, rect.x - CARD_CENTRE.x, rect.x + rect.w - CARD_CENTRE.x)),
    y: clamp01(within(pos.y, rect.y - CARD_CENTRE.y, rect.y + rect.h - CARD_CENTRE.y)),
  };
}

/**
 * A card's place (its top-left) moved so its centre stays inside `quadrant`, and inside the
 * board. A card dragged across the centre lines lands at the nearest edge of its own future.
 * The quadrant's top and bottom label bands (`cardInset`) are kept clear of the card's edges.
 */
export function clampToQuadrant(pos: Place, quadrant: Quadrant, template: BoardTemplate): Place {
  const rect = quadrantRect(template, quadrant);
  const zone = template.zones.find((candidate) => candidate.id === quadrant);
  const topInset = zone?.cardInset?.top ?? 0;
  const bottomInset = zone?.cardInset?.bottom ?? 0;
  const top = rect.y + topInset;
  const bottom =
    bottomInset > 0
      ? rect.y + rect.h - bottomInset - 2 * CARD_CENTRE.y
      : rect.y + rect.h - CARD_CENTRE.y;
  return {
    x: clamp01(within(pos.x, rect.x - CARD_CENTRE.x, rect.x + rect.w - CARD_CENTRE.x)),
    y: clamp01(within(pos.y, top, bottom)),
  };
}

interface Dot {
  readonly side?: unknown;
  readonly note?: unknown;
}

/** A votes rung's dots, the way the engine reads them (`votesOf`): a JSON array of dots. */
function dotsIn(text: string): Dot[] {
  try {
    const parsed = JSON.parse(text) as unknown;
    return Array.isArray(parsed) ? (parsed as Dot[]) : [];
  } catch {
    return [];
  }
}

/**
 * The cards of an earlier votes artifact ranked by their "yes" dots, most-dotted first. Ties
 * keep the order the cards were first dotted in. A card's title is its latest text across the
 * prior rungs, since a card carried forward keeps the text of the step it was last written in.
 */
export function rankedVoteTitles(
  priorRungs: FlowView['priorRungs'],
  dotsArtifactId: string,
): string[] {
  const dotted = priorRungs.findLast((rung) => rung.artifactId === dotsArtifactId);
  if (dotted === undefined) return [];
  const counts = new Map<string, number>();
  for (const entry of dotted.entries) {
    for (const dot of dotsIn(entry.text)) {
      if (dot.side !== 'yes' || typeof dot.note !== 'string') continue;
      counts.set(dot.note, (counts.get(dot.note) ?? 0) + 1);
    }
  }
  const textOf = new Map<string, string>();
  for (const rung of priorRungs) {
    for (const entry of rung.entries) {
      if (entry.noteId !== undefined) textOf.set(entry.noteId, entry.text);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([note]) => textOf.get(note))
    .filter((text): text is string => text !== undefined);
}

/**
 * The two axis titles of a scenario matrix: the two uncertainties with the most "yes" dots,
 * the most-dotted as the first axis and the next as the second. `dotsArtifactId` names the
 * votes artifact the plane layout's `axesFrom` points at.
 */
export function axisTitles(
  priorRungs: FlowView['priorRungs'],
  dotsArtifactId: string,
): Record<string, string> {
  const ranked = rankedVoteTitles(priorRungs, dotsArtifactId);
  const titles: Record<string, string> = {};
  const first = ranked[0];
  const second = ranked[1];
  if (first !== undefined) titles['x-title'] = first;
  if (second !== undefined) titles['y-title'] = second;
  return titles;
}
