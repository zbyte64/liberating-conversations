import { describe, expect, it } from 'vitest';

import { isNextStepStep, openBoardCount, orderBoardNotes } from '#lib/surfaces/boards';

const notes = [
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
});
