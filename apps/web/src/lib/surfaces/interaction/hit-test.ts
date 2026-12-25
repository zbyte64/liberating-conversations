/**
 * Hit-testing a board's own geometry (axis paths and zones) behind the sandboxed board frame.
 * Every surface maps a pointer or a card's place through the same `SvgBoardApi`, so the null
 * guards and the spot-over-region preference live here rather than in each board.
 */
import type { BoardPoint, SvgBoardApi } from '../svg-board';
import { framePoint, type FramePoint } from './pointer';

/** The frame-relative fraction under a pointer event, or null before the frame is laid out. */
export function pointerInFrame(
  event: { readonly clientX: number; readonly clientY: number },
  frame: Element,
): FramePoint | null {
  return framePoint(frame.getBoundingClientRect(), { x: event.clientX, y: event.clientY });
}

/** The axis value (0–1) nearest a pointer event, or undefined when the board has no such axis. */
export function axisValueAtPointer(
  svg: SvgBoardApi | null,
  axisId: string,
  event: { readonly clientX: number; readonly clientY: number },
): number | undefined {
  const value = svg?.axisValueAt(axisId, event.clientX, event.clientY) ?? null;
  return value === null ? undefined : value;
}

/** The board point (fractions) a value sits at on an axis, or null before the frame loads. */
export function axisPointAtValue(
  svg: SvgBoardApi | null,
  axisId: string,
  value: number,
): BoardPoint | null {
  return svg?.axisPointAt(axisId, value) ?? null;
}

/** The zone ids under a board point, or an empty list before the frame loads. */
export function zonesAtPoint(svg: SvgBoardApi | null, point: BoardPoint): string[] {
  return svg?.zonesAtPlace(point) ?? [];
}

/**
 * The zone under a board point. `preferSpot` picks a zone the board marks as a spot (a small
 * named circle) before a surrounding region, as an Ecocycle trap does; otherwise the first
 * hit wins and the caller filters by the step's declared zones.
 */
export function zoneAtPoint(
  svg: SvgBoardApi | null,
  point: BoardPoint,
  preferSpot = false,
): string | undefined {
  const hits = zonesAtPoint(svg, point);
  if (preferSpot) {
    const spot = hits.find((id) => svg?.zoneRole(id) === 'spot');
    if (spot !== undefined) return spot;
  }
  return hits[0];
}

/** The centre of a zone as a board point, or null when the markup has no such zone. */
export function zoneCentre(svg: SvgBoardApi | null, zoneId: string): BoardPoint | null {
  return svg?.zoneCentre(zoneId) ?? null;
}
