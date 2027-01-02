import type { WithheldView } from '@libcon/agent-peer';
import type { CardSource, FlagNeed } from '@libcon/engine';

/**
 * One note card as a board renders it: identity, author, place and provenance. The shape is
 * `NoteCardView` from the flow layer; surfaces pass their cards straight through.
 */
export interface BoardCard {
  readonly artifactId: string;
  readonly noteId: string;
  readonly owner: string;
  readonly ownerName: string;
  readonly text: string;
  /** What the newest earlier vote gave a card carried in to read. */
  readonly earlierVote?: { readonly dots: number; readonly points?: number };
  /** Where the card's claim comes from (ADR 0074 §1), when its board declared `sources`. */
  readonly source?: CardSource;
  readonly stepId: string;
  readonly bornStepId: string;
  /** The structure the card was born in when a carry brought it from an earlier entry. */
  readonly bornStructure?: string;
  readonly pos?: { readonly x: number; readonly y: number };
  /** The stored zone a card sits in (ADR 0040 §7), by its artifact's declared zone id. */
  readonly zone?: string;
  readonly held: boolean;
  /** The card this one hangs on (an Ecocycle first step on its activity). */
  readonly attachedTo?: string;
  /** The status the author set on the card (a step's declared status, e.g. `circled`), if any. */
  readonly status?: string;
  readonly statusBy?: string;
  readonly reason?: string;
  /** The relayer's display name, when a proxy wrote this card for its author. */
  readonly relayedBy?: string;
  /** A withheld card (ADR 0064 §1): reason to its author, a placeholder to everyone else. */
  readonly withheld?: WithheldView;
  /** This viewer's own need flag on the card, if they raised one (ADR 0064 §2). */
  readonly myFlag?: FlagNeed;
  /** True for a recorded decision or carried rule/charter card, which cannot be flagged. */
  readonly canFlag?: false;
  /** True on a reply written under a `replies: 'reflect'` room rule (ADR 0063 §1). */
  readonly reflection?: true;
  /** The ink the author chose for this card (0–5, an index of `NOTE_COLORS`); absent = their own. */
  readonly ink?: number;
  /** The card (noteId) this one answers: it stacks under that card while the card is shown. */
  readonly replyTo?: string;
  /** The author of the reply this card answers, when it answers a reply in the stack. */
  readonly answersName?: string;
  /** An agenda topic card's outcome tag (ADR 0053); absent when untagged. */
  readonly outcome?: 'report' | 'explore' | 'decide';
  /** An agenda topic card's time box in minutes (ADR 0053); absent when untagged. */
  readonly timeBoxMinutes?: number;
}

/** The participant ink palette (app.css `--color-ink-1…6`), the same in both themes. */
export const NOTE_COLORS = [
  'var(--color-ink-1)',
  'var(--color-ink-2)',
  'var(--color-ink-3)',
  'var(--color-ink-4)',
  'var(--color-ink-5)',
  'var(--color-ink-6)',
] as const;

/** The replicated identity facts a person's ink is derived from. */
export interface InkMember {
  readonly peer: string;
  readonly seat?: string | undefined;
  readonly joinedAt?: number | undefined;
}

function hashOwner(owner: string): number {
  let hash = 0;
  for (let index = 0; index < owner.length; index += 1) {
    hash = (hash * 31 + owner.charCodeAt(index)) | 0;
  }
  return Math.abs(hash) % NOTE_COLORS.length;
}

/**
 * The author palette (catalog §2.1): the first six people in join order take the six inks, and
 * anyone beyond them falls back to a hash of their stable seat id. Derived from the room's
 * replicated roster, so "Ada's ink" survives a rejoin and is the same on every client. Without
 * a roster (a test, a group id, a departed member) the owner id is hashed.
 */
export function colorIndexOf(owner: string, roster?: readonly InkMember[]): number {
  if (roster !== undefined) {
    let target: InkMember | undefined;
    for (const member of roster) {
      if (member.peer === owner) {
        target = member;
        break;
      }
    }
    if (target !== undefined) {
      const targetKey = target.seat ?? target.peer;
      const targetJoin = target.joinedAt ?? 0;
      let rank = 0;
      for (const member of roster) {
        if (member === target) continue;
        const join = member.joinedAt ?? 0;
        const key = member.seat ?? member.peer;
        if (join < targetJoin || (join === targetJoin && key < targetKey)) rank += 1;
      }
      if (rank < NOTE_COLORS.length) return rank;
      return hashOwner(targetKey);
    }
  }
  return hashOwner(owner);
}

/** The ink for a person (or owner id), from the room's replicated roster when one is given. */
export const inkOfOwner = (owner: string, roster?: readonly InkMember[]): string =>
  NOTE_COLORS[colorIndexOf(owner, roster)] ?? NOTE_COLORS[0];

/** The ink index of one card: the one its author chose, else the author's own. */
export const inkIndexOfCard = (
  card: { readonly owner: string; readonly ink?: number | undefined },
  roster?: readonly InkMember[],
): number =>
  card.ink !== undefined &&
  Number.isInteger(card.ink) &&
  card.ink >= 0 &&
  card.ink < NOTE_COLORS.length
    ? card.ink
    : colorIndexOf(card.owner, roster);

/** The ink of one card: the one its author chose, else the author's own. */
export const inkOfCard = (
  card: { readonly owner: string; readonly ink?: number | undefined },
  roster?: readonly InkMember[],
): string => NOTE_COLORS[inkIndexOfCard(card, roster)] ?? NOTE_COLORS[0];

/** The six inks' names, in `NOTE_COLORS` order, for labels and screen readers. */
export const INK_NAMES = ['Mint', 'Coral', 'Periwinkle', 'Lilac', 'Pink', 'Lime'] as const;

/** The rotation jitter of one card, degrees: deterministic per note, ±2° (catalog §2.1). */
export function tiltOf(noteId: string): number {
  let hash = 0;
  for (let index = 0; index < noteId.length; index += 1) {
    hash = (hash * 33 + noteId.charCodeAt(index)) | 0;
  }
  return ((Math.abs(hash) % 41) - 20) / 10;
}

/**
 * The flow position of a card that has no shared place yet: a loose grid, three across, in
 * the order the session produced the cards. Fractions of the board, like a dragged place.
 */
export function flowPosition(index: number): { x: number; y: number } {
  return { x: 0.04 + (index % 3) * 0.32, y: 0.04 + Math.floor(index / 3) * 0.24 };
}

/** Clamp a dragged place to the board (the engine refuses anything outside 0–1). */
export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

type Place = { readonly x: number; readonly y: number };

/** The narrow form's order (catalog §2.1): cards by placement, top to bottom, then left to right. */
export function narrowOrder<T>(items: readonly T[], place: (item: T, index: number) => Place): T[] {
  return items
    .map((item, index) => ({ item, index, at: place(item, index) }))
    .sort((a, b) => a.at.y - b.at.y || a.at.x - b.at.x || a.index - b.index)
    .map((entry) => entry.item);
}

/**
 * The place that moves the card at narrow index `from` next to the card at `to` (before it
 * when moving up, after it when moving down). Rewrites y between the new neighbours; when
 * they share a y, the x splits them instead. `null` when the card would not move.
 */
export function reorderPlace(places: readonly Place[], from: number, to: number): Place | null {
  const dragged = places[from];
  if (from === to || dragged === undefined || places[to] === undefined) return null;
  const rest = places.filter((_, index) => index !== from);
  const prev = rest[to - 1];
  const next = rest[to];
  const lo = prev?.y ?? 0;
  const hi = next?.y ?? 1;
  const y = (lo + hi) / 2;
  const tie = (prev !== undefined && y === lo) || (next !== undefined && y === hi);
  const x = tie ? ((prev?.x ?? 0) + (next?.x ?? 1)) / 2 : dragged.x;
  return { x: clamp01(x), y: clamp01(y) };
}

/** A drop as fractions of the board: the card's top-left (pointer minus where it was grabbed). */
export function dropPlace(
  pointer: Place,
  grab: Place,
  board: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  },
): Place | null {
  if (board.width <= 0 || board.height <= 0) return null;
  return {
    x: clamp01((pointer.x - grab.x - board.left) / board.width),
    y: clamp01((pointer.y - grab.y - board.top) / board.height),
  };
}
