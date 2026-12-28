/**
 * The clipboard summary: what the string was and what it produced, in a few lines.
 */
import {
  BOARD_STEP_ID,
  commitmentLine,
  isVisibleTo,
  listOf,
  ownerLabel,
  stepArtifacts,
  type Artifact,
  type SessionState,
} from '@libcon/engine';
import { isCustomStructureId } from '@libcon/structures';

import { commitmentsOf } from './commitments.js';
import { entriesOf } from './values.js';

/** The clipboard summary: what the string was and what it produced, in a few lines. */
export function sessionSummaryText(state: SessionState, viewer: string | null = null): string {
  const participants = state.roster.filter(
    (member) => !(member.kind === 'guest' && member.guest !== undefined),
  ).length;
  const room = state.assembly === 'agents' ? ' (agent assembly)' : '';
  const lines = [`${state.string.title}${room} — ${participants} participants`];
  entriesOf(state.string).forEach(({ index, structure }, position) => {
    const kindOf = (output: Artifact): string | undefined =>
      stepArtifacts(structure, output.stepId).find((declared) => declared.id === output.artifactId)
        ?.kind;
    let notes = 0;
    let listEntries = 0;
    let commitments = 0;
    for (const output of state.outputs) {
      if (output.deleted === true) continue;
      if (!isVisibleTo(state, output, viewer)) continue;
      if (output.entry !== undefined && output.entry !== index) continue;
      const kind = kindOf(output);
      if (kind === 'notes') notes += 1;
      if (kind === 'list') listEntries += listOf(output).length;
      if (kind === 'commitment') commitments += 1;
    }
    const custom = isCustomStructureId(structure.id) ? ' (Custom)' : '';
    lines.push(
      `${position + 1}. ${structure.title}${custom}: ${notes} notes, ${listEntries} list entries, ${commitments} commitments`,
    );
  });
  const boardNotes = state.outputs.filter(
    (output) =>
      output.stepId === BOARD_STEP_ID &&
      output.deleted !== true &&
      output.ledger?.kind !== 'commitment',
  );
  if (boardNotes.length > 0) {
    const kept = boardNotes.filter((note) => note.kept === true).length;
    lines.push(`Boards: ${boardNotes.length} notes${kept > 0 ? ` (${kept} kept)` : ''}`);
  }
  const commitments = commitmentsOf(state, viewer);
  if (commitments.length > 0) {
    lines.push('Commitments:');
    for (const commitment of commitments) {
      const relayed =
        commitment.relayedBy === undefined
          ? ''
          : ` (relayed by ${ownerLabel(state, commitment.relayedBy)})`;
      lines.push(
        `- ${ownerLabel(state, commitment.owner)}${relayed}: ${commitmentLine(state, commitment)}`,
      );
    }
  }
  return lines.join('\n');
}
