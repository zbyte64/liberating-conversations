import type { FlowView } from '@libcon/agent-peer';
import type { BoardCard } from '#lib/surfaces/board';

/**
 * The 15% Solutions card rules, as pure functions so the rule that decides what the room reads
 * is unit-tested rather than buried in a template.
 *
 * A card carries two independent marks from its author: "no permission needed" (the `control`
 * flag, an entry tag keyed by card id) and "bring to my group" (the `shared` status). The status
 * is what the definition's `carryStatus` acts on: only shared cards travel into the group step,
 * so a card its author kept back never reaches anyone else.
 */

/** The flag an author sets when the card needs no permission, money or anybody else's time. */
export const CONTROL_FLAG = 'control';

/** The status an author sets to bring the card to the group (and, from there, to the room). */
export const SHARED_STATUS = 'shared';

/**
 * The flags on one card. A flag record is replaced by a later command for the same key, and
 * the view keeps records in the order they were last written, so the last record that names
 * this card is its current answer, whichever step wrote it.
 */
export function flagsOf(
  entryTags: FlowView['entryTags'],
  artifactId: string,
  owner: string,
  noteId: string,
): readonly string[] {
  let tags: readonly string[] = [];
  for (const record of entryTags) {
    if (record.artifactId === artifactId && record.owner === owner && record.entry === noteId) {
      tags = record.tags;
    }
  }
  return tags;
}

/**
 * The cards of one notes artifact that its author kept back from the group: every own card
 * that is not marked shared and is not on the running step's board, newest copy per card as
 * `myNotesBoard` holds them.
 */
export function keptBackCards(
  board: FlowView['myNotesBoard'],
  artifactId: string,
  ownPeerId: string,
  currentStepId?: string,
): FlowView['myNotesBoard'] {
  return board.filter(
    (card) =>
      card.artifactId === artifactId &&
      card.owner === ownPeerId &&
      card.status !== SHARED_STATUS &&
      card.stepId !== currentStepId,
  );
}

/**
 * The cards of earlier rungs that their authors brought to the group or the room, one per card
 * and in the order the rungs were written. A card that was carried forward appears on several
 * rungs; the newest copy's text and status are the ones that count (a card taken back in the
 * group step is not on the room's wall), and the rung it was first written on is its
 * provenance.
 */
export function sharedCards(rungs: FlowView['priorRungs'], artifactId: string): BoardCard[] {
  const latest = new Map<string, BoardCard>();
  for (const rung of rungs) {
    if (rung.artifactId !== artifactId) continue;
    for (const entry of rung.entries) {
      if (entry.noteId === undefined) continue;
      const born = latest.get(entry.noteId)?.bornStepId ?? rung.stepId;
      latest.set(entry.noteId, {
        artifactId,
        noteId: entry.noteId,
        owner: entry.owner,
        ownerName: entry.ownerName,
        text: entry.text,
        stepId: rung.stepId,
        bornStepId: born,
        held: false,
        ...(entry.status !== undefined ? { status: entry.status } : {}),
        ...(entry.ink !== undefined ? { ink: entry.ink } : {}),
        ...(entry.replyTo !== undefined ? { replyTo: entry.replyTo } : {}),
      });
    }
  }
  return [...latest.values()].filter((card) => card.status === SHARED_STATUS);
}
