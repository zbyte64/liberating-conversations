import type { FlowView } from '@libcon/agent-peer';
import type { BoardCard } from '#lib/surfaces/board';

/**
 * The 15% Solutions card rules, as pure functions so the rule that decides what the room reads
 * is unit-tested rather than buried in a template.
 *
 * A card is flagged by its author with two independent marks: "no permission needed"
 * (`control`) and "bring to my group" (`share`). The engine stores the flags as entry tags,
 * keyed by (step, artifact, owner, card id); the engine never interprets the strings.
 */

/** The flag an author sets when the card needs no permission, money or anybody else's time. */
export const CONTROL_FLAG = 'control';

/** The flag an author sets to bring the card to the group (and, from there, to the room). */
export const SHARE_FLAG = 'share';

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
 * The cards of earlier rungs that their authors brought to the group or the room, one per card
 * and in the order the rungs were written. A card that was carried forward appears on several
 * rungs; the newest copy's text is the one shown, and the rung it was first written on is its
 * provenance.
 */
export function sharedCards(
  rungs: FlowView['priorRungs'],
  entryTags: FlowView['entryTags'],
  artifactId: string,
): BoardCard[] {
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
      });
    }
  }
  return [...latest.values()].filter((card) =>
    flagsOf(entryTags, artifactId, card.owner, card.noteId).includes(SHARE_FLAG),
  );
}
