import type { BoardNoteView, BoardView, BoardZoneView } from '@libcon/agent-peer';

/** True for an entry that is still active on its board (not retired). */
function isActive(note: Pick<BoardNoteView, 'status'>): boolean {
  return note.status !== 'retired';
}

/** Side-board items the group has not marked addressed yet: the drawer's open-count badge. */
export function openBoardCount(boards: readonly BoardView[]): number {
  let count = 0;
  for (const board of boards) {
    for (const note of board.notes) {
      if (note.status !== 'addressed' && note.status !== 'retired') count += 1;
    }
  }
  return count;
}

/**
 * A board's notes in review order: active unaddressed items first, then addressed ones, then
 * retired entries (kept as record), each group in write order. Before Next Step the board
 * keeps its write order, still with retired entries last.
 */
export function orderBoardNotes(
  notes: readonly BoardNoteView[],
  openFirst: boolean,
): BoardNoteView[] {
  const active = notes.filter(isActive);
  const retired = notes.filter((note) => !isActive(note));
  if (!openFirst) return [...active, ...retired];
  return [
    ...active.filter((note) => note.status !== 'addressed'),
    ...active.filter((note) => note.status === 'addressed'),
    ...retired,
  ];
}

/** One column of a side board with zones: a declared zone, or the unplaced bucket. */
export interface BoardZoneColumn {
  readonly id: string | null;
  readonly label: string;
  readonly prompt?: string;
  readonly capacity?: number;
  readonly notes: readonly BoardNoteView[];
}

/**
 * A zoned side board's active notes grouped into its declared zone columns, in declaration
 * order. Active notes carrying no zone (or an unknown one) get a trailing "No zone" column
 * only when there are any; retired entries are left out.
 */
export function boardZoneColumns(
  notes: readonly BoardNoteView[],
  zones: readonly BoardZoneView[],
): BoardZoneColumn[] {
  const active = notes.filter(isActive);
  const declared = new Set(zones.map((zone) => zone.id));
  const columns: BoardZoneColumn[] = zones.map((zone) => ({
    id: zone.id,
    label: zone.label,
    ...(zone.prompt !== undefined ? { prompt: zone.prompt } : {}),
    ...(zone.capacity !== undefined ? { capacity: zone.capacity } : {}),
    notes: active.filter((note) => note.zone === zone.id),
  }));
  const unplaced = active.filter((note) => note.zone === undefined || !declared.has(note.zone));
  if (unplaced.length > 0) columns.push({ id: null, label: 'No zone', notes: unplaced });
  return columns;
}

/** The retired entries of a board, in write order: kept in the record, not shown as active. */
export function retiredBoardNotes(notes: readonly BoardNoteView[]): BoardNoteView[] {
  return notes.filter((note) => note.status === 'retired');
}

/**
 * Due reviews the boards badge adds to the open count: a due entry that is still an open
 * (unaddressed) note is already counted by {@link openBoardCount}, so only the others add one.
 */
export function dueForReviewExtraCount(
  boards: readonly BoardView[],
  due: readonly { readonly boardId: string; readonly noteId: string }[],
): number {
  const open = new Set<string>();
  for (const board of boards) {
    for (const note of board.notes) {
      if (note.status !== 'addressed' && note.status !== 'retired') {
        open.add(`${board.id}\u0000${note.noteId}`);
      }
    }
  }
  return due.filter((entry) => !open.has(`${entry.boardId}\u0000${entry.noteId}`)).length;
}

/** True on the Next Step screen, where the boards are reviewed (ADR 0035 §5). */
export function isNextStepStep(
  view: Pick<{ readonly structureId: string; readonly stepId: string }, 'structureId' | 'stepId'>,
): boolean {
  return view.structureId === 'next-step' || view.stepId === 'next-step';
}
