import type { BoardNoteView } from '@libcon/agent-peer';
import { describe, expect, it } from 'vitest';

import {
  boardZoneColumns,
  dueForReviewExtraCount,
  isNextStepStep,
  openBoardCount,
  orderBoardNotes,
  retiredBoardNotes,
} from '#lib/surfaces/boards';

const notes: BoardNoteView[] = [
  { boardId: 'parking', noteId: 'n1', owner: 'ada', ownerName: 'Ada', text: 'later' },
  {
    boardId: 'parking',
    noteId: 'n2',
    owner: 'bo',
    ownerName: 'Bo',
    text: 'done',
    status: 'addressed',
    statusBy: 'bo',
  },
  { boardId: 'parking', noteId: 'n3', owner: 'cy', ownerName: 'Cy', text: 'open' },
];

describe('the side-board helpers', () => {
  it('counts only notes that are not addressed', () => {
    expect(openBoardCount([{ id: 'parking', label: 'Parking', notes }])).toBe(2);
    expect(openBoardCount([{ id: 'decisions', label: 'Decisions', notes: [] }])).toBe(0);
    expect(openBoardCount([])).toBe(0);
  });

  it('keeps write order until a review puts open items first, addressed after', () => {
    expect(orderBoardNotes(notes, false).map((note) => note.noteId)).toEqual(['n1', 'n2', 'n3']);
    expect(orderBoardNotes(notes, true).map((note) => note.noteId)).toEqual(['n1', 'n3', 'n2']);
  });

  it('recognises the Next Step screen by its structure or step id', () => {
    expect(isNextStepStep({ structureId: 'next-step', stepId: 'next-step' })).toBe(true);
    expect(isNextStepStep({ structureId: 'lean-coffee', stepId: 'topics' })).toBe(false);
  });

  it('keeps retired entries out of the open count and puts them after active notes', () => {
    const withRetired: BoardNoteView[] = [
      ...notes,
      {
        boardId: 'parking',
        noteId: 'n4',
        owner: 'dee',
        ownerName: 'Dee',
        text: 'old policy',
        status: 'retired',
        statusBy: 'dee',
      },
    ];
    expect(openBoardCount([{ id: 'parking', label: 'Parking', notes: withRetired }])).toBe(2);
    expect(orderBoardNotes(withRetired, false).map((note) => note.noteId)).toEqual([
      'n1',
      'n2',
      'n3',
      'n4',
    ]);
    expect(orderBoardNotes(withRetired, true).map((note) => note.noteId)).toEqual([
      'n1',
      'n3',
      'n2',
      'n4',
    ]);
    expect(retiredBoardNotes(withRetired).map((note) => note.noteId)).toEqual(['n4']);
  });

  it('groups active notes into declared zone columns, with a trailing No zone column only when needed', () => {
    const zoned: BoardNoteView[] = [
      { ...notes[0]!, noteId: 'n1', zone: 'driver' },
      { ...notes[1]!, noteId: 'n2' },
      { ...notes[2]!, noteId: 'n3', zone: 'review' },
      {
        boardId: 'parking',
        noteId: 'n4',
        owner: 'dee',
        ownerName: 'Dee',
        text: 'retired',
        status: 'retired',
        zone: 'driver',
      },
      { ...notes[0]!, noteId: 'n5', zone: 'unknown' },
    ];
    const zones = [
      { id: 'driver', label: 'Driver' },
      { id: 'requirement', label: 'Requirement', capacity: 2 },
    ];
    const columns = boardZoneColumns(zoned, zones);
    expect(columns.map((column) => column.id)).toEqual(['driver', 'requirement', null]);
    expect(columns[0]?.notes.map((note) => note.noteId)).toEqual(['n1']);
    expect(columns[1]?.notes).toEqual([]);
    expect(columns[0]?.notes.some((note) => note.status === 'retired')).toBe(false);
    expect(columns[2]?.label).toBe('No zone');
    expect(columns[2]?.notes.map((note) => note.noteId)).toEqual(['n2', 'n3', 'n5']);
    expect(boardZoneColumns([{ ...notes[0]!, noteId: 'n1', zone: 'driver' }], zones)).toHaveLength(
      2,
    );
  });

  it('adds only due entries that are not already counted as open', () => {
    const boards = [{ id: 'decisions', label: 'Decisions', notes }];
    const due = [
      { boardId: 'decisions', noteId: 'n1' },
      { boardId: 'decisions', noteId: 'n2' },
      { boardId: 'decisions', noteId: 'missing' },
    ];
    expect(dueForReviewExtraCount(boards, due)).toBe(2);
    expect(dueForReviewExtraCount(boards, [])).toBe(0);
  });
});
