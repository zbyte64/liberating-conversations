import { InvariantError } from './case';
import { personaLabelOf } from './personas';
import type { VisualCheck, VisualIssue } from './probes/types';
import type { CardInfo, MarkerObservation, NoteCheck } from './types';
import type { Run } from './walk';

/** Record a note-invariant failure (or throw outside a collecting structure sweep). */
export function noteFailure(
  run: Run,
  check: NoteCheck,
  at: string,
  who: number | null,
  message: string,
  markerText?: string,
  context?: { readonly from?: MarkerObservation | null; readonly to?: CardInfo | null },
): void {
  const from = context?.from ?? null;
  const to = context?.to ?? null;
  run.failures.push({
    at,
    check,
    who,
    message,
    fromSurface: from?.surface ?? null,
    toSurface: to?.surface ?? null,
    fromContext: from?.context ?? null,
    toContext: to?.context ?? null,
    dw: from !== null && to !== null ? to.width - from.width : null,
    dh: from !== null && to !== null ? to.height - from.height : null,
    page: personaLabelOf(run.seats, who),
  });
  if (run.structureId !== undefined) {
    if (
      markerText !== undefined &&
      (check === 'size-own' ||
        check === 'size-others' ||
        check === 'content' ||
        check === 'card-contract')
    ) {
      run.timelineFailMarkers.add(markerText);
    }
    return;
  }
  throw new InvariantError(message);
}

/** Record one visual-check failure: collect in a sweep (deduplicating repeats) or throw. */
export function recordVisualFailure(
  run: Run,
  check: VisualCheck,
  at: string,
  who: number,
  issue: VisualIssue,
): boolean {
  const page = personaLabelOf(run.seats, who);
  const message = `${page ?? run.name(who)}: ${issue.detail}${issue.selector ? ` [${issue.selector}${issue.text ? ` “${issue.text}”` : ''}]` : ''}`;
  if (run.structureId !== undefined) {
    const key = `${check}\u0000${who}\u0000${issue.selector}\u0000${issue.text}\u0000${issue.detail}`;
    const seen = run.visualSeen.get(key);
    if (seen !== undefined) {
      const existing = run.failures[seen];
      if (existing) {
        run.failures[seen] = { ...existing, count: (existing.count ?? 1) + 1 };
      }
      return false;
    }
    run.visualSeen.set(key, run.failures.length);
    run.failures.push({
      at,
      check,
      who,
      message,
      fromSurface: null,
      toSurface: null,
      fromContext: null,
      toContext: null,
      dw: null,
      dh: null,
      page,
      selector: issue.selector,
      text: issue.text,
      rects: issue.rects,
      count: 1,
    });
    return true;
  }
  run.failures.push({
    at,
    check,
    who,
    message,
    fromSurface: null,
    toSurface: null,
    fromContext: null,
    toContext: null,
    dw: null,
    dh: null,
    page,
    selector: issue.selector,
    text: issue.text,
    rects: issue.rects,
    count: 1,
  });
  throw new InvariantError(message);
}
