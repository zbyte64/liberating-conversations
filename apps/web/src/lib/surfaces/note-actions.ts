// Card actions a board offers without each surface wiring them: answering a card (a reply that
// stacks under it, ADR 0041) and recolouring one's own card. The room page provides them from
// its flow session; a board without them (a test, a read-only view) shows neither control.

import { getContext, setContext } from 'svelte';

import type { BoardCard } from './board';

export interface NoteActions {
  /** Post `text` as a reply to `card`, on the card's own artifact. */
  readonly reply: (card: BoardCard, text: string) => void;
  /** Set the ink (0–5) of one of this person's own cards; `null` returns it to their own ink. */
  readonly recolor: (card: BoardCard, ink: number | null) => void;
}

const KEY = Symbol('note-actions');

export function setNoteActions(actions: NoteActions): NoteActions {
  return setContext(KEY, actions);
}

export function getNoteActions(): NoteActions | undefined {
  return getContext<NoteActions | undefined>(KEY);
}
