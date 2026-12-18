import type { BoardNoteView, BoardView } from '@libcon/agent-peer';

/** Side-board items the group has not marked addressed yet: the drawer's open-count badge. */
export function openBoardCount(boards: readonly BoardView[]): number {
  let count = 0;
  for (const board of boards) {
    for (const note of board.notes) {
      if (note.status !== 'addressed') count += 1;
    }
  }
  return count;
}

/**
 * A board's notes in review order: open items first, then the addressed ones, each group in
 * write order. Before Next Step the board keeps its write order.
 */
export function orderBoardNotes(
  notes: readonly BoardNoteView[],
  openFirst: boolean,
): BoardNoteView[] {
  if (!openFirst) return [...notes];
  return [
    ...notes.filter((note) => note.status !== 'addressed'),
    ...notes.filter((note) => note.status === 'addressed'),
  ];
}

/** True on the Next Step screen, where the boards are reviewed (ADR 0035 §5). */
export function isNextStepStep(
  view: Pick<{ readonly structureId: string; readonly stepId: string }, 'structureId' | 'stepId'>,
): boolean {
  return view.structureId === 'next-step' || view.stepId === 'next-step';
}
