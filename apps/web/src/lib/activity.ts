/**
 * The session's activity log (Phase 6): a *derived* view over the numbered events, never new
 * state. Every delegated action is already an event with a `by`, so the log the host keeps
 * (and the one every participant applies) is the only record needed — which is why it
 * survives a state-host migration and needs no export of its own.
 *
 * Pure and dependency-free beyond the engine's types: the room page renders it, the bridge
 * serves it over MCP, and both read the same sentences.
 */
import type { SequencedEvent, SessionState } from '@libcon/engine';

/** What kind of act an entry records, for the UI's grouping and its own footnotes. */
export type ActivityKind =
  | 'admit'
  | 'deny'
  | 'grant'
  | 'revoke'
  | 'kick'
  | 'settings'
  | 'proposal'
  | 'step'
  | 'agent-action';

/** One line of the activity log. */
export interface ActivityEntry {
  readonly seq: number;
  /** Host-clock timestamp of the event. */
  readonly at: number;
  /** The peer that caused it. */
  readonly actor: string;
  /** Their display name (the peer id when they are no longer in the roster). */
  readonly actorName: string;
  readonly text: string;
  readonly kind: ActivityKind;
  /** True when the actor is an agent: the UI badges these entries. */
  readonly agent: boolean;
}

/** How many entries the log keeps by default. */
export const ACTIVITY_LIMIT = 100;

/**
 * Map the numbered events to sentences, newest first.
 *
 * The quiet events are dropped on purpose: a note, a vote, a timer change or a group reshuffle
 * is the session's own content, and the log is the room's memory of *decisions* (who was let
 * in, who was granted what, who proposed what). A room that wants the rest reads its export.
 */
export function activityOf(
  state: SessionState,
  log: readonly SequencedEvent[],
  limit = ACTIVITY_LIMIT,
): ActivityEntry[] {
  const nameOf = (peer: string): string =>
    state.roster.find((member) => member.peer === peer)?.name ?? peer;
  const isAgent = (peer: string): boolean =>
    state.roster.find((member) => member.peer === peer)?.agent === true;
  const structureTitle = (id: string): string =>
    state.string.structures.find((structure) => structure.id === id)?.title ?? id;
  const stepTitle = (structureId: string, stepIndex: number): string => {
    const structure = state.string.structures.find((candidate) => candidate.id === structureId);
    return structure?.steps[stepIndex]?.title ?? `step ${stepIndex + 1}`;
  };

  const entries: ActivityEntry[] = [];
  const push = (event: SequencedEvent, kind: ActivityKind, text: string): void => {
    entries.push({
      seq: event.seq,
      at: event.at,
      actor: event.by,
      actorName: nameOf(event.by),
      text,
      kind,
      agent: isAgent(event.by),
    });
  };

  for (const sequenced of log) {
    const event = sequenced.event;
    const actor = nameOf(sequenced.by);
    switch (event.type) {
      case 'memberJoined': {
        const someoneElse = event.member.peer !== sequenced.by;
        push(
          sequenced,
          'admit',
          someoneElse ? `${actor} admitted ${event.member.name}` : `${event.member.name} joined`,
        );
        break;
      }
      case 'lobbyDenied':
        push(sequenced, 'deny', `${actor} denied ${event.peer}`);
        break;
      case 'kicked':
        push(sequenced, 'kick', `${actor} removed ${nameOf(event.peer)}`);
        break;
      case 'capabilitiesGranted':
        push(
          sequenced,
          'grant',
          `${actor} granted ${event.capabilities.join(', ')} to ${nameOf(event.peer)}`,
        );
        break;
      case 'capabilitiesRevoked':
        push(
          sequenced,
          'revoke',
          `${actor} revoked ${event.capabilities.join(', ')} from ${nameOf(event.peer)}`,
        );
        break;
      case 'settingsChanged':
        push(sequenced, 'settings', `${actor} changed session settings`);
        break;
      case 'stringProposed':
        push(sequenced, 'proposal', `${actor} proposed a string: ${event.proposal.string.title}`);
        break;
      case 'proposalAccepted':
        push(sequenced, 'proposal', `${actor} accepted the proposal ${event.proposalId}`);
        break;
      case 'proposalRejected':
        push(sequenced, 'proposal', `${actor} rejected the proposal ${event.proposalId}`);
        break;
      case 'artifactsClustered':
      case 'artifactTagged':
        push(sequenced, 'agent-action', `${actor} organized ${event.artifactId}`);
        break;
      case 'sessionStarted':
        push(sequenced, 'step', `${actor} started ${structureTitle(event.structureId)}`);
        break;
      case 'stepStarted':
        push(
          sequenced,
          'step',
          `${actor} moved to ${stepTitle(event.structureId, event.stepIndex)}`,
        );
        break;
      case 'summarized':
        push(sequenced, 'step', `${actor} finished ${structureTitle(event.summary.structureId)}`);
        break;
      default:
        // Notes, votes, timers, groupings and roster churn are content, not decisions.
        break;
    }
  }

  return entries.slice(-limit).reverse();
}

/** The newest decision worth announcing loudly: an admission, a grant, a revocation, a kick. */
export function announcementOf(entries: readonly ActivityEntry[]): ActivityEntry | null {
  return (
    entries.find(
      (entry) =>
        entry.kind === 'admit' ||
        entry.kind === 'grant' ||
        entry.kind === 'revoke' ||
        entry.kind === 'kick',
    ) ?? null
  );
}
