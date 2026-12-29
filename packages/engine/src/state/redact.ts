/**
 * What an agent may see: visibility of artifacts and a redacted copy of the state.
 */
import { cloneState } from './clone.js';
import type { Draft } from './shared.js';
import { type Artifact, BOARD_STEP_ID, type Event, type SessionState } from '../model.js';
import { anonymizeScoreValues, redactFlags, redactPromptAnswers } from '../privacy.js';

/**
 * The visibility a step declares for one of its artifacts, or `undefined` when no step of the
 * carried string declares it (a value carried in from another structure).
 */
function declaredVisibility(
  state: SessionState,
  stepId: string,
  artifactId: string,
): 'all' | 'group' | 'agents-excluded' | undefined {
  // Board notes are visible to everyone, agents included (ADR 0035 §5).
  if (stepId === BOARD_STEP_ID) return 'all';
  for (const structure of state.string.structures) {
    const step = structure.steps.find((candidate) => candidate.id === stepId);
    if (step?.artifacts.some((artifact) => artifact.id === artifactId)) {
      return step.visibility ?? 'group';
    }
  }
  return undefined;
}

/** Remove group keys from one event before it reaches an agent (ADR 0069). */
export function redactEventForAgent(event: Event): Event {
  switch (event.type) {
    case 'memberJoined': {
      if (event.member.key === undefined) return event;
      const { key: _key, ...member } = event.member;
      void _key;
      return { ...event, member };
    }
    case 'lobbyJoined': {
      if (event.knock.key === undefined) return event;
      const { key: _key, ...knock } = event.knock;
      void _key;
      return { ...event, knock };
    }
    case 'identityChanged': {
      if (event.key === undefined) return event;
      const { key: _key, ...rest } = event;
      void _key;
      return rest;
    }
    case 'keyBound': {
      if (event.key === undefined) return event;
      return { type: 'keyBound', peer: event.peer, at: event.at };
    }
    case 'memberRemoved': {
      if (event.key === undefined) return event;
      const { key: _key, ...rest } = event;
      void _key;
      return rest;
    }
    case 'memberSuspended': {
      if (event.suspension.key === undefined) return event;
      const { key: _key, ...suspension } = event.suspension;
      void _key;
      return { ...event, suspension };
    }
    case 'processProposed': {
      if (event.change.key === undefined) return event;
      const { key: _key, ...change } = event.change;
      void _key;
      return { ...event, change };
    }
    default:
      return event;
  }
}

/**
 * The state an agent may be served (Phase 6 "agents excluded").
 *
 * The view filters what an agent reads live; this is the same boundary for a *snapshot*, so a
 * joiner cannot recover what a step keeps away from agents by asking for the state. Two things
 * leave: the lobby and the ban list (host-only decisions), and every artifact value whose
 * declaring step is not `all` — except the agent's own values, which it wrote itself.
 *
 * The event stream is redacted per peer only for anonymous surveys (ADR 0042, amended);
 * other `flow-event` broadcasts carry the room's whole ciphertext to everybody, so the room
 * key is the trust boundary (ADR 0028). This function is the snapshot half of the same
 * social contract as the view.
 */
export function redactForAgent(state: SessionState, agentPeer: string): SessionState {
  const next: Draft = cloneState(state);
  next.roster = next.roster.map((member) => {
    if (member.key === undefined) return member;
    const { key: _key, ...rest } = member;
    void _key;
    return rest;
  });
  next.lobby = [];
  next.removals = (state.removals ?? []).map((record) => {
    if (record.key === undefined) return record;
    const { key: _key, ...rest } = record;
    void _key;
    return rest;
  });
  next.banned = [];
  delete next.suspensions;
  // The catalogue keypair never reaches an agent (ADR 0072 §2): it signs publishes for the room.
  delete next.catalogue;
  if (next.processChanges !== undefined) {
    next.processChanges = next.processChanges.map((change) => {
      if (change.key === undefined) return change;
      const { key: _key, ...rest } = change;
      void _key;
      return rest;
    });
  }
  // A held value is its author's until released (ADR 0035 §3): an agent's snapshot obeys the
  // same boundary as its live view, including held ballots.
  const keep = (artifact: Artifact): boolean =>
    artifact.withheld === undefined &&
    (declaredVisibility(state, artifact.stepId, artifact.artifactId) === 'all' ||
      artifact.owner === agentPeer) &&
    (artifact.held !== true || artifact.owner === agentPeer);
  next.artifacts = anonymizeScoreValues(state, next.artifacts.filter(keep));
  next.outputs = anonymizeScoreValues(state, next.outputs.filter(keep));
  if (next.summary) {
    next.summary = {
      ...next.summary,
      artifacts: anonymizeScoreValues(state, next.summary.artifacts.filter(keep)),
    };
  }
  const kept = new Set(
    next.outputs.map(
      (artifact) => `${artifact.stepId}\u0000${artifact.artifactId}\u0000${artifact.owner}`,
    ),
  );
  // A cluster keeps only the members the agent may read; one that loses all of them goes.
  next.clusters = next.clusters
    .map((entry) => ({
      stepId: entry.stepId,
      artifactId: entry.artifactId,
      clusters: entry.clusters
        .map((cluster) => ({
          label: cluster.label,
          members: cluster.members.filter((member) =>
            kept.has(`${entry.stepId}\u0000${member.artifactId}\u0000${member.owner}`),
          ),
        }))
        .filter((cluster) => cluster.members.length > 0),
    }))
    .filter((entry) => entry.clusters.length > 0);
  next.tags = next.tags.filter((entry) =>
    kept.has(`${entry.stepId}\u0000${entry.artifactId}\u0000${entry.owner}`),
  );
  // A flag belongs to a value: when the value leaves, so do its flags.
  next.entryTags = next.entryTags.filter((entry) =>
    kept.has(`${entry.stepId}\u0000${entry.artifactId}\u0000${entry.owner}`),
  );
  if (next.promptAnswers !== undefined) {
    next.promptAnswers = redactPromptAnswers(next.promptAnswers, agentPeer);
  }
  if (next.flags !== undefined) next.flags = redactFlags(next.flags, agentPeer);
  return next;
}
