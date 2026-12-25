/**
 * The note board's arrivals: which cards are new since the last view, the amber ring a note
 * another person just posted wears for a few seconds, and the one pending post whose card the
 * board waited to see (so its undo and its old place can be attached to the real note id).
 */
import { SvelteSet } from 'svelte/reactivity';

import type { BoardCard } from './board';

/** How long another person's new card wears the amber ring (ms). */
const ARRIVED_MS = 4_000;

export interface NoteArrivals {
  /** Notes others posted and nobody has touched yet, reactive for the card's ring. */
  readonly arrived: ReadonlySet<string>;
  /** The card was touched: it stops being new. */
  touch(noteId: string): void;
  /** Run `onArrived` with the card my next post of this text makes. */
  awaitCard(text: string, onArrived: (card: BoardCard) => void): void;
}

export function createNoteArrivals(
  cards: () => readonly BoardCard[],
  ownPeerId: () => string,
): NoteArrivals {
  const seen = new SvelteSet<string>();
  const arrived = new SvelteSet<string>();
  let seeded = false;
  let pending: { text: string; arrived: (card: BoardCard) => void } | undefined;

  $effect(() => {
    const fresh = cards().filter((card) => !seen.has(card.noteId));
    for (const card of fresh) seen.add(card.noteId);
    if (!seeded) {
      seeded = true;
      return;
    }
    for (const card of fresh) {
      if (card.owner !== ownPeerId()) {
        arrived.add(card.noteId);
        setTimeout(() => arrived.delete(card.noteId), ARRIVED_MS);
      } else if (pending?.text === card.text) {
        const { arrived: onArrived } = pending;
        pending = undefined;
        onArrived(card);
      }
    }
  });

  return {
    arrived,
    touch(noteId) {
      arrived.delete(noteId);
    },
    awaitCard(text, onArrived) {
      pending = { text, arrived: onArrived };
    },
  };
}
