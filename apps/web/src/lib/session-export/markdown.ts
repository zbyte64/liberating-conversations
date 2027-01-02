/**
 * The human document: the session as Markdown, the review document people can keep or paste.
 */
import {
  BOARD_STEP_ID,
  DECISIONS_BOARD_ID,
  boardNoteLine,
  charterLines,
  commitmentLine,
  frameLines,
  isVisibleTo,
  ownerLabel,
  processChangeLines,
  roomRuleLines,
  turnRoundLines,
  valuesAt,
  type SessionState,
} from '@libcon/engine';
import { isCustomStructureId } from '@libcon/structures';

import { commitmentsOf } from './commitments.js';
import { declaredBlock } from './declared-block.js';
import { decisionList } from './decisions.js';
import { entriesOf, stepAxes, valuesForStep } from './values.js';

/** The longest block said again, word for word, on a later step that only carried it. */
const REPEAT_MAX_LINES = 8;

/** The session as Markdown: the review document people can keep or paste. */
export function exportSessionMarkdown(options: {
  readonly roomId: string;
  readonly state: SessionState;
  readonly exportedAt: number;
  /** Whose copy this is: private values of other authors are left out. */
  readonly viewer?: string | null;
}): string {
  const { state } = options;
  const viewer = options.viewer ?? null;
  const string = state.string;
  const blocks: string[] = [];

  // ADR 0073 §6: every result says who decided; the Markdown opens with the assembly label.
  if (state.assembly === 'agents') {
    blocks.push('This is an agent assembly. Agents decide. People watch.');
  }
  blocks.push(`# ${string.title}`);
  blocks.push(`Invitation: ${string.invitation}`);
  blocks.push(string.summary);
  const participants = state.roster.filter(
    (member) => !(member.kind === 'guest' && member.guest !== undefined),
  );
  const guests = state.roster.filter(
    (member) => member.kind === 'guest' && member.guest !== undefined,
  );
  blocks.push(
    [
      `- Room: ${options.roomId}`,
      ...(state.assembly === 'agents' ? ['- Kind: agent assembly'] : []),
      `- Run: ${state.run ?? 1}`,
      `- Exported: ${new Date(options.exportedAt).toISOString()}`,
      `- Participants: ${participants.map((member) => member.name).join(', ')}`,
      ...(guests.length > 0
        ? [`- Guests: ${guests.map((member) => `${member.name} (guest)`).join(', ')}`]
        : []),
      `- Local saving: ${state.settings.disableLocalSaving ? 'disabled by the host' : 'allowed'}`,
    ].join('\n'),
  );

  // What came of the session opens the document: someone who missed it looks for what was decided
  // and who does what, not for every card that led there.
  const decided = decisionList(state, viewer);
  if (decided !== undefined) {
    blocks.push('## Decisions');
    blocks.push(decided);
  }
  blocks.push('## Commitments');
  const commitments = commitmentsOf(state, viewer);
  const carried = state.outputs.filter(
    (output) =>
      output.stepId === BOARD_STEP_ID &&
      output.ledger?.kind === 'commitment' &&
      output.deleted !== true &&
      isVisibleTo(state, output, viewer),
  );
  if (commitments.length === 0 && carried.length === 0) {
    blocks.push('- None recorded.');
  } else {
    blocks.push(
      [
        ...commitments.map((commitment) => {
          const relayed =
            commitment.relayedBy === undefined
              ? ''
              : ` (relayed by ${ownerLabel(state, commitment.relayedBy)})`;
          return `- ${ownerLabel(state, commitment.owner)}${relayed}: ${commitmentLine(state, commitment)}`;
        }),
        ...carried.map((commitment) => {
          const tags: string[] = ['earlier'];
          if (commitment.status !== undefined) tags.push(commitment.status);
          const due = commitment.due !== undefined ? ` — by ${commitment.due}` : '';
          const helpers =
            (commitment.ledger?.helpers?.length ?? 0) > 0
              ? ` · helpers: ${(commitment.ledger?.helpers ?? []).join(', ')}`
              : '';
          return `- ${commitment.ledger?.by.name ?? ownerLabel(state, commitment.owner)} (${tags.join(', ')}): ${commitment.text}${due}${helpers}`;
        }),
      ].join('\n'),
    );
  }

  // The agenda is the whole string, reached or not: a mid-session export still says what the
  // string was going to do.
  const frame = frameLines(state);
  if (frame.length > 0) {
    blocks.push('## Frame');
    blocks.push(frame.join('\n'));
  }
  const charter = charterLines(state);
  if (charter.length > 0) {
    blocks.push('## Charter');
    blocks.push(charter.join('\n'));
  }
  const rules = roomRuleLines(state);
  if (rules.length > 0) {
    blocks.push('## Rules in force');
    blocks.push(rules.join('\n'));
  }

  blocks.push('## Agenda');
  blocks.push(
    entriesOf(string)
      .map(({ index, structure }) => {
        const entry = string.steps[index];
        const ms =
          entry?.timeBoxMinutes !== undefined
            ? entry.timeBoxMinutes * 60_000
            : structure.steps.reduce((total, step) => total + step.durationMs * step.rounds, 0);
        const custom = isCustomStructureId(structure.id) ? 'Custom, ' : '';
        return `${index + 1}. ${structure.title} (${custom}${structure.steps.length} steps, ${Math.round(
          ms / 60_000,
        )} min)`;
      })
      .join('\n'),
  );

  for (const { index, structure } of entriesOf(string)) {
    const entry = string.steps[index];
    const custom = isCustomStructureId(structure.id);
    blocks.push(`## ${index + 1}. ${structure.title}${custom ? ' (Custom)' : ''}`);
    blocks.push(`Invitation: ${entry?.invitation ?? structure.invitation}`);
    blocks.push(structure.summary);
    blocks.push(
      [
        `Attribution:${custom ? ' Custom —' : ''} ${structure.attribution.authors}`,
        ...(structure.attribution.url !== undefined ? [`— ${structure.attribution.url}`] : []),
        ...(structure.attribution.note !== undefined ? [`— ${structure.attribution.note}`] : []),
      ].join(' '),
    );

    // One structure instance's values: a step id repeats across structures, so the values of
    // another instance of the same structure (or another structure) never appear here.
    // Privacy first: a held or left-behind value of another author never enters the export.
    const instance = state.outputs.filter(
      (output) =>
        (output.entry === undefined || output.entry === index) &&
        isVisibleTo(state, output, viewer),
    );
    const outputs = state.outputs.filter((output) => isVisibleTo(state, output, viewer));
    // What an artifact last read as, and where: a step that only carried it says so once.
    const printed = new Map<string, { readonly block: string; readonly step: string }>();
    for (const [stepIndex, step] of structure.steps.entries()) {
      blocks.push(`### ${step.title}`);
      blocks.push(step.prompt);
      const axes = stepAxes(instance, structure, step);
      if (axes.length > 0) {
        blocks.push(
          `Axes: ${axes
            .slice(0, 2)
            .map((title) => `“${title}”`)
            .join(' × ')}`,
        );
      }
      for (const declared of step.artifacts) {
        if (declared.kind === 'none') continue;
        const written = valuesAt(state.outputs, index, step.id, declared.id).filter((value) =>
          isVisibleTo(state, value, viewer),
        );
        const values = valuesForStep(instance, structure, stepIndex, step, declared, written);
        const block = declaredBlock(
          state,
          structure,
          index,
          stepIndex,
          instance,
          outputs,
          step,
          declared,
          values,
        );
        if (!block) continue;
        const before = printed.get(declared.id);
        if (before?.block === block && block.split('\n').length > REPEAT_MAX_LINES) {
          blocks.push(`#### ${declared.label ?? declared.id}\n\nUnchanged since “${before.step}”.`);
          continue;
        }
        printed.set(declared.id, { block, step: step.title });
        blocks.push(block);
      }
    }
  }

  // String-level side boards belong to the whole string, not to any one structure (ADR 0035 §5).
  const boards = string.boards ?? [];
  if (boards.length > 0) {
    blocks.push('## Boards');
    for (const board of boards) {
      // The decisions open the document; here they would only be said again.
      if (board.id === DECISIONS_BOARD_ID && decided !== undefined) continue;
      blocks.push(`### ${board.label}`);
      if (board.prompt !== undefined) blocks.push(board.prompt);
      const notes = state.outputs.filter(
        (output) =>
          output.stepId === BOARD_STEP_ID &&
          output.artifactId === board.id &&
          output.deleted !== true &&
          isVisibleTo(state, output, viewer),
      );
      blocks.push(
        notes.length === 0
          ? '- None recorded.'
          : notes.map((note) => `- ${boardNoteLine(state, note)}`).join('\n'),
      );
    }
  }

  const turns = turnRoundLines(state);
  if (turns.length > 0) {
    blocks.push('## Speaking rounds');
    blocks.push(turns.join('\n'));
  }

  const processLines = processChangeLines(state);
  if (processLines.length > 0) {
    blocks.push('## Process changes');
    blocks.push(processLines.join('\n'));
  }

  return `${blocks.join('\n\n')}\n`;
}
