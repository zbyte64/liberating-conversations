/**
 * The side-board controls' small state machines (ADR 0051): review date drafts (sent on an
 * explicit action, never per keystroke), zone selection resetting to the note's current zone
 * after an attempt (so a refused move does not stay selected), and two-step retire
 * confirmation. Components use these helpers; tests pin the behaviour without a browser DOM.
 */

/** One note's key inside the review-draft map and the retire confirmation. */
export function boardControlKey(boardId: string, noteId: string): string {
  return `${boardId}\u0000${noteId}`;
}

/** What a review date input shows: the unsent draft, else the note's current date. */
export function reviewInputValue(draft: string | undefined, current: string | undefined): string {
  return draft ?? current ?? '';
}

/**
 * Commit a typed review date through `onSet`, then clear the draft so the control falls back
 * to the note's current date until the state reflects an accepted change. An empty draft clears
 * the date. Returns false when nothing was typed.
 */
export function commitReviewDraft(
  drafts: Record<string, string>,
  key: string,
  boardId: string,
  noteId: string,
  onSet: (boardId: string, noteId: string, review: string | null) => void,
): boolean {
  const raw = drafts[key];
  if (raw === undefined) return false;
  const value = raw.trim();
  onSet(boardId, noteId, value === '' ? null : value);
  delete drafts[key];
  return true;
}

/**
 * Ask for a zone move, then return the value the select should display right now: the note's
 * current zone. If the command is refused nothing changes and the select shows the true zone;
 * if accepted, the updated prop sets the new zone.
 */
export function zoneAfterMoveAttempt(
  currentZone: string | undefined,
  requested: string,
  onMove: (zone: string | null) => void,
): string {
  onMove(requested === '' ? null : requested);
  return currentZone ?? '';
}

/** The result of clicking a retire/cancel control. */
export interface RetireConfirmation {
  readonly pending: string | null;
  readonly confirmed: boolean;
}

/**
 * Two-step retire: the first click on a note's Retire arms it (`pending` is its key); a second
 * click on the same note confirms (`confirmed: true`) and clears the arming. Passing `null`
 * (Cancel) clears it.
 */
export function requestRetire(pending: string | null, key: string | null): RetireConfirmation {
  if (key === null) return { pending: null, confirmed: false };
  if (pending === key) return { pending: null, confirmed: true };
  return { pending: key, confirmed: false };
}
