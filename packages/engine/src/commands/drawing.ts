/**
 * Drawings: shared checks, adding a mark and undoing the last one.
 */
import { writerRefusal, writeStep } from './artifacts.js';
import { type CommandContext, currentStructure, reject } from './shared.js';
import { capacityRefusal, decodeMark, decodeMarks, inkAllowance, type Mark } from '../drawing.js';
import type {
  Artifact,
  Command,
  CommandResult,
  RejectionReason,
  SessionMember,
  SessionState,
  StepPlan,
} from '../model.js';
import { isAssemblyMember } from '../assembly.js';
import { isGuestMember, memberOf } from '../state/index.js';

/** Number of distinct drawing artifacts the current structure declares (the ink share's divisor). */
function drawingCount(state: SessionState): number {
  const structure = currentStructure(state);
  const ids = new Set(
    (structure?.steps ?? []).flatMap((step) =>
      step.artifacts
        .filter((artifact) => artifact.kind === 'drawing')
        .map((artifact) => artifact.id),
    ),
  );
  return ids.size;
}

/** The drawing the sender writes on, after the shared checks (kind, visibility, writer). */
function drawingWrite(
  state: SessionState,
  from: string,
  artifactId: string,
):
  | { readonly ok: true; readonly step: StepPlan; readonly current: Artifact | undefined }
  | { readonly ok: false; readonly reason: RejectionReason; readonly detail: string } {
  const step = writeStep(state, from, artifactId);
  if (!step) return { ok: false, reason: 'no-session', detail: 'the session has not started' };
  const declared = step.artifacts.find((artifact) => artifact.id === artifactId);
  if (!declared || declared.kind !== 'drawing') {
    return {
      ok: false,
      reason: 'unknown-artifact',
      detail: `this step collects no drawing under ${artifactId}`,
    };
  }
  const sender = memberOf(state, from) as SessionMember;
  // Safety boundary (ADR 0073 §2): agents-excluded stays keyed on the agent flag.
  if (sender.agent && step.visibility === 'agents-excluded') {
    return {
      ok: false,
      reason: 'agents-excluded',
      detail: 'this step keeps its content away from agents',
    };
  }
  const refused = writerRefusal(state, step, declared, sender, from);
  if (refused) return refused;
  const current = state.artifacts.find(
    (artifact) =>
      artifact.stepId === step.id && artifact.artifactId === artifactId && artifact.owner === from,
  );
  return { ok: true, step, current };
}

/**
 * Add one stroke or stamp to the sender's drawing (contract §1.4, §2.4). The drawing's text is its
 * marks joined with `;`; a mark that would overfill the page or the ink is refused.
 */
export function draw(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'draw' }>,
  context: CommandContext,
): CommandResult {
  const write = drawingWrite(state, from, command.artifactId);
  if (!write.ok) return write;
  const mark: Mark | null = decodeMark(command.mark);
  if (mark === null) return reject('invalid', 'not a drawing mark');
  const text = write.current?.text ?? '';
  const held = decodeMarks(text) ?? [];
  if (capacityRefusal(held, mark) !== null) return reject('invalid', 'the page is full');
  const value = text === '' ? command.mark : `${text};${command.mark}`;
  // Participation (ADR 0073 §2): the ink budget counts the room's deciding members.
  const humans = state.roster.filter(
    (member) => isAssemblyMember(state, member) && !isGuestMember(member),
  ).length;
  if (value.length > inkAllowance(humans, drawingCount(state))) {
    return reject('invalid', 'out of ink');
  }
  const artifact: Artifact = {
    stepId: write.step.id,
    artifactId: command.artifactId,
    owner: from,
    scope: 'participant',
    text: value,
    updatedAt: context.now,
  };
  return { ok: true, events: [{ type: 'artifactPosted', artifact }] };
}

/** Remove the sender's last mark from their drawing; an empty drawing has an empty value. */
export function undoMark(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'undoMark' }>,
  context: CommandContext,
): CommandResult {
  const write = drawingWrite(state, from, command.artifactId);
  if (!write.ok) return write;
  const text = write.current?.text ?? '';
  if (text === '') return reject('invalid', 'there is no mark to undo');
  const marks = text.split(';');
  marks.pop();
  const artifact: Artifact = {
    stepId: write.step.id,
    artifactId: command.artifactId,
    owner: from,
    scope: 'participant',
    text: marks.join(';'),
    updatedAt: context.now,
  };
  return { ok: true, events: [{ type: 'artifactPosted', artifact }] };
}
