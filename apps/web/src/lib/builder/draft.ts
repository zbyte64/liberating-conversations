/**
 * Pure edits on a builder draft: add, remove, reorder, per-entry invitation and duration,
 * the string's own fields, side boards, cadence and carry-over mappings. Every operation
 * returns a new draft and never mutates the one it was given.
 */
import {
  defaultCarryOver,
  resolveStructure,
  type Cadence,
  type CarryOver,
  type SideBoard,
} from '@libcon/structures';

import { repairCarryOvers, suggestCarryOvers } from './carry-over.js';
import {
  DURATION_MAX,
  DURATION_MIN,
  FULL_DURATION,
  MAX_BOARDS,
  canAdd,
  copySideBoard,
  type BuilderDraft,
  type DraftEntry,
} from './model.js';

/** A key that is stable for one draft entry: the structure, plus a counter for repeats. */
function keyFor(draft: BuilderDraft, structureId: string): string {
  let index = 1;
  const taken = new Set(draft.entries.map((entry) => entry.key));
  let key = `${structureId}-${index}`;
  while (taken.has(key)) {
    index += 1;
    key = `${structureId}-${index}`;
  }
  return key;
}

/**
 * Add a structure at the end. Its duration starts at 100% and it carries over what the
 * previous entry's suggestion offers (nothing for the first entry, which has no predecessor).
 * Adding the same structure twice is allowed — a string may return to a structure — and gets
 * its own key.
 */
export function add(draft: BuilderDraft, structureId: string): BuilderDraft {
  if (!resolveStructure(structureId, draft) || !canAdd(draft)) return draft;
  const entry: DraftEntry = {
    key: keyFor(draft, structureId),
    structureId,
    durationMs: FULL_DURATION,
    carryOver: [],
  };
  // The new entry is the last one, so only it can gain a suggestion.
  return suggestCarryOvers({ ...draft, entries: [...draft.entries, entry] });
}

/**
 * Insert a structure right after the entry at `index`, pre-wiring its carry-over from that
 * entry with `defaultCarryOver`. The rest of the string re-maps as it does after a move, so a
 * mapping that pointed through the insertion point stays honest.
 */
export function addAfter(draft: BuilderDraft, index: number, structureId: string): BuilderDraft {
  const anchor = draft.entries[index];
  if (!anchor || !resolveStructure(structureId, draft) || !canAdd(draft)) return draft;
  const suggestion = defaultCarryOver(anchor.structureId, structureId, draft);
  const entry: DraftEntry = {
    key: keyFor(draft, structureId),
    structureId,
    durationMs: FULL_DURATION,
    carryOver: suggestion ? [suggestion] : [],
  };
  const entries = [...draft.entries];
  entries.splice(index + 1, 0, entry);
  return repairCarryOvers({ ...draft, entries });
}

/** Remove the entry at `index`; the entries after it shift up. */
export function remove(draft: BuilderDraft, index: number): BuilderDraft {
  if (index < 0 || index >= draft.entries.length) return draft;
  const entries = draft.entries.filter((_, position) => position !== index);
  return repairCarryOvers({ ...draft, entries });
}

/** Move the entry at `from` so that it sits at `to` (both indices, clamped). */
export function move(draft: BuilderDraft, from: number, to: number): BuilderDraft {
  if (from < 0 || from >= draft.entries.length) return draft;
  const target = Math.max(0, Math.min(draft.entries.length - 1, to));
  if (target === from) return draft;
  const entries = [...draft.entries];
  const [entry] = entries.splice(from, 1);
  if (entry) entries.splice(target, 0, entry);
  // A carry-over names the previous structure, so a move can orphan or misdirect one: re-map
  // the moved entry and the entry after it from the structures as they now stand.
  return repairCarryOvers({ ...draft, entries });
}

/** Set (or clear, with an empty string) one entry's invitation override. */
export function setInvitation(
  draft: BuilderDraft,
  index: number,
  invitation: string,
): BuilderDraft {
  const entry = draft.entries[index];
  if (!entry) return draft;
  const text = invitation.trim();
  const updated: DraftEntry = {
    ...entry,
    ...(text === '' ? { invitation: undefined } : { invitation: text }),
  };
  return replaceEntry(draft, index, updated);
}

/** Set one entry's duration scale, clamped to the control's range. */
export function setDuration(draft: BuilderDraft, index: number, percent: number): BuilderDraft {
  const entry = draft.entries[index];
  if (!entry || !Number.isFinite(percent)) return draft;
  const durationMs = Math.max(DURATION_MIN, Math.min(DURATION_MAX, Math.round(percent)));
  return replaceEntry(draft, index, { ...entry, durationMs });
}

/** Replace an entry, dropping empty `invitation`, `prompt` and `tempo` keys so drafts stay comparable. */
export function replaceEntry(draft: BuilderDraft, index: number, entry: DraftEntry): BuilderDraft {
  const entries = draft.entries.map((candidate, position) => {
    if (position !== index) return candidate;
    const { invitation, prompt, tempo, ...rest } = entry;
    return {
      ...rest,
      ...(invitation === undefined ? {} : { invitation }),
      ...(prompt === undefined ? {} : { prompt }),
      ...(tempo === undefined || Object.keys(tempo).length === 0 ? {} : { tempo }),
    };
  });
  return { ...draft, entries };
}

/** Change the string's own title, summary or invitation. */
export function setStringField(
  draft: BuilderDraft,
  field: 'title' | 'summary' | 'invitation',
  value: string,
): BuilderDraft {
  return { ...draft, [field]: value };
}

/**
 * Add or remove one side board by id (ADR 0035 §5). Adding keeps the order boards were added
 * in and refuses beyond the schema's three-board maximum; removing keeps the rest in order.
 */
export function setBoard(draft: BuilderDraft, board: SideBoard, present: boolean): BuilderDraft {
  const boards = draft.boards ?? [];
  if (!present) {
    if (!boards.some((candidate) => candidate.id === board.id)) return draft;
    return { ...draft, boards: boards.filter((candidate) => candidate.id !== board.id) };
  }
  if (boards.some((candidate) => candidate.id === board.id) || boards.length >= MAX_BOARDS) {
    return draft;
  }
  return { ...draft, boards: [...boards, copySideBoard(board)] };
}

/** Rename one side board, keeping its id and prompt. */
export function renameBoard(draft: BuilderDraft, boardId: string, label: string): BuilderDraft {
  const boards = draft.boards ?? [];
  if (!boards.some((board) => board.id === boardId)) return draft;
  return {
    ...draft,
    boards: boards.map((board) => (board.id === boardId ? { ...board, label } : board)),
  };
}

/** Set one side board's prompt; an empty string clears it. */
export function setBoardPrompt(draft: BuilderDraft, boardId: string, prompt: string): BuilderDraft {
  const boards = draft.boards ?? [];
  if (!boards.some((board) => board.id === boardId)) return draft;
  return {
    ...draft,
    boards: boards.map((board) => {
      if (board.id !== boardId) return board;
      const { prompt: _cleared, ...rest } = board;
      return prompt === '' ? rest : { ...rest, prompt };
    }),
  };
}

/** Set the repeat interval, or clear the cadence with null. */
export function setCadenceEvery(draft: BuilderDraft, every: Cadence['every'] | null): BuilderDraft {
  if (every === null) {
    if (draft.cadence === undefined) return draft;
    const { cadence: _removed, ...rest } = draft;
    return rest;
  }
  const start = draft.cadence?.start ?? 'hand';
  const asker = draft.cadence?.asker === 'rotate' ? { asker: 'rotate' as const } : {};
  if (draft.cadence?.every === every) return draft;
  return { ...draft, cadence: { every, start, ...asker } };
}

/** Choose whether the next run starts by hand or by itself when due. */
export function setCadenceStart(draft: BuilderDraft, start: Cadence['start']): BuilderDraft {
  if (draft.cadence === undefined || draft.cadence.start === start) return draft;
  return { ...draft, cadence: { ...draft.cadence, start } };
}

/** Turn rotating askers on or off for a cadence. */
export function setCadenceAsker(draft: BuilderDraft, rotate: boolean): BuilderDraft {
  if (draft.cadence === undefined) return draft;
  const currently = draft.cadence.asker === 'rotate';
  if (currently === rotate) return draft;
  if (rotate) return { ...draft, cadence: { ...draft.cadence, asker: 'rotate' } };
  const { asker: _cleared, ...rest } = draft.cadence;
  return { ...draft, cadence: rest };
}

/** Make one side board a ledger board (ADR 0046), or an ordinary board again. */
export function setBoardKeep(draft: BuilderDraft, boardId: string, keep: boolean): BuilderDraft {
  const boards = draft.boards ?? [];
  if (!boards.some((board) => board.id === boardId)) return draft;
  return {
    ...draft,
    boards: boards.map((board) => {
      if (board.id !== boardId) return board;
      const { keep: _cleared, ...rest } = board;
      return keep ? { ...rest, keep: true } : rest;
    }),
  };
}

/** Add, replace (same from/to) or remove a carry-over mapping on one entry. */
export function setCarryOver(
  draft: BuilderDraft,
  index: number,
  carry: CarryOver,
  present: boolean,
): BuilderDraft {
  const entry = draft.entries[index];
  if (!entry) return draft;
  const others = entry.carryOver.filter(
    (candidate) =>
      !(candidate.fromArtifact === carry.fromArtifact && candidate.toArtifact === carry.toArtifact),
  );
  const carryOver = present ? [...others, carry] : others;
  return replaceEntry(draft, index, { ...entry, carryOver });
}
