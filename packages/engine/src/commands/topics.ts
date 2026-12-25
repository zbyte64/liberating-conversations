/**
 * Topic board cards: their outcome and time box.
 */
import { ownCard } from './notes.js';
import { type CommandContext, reject } from './shared.js';
import { proposalVersionOf } from '../consent.js';
import type {
  Artifact,
  Command,
  CommandResult,
  RejectionReason,
  SessionState,
  StepPlan,
} from '../model.js';

/** The outcome tags a topic card may carry (ADR 0053). */
const TOPIC_OUTCOMES: readonly string[] = ['report', 'explore', 'decide'];

/** The sender's own live card on a topic board, or why it cannot be edited. */
function ownTopicCard(
  state: SessionState,
  from: string,
  artifactId: string,
  noteId: string,
):
  | { readonly ok: true; readonly artifact: Artifact; readonly step: StepPlan }
  | { readonly ok: false; readonly reason: RejectionReason; readonly detail: string } {
  const found = ownCard(state, from, artifactId, noteId, ['notes']);
  if (!found.ok) return found;
  const declared = found.step.artifacts.find((artifact) => artifact.id === artifactId);
  if (declared?.topic !== true) {
    return {
      ok: false,
      reason: 'invalid',
      detail: `the artifact ${artifactId} does not take a topic outcome or time box`,
    };
  }
  return found;
}

/**
 * Set or clear the outcome tag on the sender's own topic card (ADR 0053). Only the
 * card's author may move its tag; a facilitator has no special right over it.
 */
export function setTopicOutcome(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'setTopicOutcome' }>,
  context: CommandContext,
): CommandResult {
  const found = ownTopicCard(state, from, command.artifactId, command.noteId);
  if (!found.ok) return found;
  if (command.outcome !== null && !TOPIC_OUTCOMES.includes(command.outcome)) {
    return reject('invalid', 'a topic outcome is report, explore or decide');
  }
  if ((found.artifact.outcome ?? null) === command.outcome) return { ok: true, events: [] };
  const declared = found.step.artifacts.find((artifact) => artifact.id === command.artifactId);
  const version =
    declared?.versioned === true ? proposalVersionOf(found.artifact) + 1 : found.artifact.version;
  const revision =
    version !== undefined
      ? { version, ...(declared?.versioned === true ? { confirmedVersion: version } : {}) }
      : {};
  if (command.outcome === null) {
    const { outcome: _outcome, ...rest } = found.artifact;
    return {
      ok: true,
      events: [
        { type: 'topicUpdated', artifact: { ...rest, ...revision, updatedAt: context.now } },
      ],
    };
  }
  return {
    ok: true,
    events: [
      {
        type: 'topicUpdated',
        artifact: {
          ...found.artifact,
          outcome: command.outcome,
          ...revision,
          updatedAt: context.now,
        },
      },
    ],
  };
}

/**
 * Set or clear the time box in minutes on the sender's own topic card (ADR 0053). The
 * bounds mirror the topic schema: whole minutes from 1 to 120.
 */
export function setTopicTimeBox(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'setTopicTimeBox' }>,
  context: CommandContext,
): CommandResult {
  const found = ownTopicCard(state, from, command.artifactId, command.noteId);
  if (!found.ok) return found;
  if (
    command.minutes !== null &&
    (!Number.isInteger(command.minutes) || command.minutes < 1 || command.minutes > 120)
  ) {
    return reject('invalid', 'a topic time box is a whole number of minutes from 1 to 120');
  }
  if ((found.artifact.timeBoxMinutes ?? null) === command.minutes) return { ok: true, events: [] };
  const declared = found.step.artifacts.find((artifact) => artifact.id === command.artifactId);
  const version =
    declared?.versioned === true ? proposalVersionOf(found.artifact) + 1 : found.artifact.version;
  const revision =
    version !== undefined
      ? { version, ...(declared?.versioned === true ? { confirmedVersion: version } : {}) }
      : {};
  if (command.minutes === null) {
    const { timeBoxMinutes: _minutes, ...rest } = found.artifact;
    return {
      ok: true,
      events: [
        { type: 'topicUpdated', artifact: { ...rest, ...revision, updatedAt: context.now } },
      ],
    };
  }
  return {
    ok: true,
    events: [
      {
        type: 'topicUpdated',
        artifact: {
          ...found.artifact,
          timeBoxMinutes: command.minutes,
          ...revision,
          updatedAt: context.now,
        },
      },
    ],
  };
}
