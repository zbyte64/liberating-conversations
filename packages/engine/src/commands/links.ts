/**
 * Links between two cards of a notes artifact.
 */
import { writerRefusal, writeStep } from './artifacts.js';
import { type CommandContext, reject } from './shared.js';
import type { Artifact, Command, CommandResult, SessionMember, SessionState } from '../model.js';
import { memberOf } from '../state/index.js';

/** Whether a live (not torn off) card with this noteId sits on the artifact in the step. */
export function liveCard(
  state: SessionState,
  stepId: string,
  artifactId: string,
  noteId: string,
): boolean {
  return liveCardOf(state, stepId, artifactId, noteId) !== undefined;
}

/** One join between two cards of the `between` notes artifact. Its text names the ends and the relation. */
interface LinkValue {
  readonly from: string;
  readonly to: string;
  readonly relation: string;
}

/** The unordered identity of a link: the same two cards with the same relation are one link. */
function linkKey(value: LinkValue): string {
  return [[value.from, value.to].sort().join('\u0000'), value.relation].join('\u0000');
}

/** The most parts one whole holds (ADR 0074 §2); a part may belong to any number of wholes. */
export const BUNDLE_PART_MAX = 12;

/** The live card (not torn off) with this noteId on the artifact in the step. */
function liveCardOf(
  state: SessionState,
  stepId: string,
  artifactId: string,
  noteId: string,
): Artifact | undefined {
  return state.artifacts.find(
    (value) =>
      value.stepId === stepId &&
      value.artifactId === artifactId &&
      value.noteId === noteId &&
      value.deleted !== true,
  );
}

/**
 * Join two live cards with a relation (contract §1.2). The link is a card of its own: its noteId is
 * the host's next seq, so `deleteNote` can unlink it like any card.
 */
export function link(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'link' }>,
  context: CommandContext,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared || declared.kind !== 'links') {
    return reject('unknown-artifact', `this step collects no links under ${command.artifactId}`);
  }
  const sender = memberOf(state, from) as SessionMember;
  // Safety boundary (ADR 0073 §2): `agents-excluded` stays keyed on the agent flag.
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const refused = writerRefusal(state, step, declared, sender, from);
  if (refused) return refused;
  if ((declared.relations as readonly string[] | undefined)?.includes(command.relation) !== true) {
    return reject('invalid', `${command.relation} is not a relation of ${declared.id}`);
  }
  if (command.from === command.to) return reject('invalid', 'a link joins two different cards');
  const between = declared.between ?? '';
  for (const noteId of [command.from, command.to]) {
    if (!liveCard(state, step.id, between, noteId)) {
      return reject('unknown-note', `no live card ${noteId} on ${between}`);
    }
  }
  const value: LinkValue = { from: command.from, to: command.to, relation: command.relation };
  const key = linkKey(value);
  const existing = state.artifacts.flatMap((artifact) =>
    artifact.stepId === step.id && artifact.artifactId === declared.id && artifact.deleted !== true
      ? [JSON.parse(artifact.text) as LinkValue]
      : [],
  );
  if (existing.some((other) => linkKey(other) === key)) {
    return reject('invalid', 'these two cards are already linked that way');
  }
  if (command.relation === 'part-of') {
    // `from` is the part and `to` the whole (ADR 0074 §2). With a wholes zone, the whole sits in
    // it and the part does not, so a bundle is never part of a bundle.
    if (declared.wholes !== undefined) {
      const part = liveCardOf(state, step.id, between, command.from);
      const whole = liveCardOf(state, step.id, between, command.to);
      if (whole?.zone !== declared.wholes || part?.zone === declared.wholes) {
        return reject('invalid', 'a part-of link joins a card outside the bundles to a bundle');
      }
    }
    const parts = existing.filter(
      (other) => other.relation === 'part-of' && other.to === command.to,
    ).length;
    if (parts >= BUNDLE_PART_MAX) {
      return reject('invalid', `a bundle holds at most ${BUNDLE_PART_MAX} parts`);
    }
  }
  const artifact: Artifact = {
    stepId: step.id,
    artifactId: declared.id,
    owner: from,
    scope: declared.scope,
    text: JSON.stringify(value),
    noteId: `n${state.seq + 1}`,
    updatedAt: context.now,
  };
  return { ok: true, events: [{ type: 'artifactPosted', artifact }] };
}
