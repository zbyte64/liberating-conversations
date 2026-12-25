import type { IssueRect, Rect } from './types';

export const round = (value: number): number => Math.round(value * 10) / 10;

export const toIssueRect = (rect: {
  left: number;
  top: number;
  width: number;
  height: number;
}): IssueRect => ({
  x: round(rect.left),
  y: round(rect.top),
  width: round(rect.width),
  height: round(rect.height),
});

export const toRect = (rect: Rect): IssueRect => ({
  x: round(rect.l),
  y: round(rect.t),
  width: round(rect.r - rect.l),
  height: round(rect.b - rect.t),
});

export const intersect = (a: Rect, b: Rect): Rect => ({
  l: Math.max(a.l, b.l),
  t: Math.max(a.t, b.t),
  r: Math.min(a.r, b.r),
  b: Math.min(a.b, b.b),
});

export const isEmptyRect = (rect: Rect): boolean =>
  rect.r - rect.l <= 0.5 || rect.b - rect.t <= 0.5;

/** A half-open vertical span [top, bottom). */
export type Span = [top: number, bottom: number];

/** Remove a blocker span from a set of vertical spans. */
export const subtractSpan = (spans: readonly Span[], cut: Span): Span[] => {
  const [cutTop, cutBottom] = cut;
  const next: Span[] = [];
  for (const [top, bottom] of spans) {
    if (cutBottom <= top || cutTop >= bottom) {
      next.push([top, bottom]);
      continue;
    }
    if (cutTop > top) next.push([top, cutTop]);
    if (cutBottom < bottom) next.push([cutBottom, bottom]);
  }
  return next;
};

/** Total length of a set of vertical spans. */
export const totalSpanLength = (spans: readonly Span[]): number =>
  spans.reduce((sum, [top, bottom]) => sum + Math.max(0, bottom - top), 0);

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

/** Two boxes overlap by more than `tolerance` px in both axes. */
export const boxesOverlapByMoreThan = (a: Box, b: Box, tolerance = 1): boolean =>
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > tolerance &&
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > tolerance;

/**
 * Whether a small target fails the 24px spacing exception against another target: their centres
 * are closer than 23.5px, or the first target's centre is within 11.5px of the other's box.
 */
export const spacingConflict = (rect: Box, other: Box): boolean => {
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const ocx = other.left + other.width / 2;
  const ocy = other.top + other.height / 2;
  if (Math.hypot(cx - ocx, cy - ocy) < 23.5) return true;
  const nearestX = Math.max(other.left, Math.min(cx, other.right));
  const nearestY = Math.max(other.top, Math.min(cy, other.bottom));
  return Math.hypot(cx - nearestX, cy - nearestY) < 11.5;
};
