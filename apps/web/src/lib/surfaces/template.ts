/**
 * Fixed templates (catalog §2, "Fixed template"; VISUAL_LIBRARIES.md §4.6): pre-drawn diagrams
 * that cards are placed on.
 *
 * A template is data, in fractions of the board, so the same placement means the same zone on
 * every peer and at every width. Where a card sits is the note's ordinary `pos`; which zones
 * it is in is derived here and never stored. The engine never learns about zones, and a move
 * is the same `moveNote` on a diagram as on a plain board.
 *
 * Pure: no DOM, no rough.js. The surface draws `strokes` with rough.js under a fixed seed, and
 * renders `zones` as invisible drop targets that light up when occupied.
 */

type Place = { readonly x: number; readonly y: number };

/** A zone's outline, in fractions of the board. */
export type ZoneShape =
  | {
      readonly kind: 'rect';
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
    }
  | {
      readonly kind: 'ellipse';
      readonly cx: number;
      readonly cy: number;
      readonly rx: number;
      readonly ry: number;
    };

export interface TemplateZone {
  /** The id a definition's `surface.highlight` names (`BOARD_TEMPLATES` in the structures package). */
  readonly id: string;
  readonly label: string;
  /**
   * `region` zones tile the diagram: a card near the edge two regions share sits in both (it
   * straddles, which is the unresolved case). A `spot` is an extra area laid over the regions,
   * such as a trap: a card is in it only when its centre is inside.
   */
  readonly role: 'region' | 'spot';
  readonly shape: ZoneShape;
  /** Where the zone's name is written, fractions of the board. */
  readonly labelAt: Place;
}

/** A stroke rough.js draws: a smooth curve through points, or an ellipse. Board fractions. */
export type TemplateStroke =
  | { readonly kind: 'curve'; readonly points: readonly Place[] }
  | {
      readonly kind: 'ellipse';
      readonly cx: number;
      readonly cy: number;
      readonly rx: number;
      readonly ry: number;
      readonly dashed?: boolean;
    };

export interface BoardTemplate {
  readonly id: string;
  /** The diagram's accessible name. */
  readonly title: string;
  /** Width over height: the board keeps it, so fractions mean the same shape everywhere. */
  readonly aspect: number;
  /** rough.js seed: every peer draws the same wobble. */
  readonly seed: number;
  readonly strokes: readonly TemplateStroke[];
  readonly zones: readonly TemplateZone[];
}

/**
 * The centre of a card relative to its place (its top-left), in board fractions. A card on a
 * diagram is 15% of the board wide (`.note-board.diagram .sticky` in app.css) and about as tall
 * as two lines of text, so its centre is this far in from its corner at any board size.
 */
export const CARD_CENTRE: Place = { x: 0.075, y: 0.07 };

/** How close to a shared edge a card's centre may sit and still count for the region next door. */
export const STRADDLE = 0.03;

/** Distance from a point to a zone (0 inside), in board fractions. */
function distanceTo(shape: ZoneShape, point: Place): number {
  if (shape.kind === 'rect') {
    const dx = Math.max(shape.x - point.x, 0, point.x - (shape.x + shape.w));
    const dy = Math.max(shape.y - point.y, 0, point.y - (shape.y + shape.h));
    return Math.hypot(dx, dy);
  }
  const nx = (point.x - shape.cx) / shape.rx;
  const ny = (point.y - shape.cy) / shape.ry;
  return Math.hypot(nx, ny) <= 1 ? 0 : Number.POSITIVE_INFINITY;
}

/** The zones a point is in: the region(s) it sits in or straddles, and any spot over it. */
export function zonesAt(template: BoardTemplate, point: Place): string[] {
  return template.zones
    .filter((zone) =>
      zone.role === 'region'
        ? distanceTo(zone.shape, point) <= STRADDLE
        : distanceTo(zone.shape, point) === 0,
    )
    .map((zone) => zone.id);
}

/** The zones a card placed at `pos` (its top-left) is in, judged by its centre. */
export function cardZones(template: BoardTemplate, pos: Place): string[] {
  return zonesAt(template, { x: pos.x + CARD_CENTRE.x, y: pos.y + CARD_CENTRE.y });
}

/** Every zone at least one of these placed cards sits in. */
export function occupiedZones(template: BoardTemplate, places: readonly Place[]): Set<string> {
  const occupied = new Set<string>();
  for (const place of places) {
    for (const zone of cardZones(template, place)) occupied.add(zone);
  }
  return occupied;
}

/**
 * The Ecocycle's infinity loop: a lemniscate of Bernoulli through the board's centre, widened
 * vertically so the two loops have room for cards. Its rightmost turn is the rigidity trap
 * (maturity into creative destruction), its leftmost the scarcity trap (renewal into birth).
 */
function lemniscate(steps: number): Place[] {
  const points: Place[] = [];
  for (let index = 0; index <= steps; index += 1) {
    const t = (index / steps) * Math.PI * 2;
    const denominator = 1 + Math.sin(t) ** 2;
    points.push({
      x: 0.5 + (0.44 * Math.cos(t)) / denominator,
      y: 0.5 + (1.15 * Math.sin(t) * Math.cos(t)) / denominator,
    });
  }
  return points;
}

/**
 * Ecocycle Planning's diagram. The front loop rises from birth (bottom left) through the
 * crossing to maturity (top right); the back loop falls through creative destruction (bottom
 * right) and climbs back through the crossing to renewal (top left).
 */
export const ECOCYCLE: BoardTemplate = {
  id: 'ecocycle',
  title: 'The Ecocycle: birth, maturity, creative destruction and renewal',
  aspect: 8 / 5,
  seed: 31,
  strokes: [
    { kind: 'curve', points: lemniscate(48) },
    { kind: 'ellipse', cx: 0.915, cy: 0.5, rx: 0.075, ry: 0.2, dashed: true },
    { kind: 'ellipse', cx: 0.085, cy: 0.5, rx: 0.075, ry: 0.2, dashed: true },
  ],
  zones: [
    {
      id: 'renewal',
      label: 'Renewal',
      role: 'region',
      shape: { kind: 'rect', x: 0, y: 0, w: 0.5, h: 0.5 },
      labelAt: { x: 0.25, y: 0.06 },
    },
    {
      id: 'maturity',
      label: 'Maturity',
      role: 'region',
      shape: { kind: 'rect', x: 0.5, y: 0, w: 0.5, h: 0.5 },
      labelAt: { x: 0.75, y: 0.06 },
    },
    {
      id: 'creative-destruction',
      label: 'Creative destruction',
      role: 'region',
      shape: { kind: 'rect', x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
      labelAt: { x: 0.75, y: 0.96 },
    },
    {
      id: 'birth',
      label: 'Birth',
      role: 'region',
      shape: { kind: 'rect', x: 0, y: 0.5, w: 0.5, h: 0.5 },
      labelAt: { x: 0.25, y: 0.96 },
    },
    {
      id: 'rigidity-trap',
      label: 'Rigidity trap',
      role: 'spot',
      shape: { kind: 'ellipse', cx: 0.915, cy: 0.5, rx: 0.075, ry: 0.2 },
      labelAt: { x: 0.915, y: 0.27 },
    },
    {
      id: 'scarcity-trap',
      label: 'Scarcity trap',
      role: 'spot',
      shape: { kind: 'ellipse', cx: 0.085, cy: 0.5, rx: 0.075, ry: 0.2 },
      labelAt: { x: 0.085, y: 0.27 },
    },
  ],
};

/** Every template this build draws, by the id a definition's `surface.template` names. */
export const TEMPLATES: Readonly<Record<string, BoardTemplate>> = { ecocycle: ECOCYCLE };

/** A zone's bounding box as CSS percentages, for the drop-target element laid over it. */
export function zoneBox(shape: ZoneShape): {
  left: number;
  top: number;
  width: number;
  height: number;
} {
  return shape.kind === 'rect'
    ? { left: shape.x * 100, top: shape.y * 100, width: shape.w * 100, height: shape.h * 100 }
    : {
        left: (shape.cx - shape.rx) * 100,
        top: (shape.cy - shape.ry) * 100,
        width: shape.rx * 200,
        height: shape.ry * 200,
      };
}
