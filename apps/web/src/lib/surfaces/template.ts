/**
 * Fixed drawings (catalog §2, "Fixed template"; VISUAL_LIBRARIES.md §4.6): pre-drawn diagrams
 * that cards are placed on, generated from a step's declared `layout` (`layout.ts`).
 *
 * A template is data, in fractions of the board, so the same placement means the same zone on
 * every peer and at every width. Where a card sits is the note's ordinary `pos`; which zones
 * it is in is derived here and never stored. The engine never learns about zones, and a move
 * is the same `moveNote` on a diagram as on a plain board.
 *
 * Pure: no DOM, no rough.js. The surface draws `strokes` with rough.js under a fixed seed, and
 * renders `zones` as invisible drop targets that light up when occupied.
 */

import { colorIndexOf, type InkMember } from './board';

/** A participant's ink: one of the six ink tokens, picked by their owner id (not the note pastels). */
export const inkOf = (owner: string, roster?: readonly InkMember[]): string =>
  `var(--color-ink-${(colorIndexOf(owner, roster) % 6) + 1})`;

/** A card's text cut for an undo label: the first 31 characters and an ellipsis. */
export const briefly = (text: string): string =>
  text.length > 32 ? `${text.slice(0, 31)}…` : text;

export type Place = { readonly x: number; readonly y: number };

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
    }
  /**
   * An L-shaped band around a corner of the board (`ox`, `oy`): every point whose larger
   * distance from the corner along either edge lies in [`r0`, `r1`). Nested bands tile the
   * board like the Agreement & Certainty matrix: simple at the corner, chaotic furthest out.
   */
  | {
      readonly kind: 'band';
      readonly ox: number;
      readonly oy: number;
      readonly r0: number;
      readonly r1: number;
    };

export interface TemplateZone {
  /** The id a definition's `surface.highlight` names (a zone id of the declared layout). */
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
  /**
   * How the name hangs from `labelAt`: centred (absent), or starting or ending there, for a name
   * set against the board's side edge. A `\n` in the label breaks it into lines going down.
   */
  readonly labelAnchor?: 'start' | 'end';
  /**
   * Which drop target wins where boxes overlap (higher wins). Absent: spots over regions.
   * Nested bands give the inner band the higher layer, so its box wins over the outer one's.
   */
  readonly layer?: number;
  /**
   * The drawing writes this zone's title at its top or bottom edge (`labelAt`). A card keeps
   * clear of the title: below it in a zone at the top, above it in a zone at the bottom.
   */
  readonly labelClear?: boolean;
  /**
   * Room a card keeps from the zone's edges, in board fractions: the top edge of the card
   * stays this far below the zone's top, and the bottom edge this far above its bottom. Used
   * where axis titles and group names share the matrix with its cards.
   */
  readonly cardInset?: {
    readonly top?: number;
    readonly bottom?: number;
  };
}

/**
 * A word written on the drawing. `slot` names text the surface supplies at run time (the
 * scenario matrix's axes come from the room's dots); `text` is shown until it does.
 */
export interface TemplateText {
  readonly text: string;
  readonly at: Place;
  /** Degrees clockwise, about `at`. */
  readonly rotate?: number;
  readonly anchor?: 'start' | 'middle' | 'end';
  readonly size?: 'large' | 'small';
  readonly slot?: string;
  /** Wrap the text into lines no wider than this many view-box units (0–1000 across). */
  readonly wrap?: number;
}

/** A stroke rough.js draws: a smooth curve through points, a line, or an ellipse. Board fractions. */
export type TemplateStroke =
  | { readonly kind: 'curve'; readonly points: readonly Place[] }
  | { readonly kind: 'line'; readonly from: Place; readonly to: Place; readonly dashed?: boolean }
  | {
      readonly kind: 'ellipse';
      readonly cx: number;
      readonly cy: number;
      readonly rx: number;
      readonly ry: number;
      readonly dashed?: boolean;
    };

/** What `TemplateArt` draws: the hand-drawn strokes and the words written on them. */
export interface Drawing {
  readonly id: string;
  /** The diagram's accessible name. */
  readonly title: string;
  /** Width over height: the board keeps it, so fractions mean the same shape everywhere. */
  readonly aspect: number;
  /** rough.js seed: every peer draws the same wobble. */
  readonly seed: number;
  readonly strokes: readonly TemplateStroke[];
  readonly texts?: readonly TemplateText[];
}

/** A diagram cards are placed on (`template-board`). */
export interface BoardTemplate extends Drawing {
  readonly zones: readonly TemplateZone[];
}

/**
 * The centre of a card relative to its place (its top-left), in board fractions. A card on a
 * diagram is 15% of the board wide, or 8rem on a board too narrow for that to be readable
 * (`.note-board.diagram .sticky-note.placed` in surfaces-core.css), and about as tall as two
 * lines of text, so its centre is this far in from its corner on a readable board.
 */
export const CARD_CENTRE: Place = { x: 0.075, y: 0.07 };

/** How close to a shared edge a card's centre may sit and still count for the region next door. */
export const STRADDLE = 0.03;

/** How far a card's edge keeps from a zone title's baseline, in board fractions (a title is ~26 of 1000 units tall). */
const TITLE_GAP = 0.05;

/**
 * The card position (its top-left) that keeps the card's centre inside the zone's box, clear of
 * its edges by more than `STRADDLE`, so a card belongs to this zone alone and not its neighbours.
 */
export function clampToZone(pos: Place, zone: TemplateZone): Place {
  const box = zoneBox(zone.shape);
  const inset = 2 * STRADDLE;
  const left = box.left / 100 + inset - CARD_CENTRE.x;
  const right = (box.left + box.width) / 100 - inset - CARD_CENTRE.x;
  let top = box.top / 100 + inset - CARD_CENTRE.y;
  let bottom = (box.top + box.height) / 100 - inset - CARD_CENTRE.y;
  if (zone.labelClear === true) {
    if (zone.labelAt.y < 0.5) top = Math.max(top, zone.labelAt.y + TITLE_GAP);
    else bottom = Math.min(bottom, zone.labelAt.y - TITLE_GAP - 2 * CARD_CENTRE.y);
  }
  // A card's own edges keep out of a reserved band: its top-left sits below the top inset,
  // and its bottom edge (two `CARD_CENTRE.y` below the top) above the bottom inset.
  if (zone.cardInset?.top !== undefined) {
    top = Math.max(top, box.top / 100 + zone.cardInset.top);
  }
  if (zone.cardInset?.bottom !== undefined) {
    bottom = Math.min(
      bottom,
      (box.top + box.height) / 100 - zone.cardInset.bottom - 2 * CARD_CENTRE.y,
    );
  }
  return {
    x: Math.min(1, Math.max(0, Math.min(Math.max(pos.x, left), right))),
    y: Math.min(1, Math.max(0, Math.min(Math.max(pos.y, top), bottom))),
  };
}

/**
 * The card position kept clear of the title of the `labelClear` zone its centre is in, so a
 * card never covers a quadrant's name. `pos` is returned as it is where no zone has a title.
 */
export function clearOfTitles(template: BoardTemplate, pos: Place): Place {
  const centre = { x: pos.x + CARD_CENTRE.x, y: pos.y + CARD_CENTRE.y };
  const zone = template.zones.find(
    (candidate) => candidate.labelClear === true && boxHolds(candidate.shape, centre),
  );
  return zone ? clampToZone(pos, zone) : pos;
}

function boxHolds(shape: ZoneShape, point: Place): boolean {
  const box = zoneBox(shape);
  return (
    point.x * 100 >= box.left &&
    point.x * 100 <= box.left + box.width &&
    point.y * 100 >= box.top &&
    point.y * 100 <= box.top + box.height
  );
}

/**
 * The spot inside a zone furthest from the cards already placed there (the first candidate on
 * a tie). Candidates are a 4×4 grid over the zone, each clamped into it.
 */
export function freeSpot(zone: TemplateZone, taken: readonly Place[]): Place {
  const box = zoneBox(zone.shape);
  let best = clampToZone(
    { x: box.left / 100 - CARD_CENTRE.x, y: box.top / 100 - CARD_CENTRE.y },
    zone,
  );
  let bestGap = -1;
  for (let row = 1; row <= 4; row += 1) {
    for (let column = 1; column <= 4; column += 1) {
      const spot = clampToZone(
        {
          x: (box.left + (box.width * column) / 5) / 100 - CARD_CENTRE.x,
          y: (box.top + (box.height * row) / 5) / 100 - CARD_CENTRE.y,
        },
        zone,
      );
      const gap = taken.reduce(
        (nearest, other) => Math.min(nearest, Math.hypot(other.x - spot.x, other.y - spot.y)),
        Number.POSITIVE_INFINITY,
      );
      if (gap > bestGap) {
        best = spot;
        bestGap = gap;
      }
    }
  }
  return best;
}

/** Distance from a point to a zone (0 inside), in board fractions. */
function distanceTo(shape: ZoneShape, point: Place): number {
  if (shape.kind === 'rect') {
    const dx = Math.max(shape.x - point.x, 0, point.x - (shape.x + shape.w));
    const dy = Math.max(shape.y - point.y, 0, point.y - (shape.y + shape.h));
    return Math.hypot(dx, dy);
  }
  if (shape.kind === 'band') {
    const reach = Math.max(Math.abs(point.x - shape.ox), Math.abs(point.y - shape.oy));
    return Math.max(shape.r0 - reach, 0, reach - shape.r1);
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

// Card drawings are generated from a step's declared `layout` (`layout.ts`).

// ------------------------------------------------------------------ axes

/**
 * One axis a person places themself on (`axis-board`): a straight line from `from` (value 0)
 * to `to` (value 1), horizontal or vertical so dnd-kit's axis-locking modifier keeps a drag
 * on it.
 */
export interface TemplateAxis {
  /** The id a `position` artifact's `axes` names (a spectrum or radial layout axis id). */
  readonly id: string;
  readonly label: string;
  readonly from: Place;
  readonly to: Place;
}

/** A diagram people place themselves on (`axis-board`): a spectrum line, the STAR compass. */
export interface AxisTemplate extends Drawing {
  readonly axes: readonly TemplateAxis[];
}

/** Which way an axis runs on the board, for the drag modifier. */
export function axisDirection(axis: TemplateAxis): 'horizontal' | 'vertical' {
  return axis.from.y === axis.to.y ? 'horizontal' : 'vertical';
}

/** The point on the board a value sits at. */
export function axisPoint(axis: TemplateAxis, value: number): Place {
  return {
    x: axis.from.x + (axis.to.x - axis.from.x) * value,
    y: axis.from.y + (axis.to.y - axis.from.y) * value,
  };
}

/** The value (0–1) a board point stands for on an axis: its projection, clamped to the axis. */
export function axisValue(axis: TemplateAxis, point: Place): number {
  const dx = axis.to.x - axis.from.x;
  const dy = axis.to.y - axis.from.y;
  const along = ((point.x - axis.from.x) * dx + (point.y - axis.from.y) * dy) / (dx * dx + dy * dy);
  return Math.min(1, Math.max(0, along));
}

// Axis drawings are generated from a step's declared `layout` (`layout.ts`).

// ------------------------------------------------------------------ labels and attachments

/**
 * Break a label into lines that fit `maxWidth` view-box units at `fontSize` units, keeping
 * whole words. The width estimate counts uppercase letters and tracking (about 0.68em a
 * character), deliberately generous so a line never runs past the box on a phone where the
 * label is scaled up to stay readable.
 */
export function wrapLabel(text: string, maxWidth: number, fontSize: number): string[] {
  const charWidth = fontSize * 0.68;
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    const words = paragraph.split(/\s+/).filter((word) => word !== '');
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let line = '';
    for (const word of words) {
      const candidate = line === '' ? word : `${line} ${word}`;
      if (line !== '' && candidate.length * charWidth > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    if (line !== '') lines.push(line);
  }
  return lines.length > 0 ? lines : [''];
}

/** One declaration a surface reads to hang notes on another artifact's cards. */
export interface AttachmentDeclaration {
  /** The notes artifact the new note is written into (`first-steps`, `actions`, ...). */
  readonly notesId: string;
  /** The artifact whose cards a note hangs on (`attachTo`: `strategies`, `activities`, ...). */
  readonly targetId: string;
  /** The label the structure gives the hanging note ("First step", "Current approach"). */
  readonly label: string;
}

/**
 * The step's hanging-notes artifact and the artifact whose cards it hangs on. The engine's
 * `ArtifactView` carries `attachTo` on the **notes** declaration (the first-steps artifact),
 * naming the target; the target itself has no `attachTo`, so reading the first declaration
 * with one must never be mistaken for the target's id.
 */
export function attachmentOf(
  artifacts: readonly {
    readonly artifactId: string;
    readonly kind: string;
    readonly label?: string;
    readonly declarationLabel?: string;
    readonly attachTo?: string;
  }[],
): AttachmentDeclaration | undefined {
  const declaration = artifacts.find(
    (artifact) => artifact.kind === 'notes' && artifact.attachTo !== undefined,
  );
  if (declaration?.attachTo === undefined) return undefined;
  return {
    notesId: declaration.artifactId,
    targetId: declaration.attachTo,
    label: declaration.declarationLabel ?? declaration.label ?? declaration.artifactId,
  };
}

/** A zone's bounding box as CSS percentages, for the drop-target element laid over it. */
export function zoneBox(shape: ZoneShape): {
  left: number;
  top: number;
  width: number;
  height: number;
} {
  switch (shape.kind) {
    case 'rect':
      return {
        left: shape.x * 100,
        top: shape.y * 100,
        width: shape.w * 100,
        height: shape.h * 100,
      };
    case 'ellipse':
      return {
        left: (shape.cx - shape.rx) * 100,
        top: (shape.cy - shape.ry) * 100,
        width: shape.rx * 200,
        height: shape.ry * 200,
      };
    case 'band': {
      // The square out to the band's outer edge, clipped to the board: nested bands overlap,
      // and the inner band's higher `layer` wins where they do.
      const left = Math.max(0, shape.ox - shape.r1);
      const top = Math.max(0, shape.oy - shape.r1);
      const right = Math.min(1, shape.ox + shape.r1);
      const bottom = Math.min(1, shape.oy + shape.r1);
      return {
        left: left * 100,
        top: top * 100,
        width: (right - left) * 100,
        height: (bottom - top) * 100,
      };
    }
  }
}
