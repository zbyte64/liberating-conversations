/**
 * Small helpers shared by the surfaces: a participant's ink, a card's short text, the place
 * type and the attachment declaration hanging notes read.
 */

import { colorIndexOf, type InkMember } from './board';

/** A participant's ink: one of the six ink tokens, picked by their owner id (not the note pastels). */
export const inkOf = (owner: string, roster?: readonly InkMember[]): string =>
  `var(--color-ink-${(colorIndexOf(owner, roster) % 6) + 1})`;

/** A card's text cut for an undo label: the first 31 characters and an ellipsis. */
export const briefly = (text: string): string =>
  text.length > 32 ? `${text.slice(0, 31)}…` : text;

export type Place = { readonly x: number; readonly y: number };

/**
 * The centre of a card relative to its place (its top-left), in board fractions. A card on a
 * board is 15% of the board wide, or 8rem on a board too narrow for that to be readable
 * (`.note-board.diagram .sticky-note.placed` in surfaces-core.css), and about as tall as two
 * lines of text, so its centre is this far in from its corner on a readable board.
 */
export const CARD_CENTRE: Place = { x: 0.075, y: 0.07 };

/** One declaration a surface reads to hang notes on another artifact's cards. */
export interface AttachmentDeclaration {
  /** The notes artifact the new note is written into (`first-steps`, `actions`, ...). */
  readonly notesId: string;
  /** The artifact whose cards a note hangs on (`attachTo`: `strategies`, `activities`, ...). */
  readonly targetId: string;
  /** The label the structure gives the hanging note ("First step", "Current approach"). */
  readonly label: string;
}

/**
 * The step's hanging-notes artifact and the artifact whose cards it hangs on. The engine's
 * `ArtifactView` carries `attachTo` on the **notes** declaration (the first-steps artifact),
 * naming the target; the target itself has no `attachTo`, so reading the first declaration
 * with one must never be mistaken for the target's id.
 */
export function attachmentOf(
  artifacts: readonly {
    readonly artifactId: string;
    readonly kind: string;
    readonly label?: string;
    readonly declarationLabel?: string;
    readonly attachTo?: string;
  }[],
): AttachmentDeclaration | undefined {
  const declaration = artifacts.find(
    (artifact) => artifact.kind === 'notes' && artifact.attachTo !== undefined,
  );
  if (declaration?.attachTo === undefined) return undefined;
  return {
    notesId: declaration.artifactId,
    targetId: declaration.attachTo,
    label: declaration.declarationLabel ?? declaration.label ?? declaration.artifactId,
  };
}
