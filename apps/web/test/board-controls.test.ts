/**
 * The side-board controls' logic (ADR 0051), exercised as the components call it:
 * DueForReview's Save and two-step Retire, and SideBoards' zone select returning to the
 * note's current zone after an attempted (possibly refused) move.
 */
import { describe, expect, it } from 'vitest';

import {
  boardControlKey,
  commitReviewDraft,
  requestRetire,
  reviewInputValue,
  zoneAfterMoveAttempt,
} from '#lib/surfaces/board-controls';

describe('DueForReview save', () => {
  it('sends a typed date once, clears the draft and falls back to the current date', () => {
    const drafts: Record<string, string> = {};
    const key = boardControlKey('decisions', 'n1');
    drafts[key] = '2027-03-01';
    const calls: Array<[string, string, string | null]> = [];
    expect(reviewInputValue(drafts[key], '2026-12-22')).toBe('2027-03-01');
    expect(
      commitReviewDraft(drafts, key, 'decisions', 'n1', (boardId, noteId, review) =>
        calls.push([boardId, noteId, review]),
      ),
    ).toBe(true);
    expect(calls).toEqual([['decisions', 'n1', '2027-03-01']]);
    expect(drafts[key]).toBeUndefined();
    expect(reviewInputValue(drafts[key], '2026-12-22')).toBe('2026-12-22');
  });

  it('clears a review with an empty draft and does nothing when nothing was typed', () => {
    const drafts: Record<string, string> = {};
    const key = boardControlKey('decisions', 'n1');
    const calls: Array<string | null> = [];
    expect(
      commitReviewDraft(drafts, key, 'decisions', 'n1', (_board, _note, review) =>
        calls.push(review),
      ),
    ).toBe(false);
    drafts[key] = '   ';
    expect(
      commitReviewDraft(drafts, key, 'decisions', 'n1', (_board, _note, review) =>
        calls.push(review),
      ),
    ).toBe(true);
    expect(calls).toEqual([null]);
  });
});

describe('DueForReview and SideBoards two-step retire', () => {
  it('arms on the first click, confirms on the second, and cancels with null', () => {
    const key = boardControlKey('decisions', 'n1');
    const first = requestRetire(null, key);
    expect(first).toEqual({ pending: key, confirmed: false });
    const second = requestRetire(first.pending, key);
    expect(second).toEqual({ pending: null, confirmed: true });
    const cancel = requestRetire(first.pending, null);
    expect(cancel).toEqual({ pending: null, confirmed: false });
    const other = requestRetire(first.pending, boardControlKey('decisions', 'n2'));
    expect(other).toEqual({ pending: boardControlKey('decisions', 'n2'), confirmed: false });
  });
});

describe('SideBoards zone select after a move', () => {
  it('resets the shown value to the current zone until the state accepts the move', () => {
    const moves: Array<string | null> = [];
    const shown = zoneAfterMoveAttempt('driver', 'review', (zone) => moves.push(zone));
    expect(moves).toEqual(['review']);
    expect(shown).toBe('driver');
    expect(zoneAfterMoveAttempt(undefined, '', (zone) => moves.push(zone))).toBe('');
    expect(moves).toEqual(['review', null]);
  });
});
