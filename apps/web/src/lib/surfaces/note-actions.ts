// Card actions a board offers without each surface wiring them: answering a card (a reply that
// stacks under it, ADR 0041) and recolouring a card (its author, or a facilitator). The room
// page provides them from its flow session; a board without them (a test, a read-only view)
// shows neither control.

import { getContext, setContext } from 'svelte';

import type { BoardCard } from './board';

export interface NoteActions {
  /** Post `text` as a reply to `card`, on the card's own artifact. */
  readonly reply: (card: BoardCard, text: string) => void;
  /** Set the ink (0–5) of `card`; `null` returns it to its author's own ink. */
  readonly recolor: (card: BoardCard, ink: number | null) => void;
  /** Whether the viewer may recolour `card`: its author, or a facilitator. */
  readonly canRecolor: (card: BoardCard) => boolean;
}

const KEY = Symbol('note-actions');

export function setNoteActions(actions: NoteActions): NoteActions {
  return setContext(KEY, actions);
}

export function getNoteActions(): NoteActions | undefined {
  return getContext<NoteActions | undefined>(KEY);
}
