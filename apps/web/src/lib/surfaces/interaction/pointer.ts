/**
 * Pure pointer geometry for the boards: where a press lands in a frame, and whether a press has
 * travelled far enough to be a drag. No DOM, so the node-environment vitest can pin the edges
 * (a frame not laid out yet, a press outside it, the drag threshold exactly met).
 */

/** A page position, in CSS pixels. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** A laid-out rectangle, in the shape `DOMRect` exposes. */
export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** A position as fractions of a frame, and whether the pointer was inside it. */
export interface FramePoint {
  /** The fractions from the frame's top-left, clamped to 0–1 so a place stays on the board. */
  readonly point: { readonly x: number; readonly y: number };
  /** True when the pointer was inside the frame (not merely clamped onto its edge). */
  readonly inside: boolean;
}

/**
 * A pointer position as fractions of a frame. `null` when the frame has no size yet, so a press
 * before layout never places a card at a made-up corner. `inside` is read before clamping.
 */
export function framePoint(rect: Rect, point: Point): FramePoint | null {
  if (rect.width <= 0 || rect.height <= 0) return null;
  const x = (point.x - rect.left) / rect.width;
  const y = (point.y - rect.top) / rect.height;
  return {
    point: { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) },
    inside: x >= 0 && x <= 1 && y >= 0 && y <= 1,
  };
}

/** Whether a mouse press has travelled the distance a drag needs (exactly the threshold counts). */
export function pastDistance(start: Point, current: Point, distance: number): boolean {
  if (distance <= 0) return true;
  return Math.hypot(current.x - start.x, current.y - start.y) >= distance;
}

/**
 * Whether a finger is still within the slop of a long-press hold. A finger that wanders past it
 * is scrolling, not pressing, so the pending drag is dropped.
 */
export function withinSlop(start: Point, current: Point, slop: number): boolean {
  return Math.hypot(current.x - start.x, current.y - start.y) <= slop;
}

/** A value clamped to the 0–1 board fraction the engine accepts. */
export function clampFraction(value: number): number {
  return Math.min(1, Math.max(0, value));
}
