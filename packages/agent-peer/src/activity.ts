/**
 * The session's activity log (Phase 6): a *derived* view over the numbered events, never new
 * state. Every delegated action is already an event with a `by`, so the log the host keeps
 * (and the one every participant applies) is the only record needed — which is why it
 * survives a state-host migration and needs no export of its own.
 *
 * Pure and dependency-free beyond the engine's types: the room page renders it, the bridge
 * serves it over MCP, and both read the same sentences.
 */
import {
  agreementPhrase,
  EXPANSION_RULE,
  processChangeLabel,
  type SequencedEvent,
  type SessionState,
} from '@libcon/engine';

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
  | 'reach'
  | 'agent-action'
  | 'host';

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
  /** Who each peer is, as the log names them: a removed or denied person has left the roster. */
  const people = new Map<string, { readonly name: string; readonly agent: boolean }>();
  // A peer the log cannot name (its join is older than the history this browser holds) is
  // "someone": a socket id means nothing to a person reading the room's memory.
  const nameOf = (peer: string): string =>
    people.get(peer)?.name ??
    state.roster.find((member) => member.peer === peer)?.name ??
    'someone';
  const structureTitle = (id: string): string =>
    state.string.structures.find((structure) => structure.id === id)?.title ?? id;
  const stepTitle = (structureId: string, stepIndex: number): string => {
    const structure = state.string.structures.find((candidate) => candidate.id === structureId);
    return structure?.steps[stepIndex]?.title ?? `step ${stepIndex + 1}`;
  };
  const stepTitleOfId = (stepId: string): string => {
    const current =
      state.current === null
        ? undefined
        : state.string.structures.find((candidate) => candidate.id === state.current?.structureId);
    const step =
      current?.steps.find((candidate) => candidate.id === stepId) ??
      state.string.structures
        .flatMap((structure) => structure.steps)
        .find((candidate) => candidate.id === stepId);
    return step?.title ?? stepId;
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
      agent:
        people.get(event.by)?.agent ??
        state.roster.find((member) => member.peer === event.by)?.agent === true,
    });
  };
  const pushRoom = (event: SequencedEvent, text: string): void => {
    entries.push({
      seq: event.seq,
      at: event.at,
      actor: 'room-agreement',
      actorName: 'the room’s agreement',
      text,
      kind: 'step',
      agent: false,
    });
  };
  /**
   * The effect events of an agreed process change share the answerer's `by` and `at`; remember
   * that until the move/summary/next-change it produced, so the log credits the room, not the
   * last person who clicked agree.
   */
  let processEffect: { readonly by: string; readonly at: number } | null = null;

  /** Who was a member already: a later `memberJoined` for them is a rename or an upsert. */
  const members = new Set<string>();
  for (const sequenced of log) {
    const event = sequenced.event;
    if (
      processEffect !== null &&
      (sequenced.by !== processEffect.by || sequenced.at !== processEffect.at)
    ) {
      processEffect = null;
    }
    // Learn names before naming anyone: a peer's own join, knock, or socket change comes first.
    if (event.type === 'memberJoined') {
      people.set(event.member.peer, { name: event.member.name, agent: event.member.agent });
    } else if (event.type === 'lobbyJoined') {
      people.set(event.knock.peer, { name: event.knock.name, agent: event.knock.agent });
    } else if (event.type === 'identityChanged') {
      if (members.has(event.from)) members.add(event.peer);
      const before = people.get(event.from);
      if (before) people.set(event.peer, { name: event.name ?? before.name, agent: before.agent });
    }
    const actor = nameOf(sequenced.by);
    switch (event.type) {
      case 'memberJoined': {
        if (members.has(event.member.peer)) break;
        members.add(event.member.peer);
        // An actor who is nobody in the room (the engine's own `'host'` label: the browser that
        // opened the room, a returning seat) let nobody in: that person joined.
        const known =
          people.has(sequenced.by) || state.roster.some((member) => member.peer === sequenced.by);
        const admittedBy = known && event.member.peer !== sequenced.by ? actor : undefined;
        const watcher =
          state.assembly === 'agents' && event.member.agent !== true ? ' (watcher)' : '';
        const assemblyMember =
          state.assembly === 'agents' &&
          event.member.agent === true &&
          event.member.model !== undefined
            ? ` (${event.member.model}${event.member.operator !== undefined ? `, operator: ${event.member.operator}` : ''})`
            : '';
        const memberLabel = `${event.member.name}${watcher}${assemblyMember}`;
        push(
          sequenced,
          'admit',
          admittedBy ? `${admittedBy} admitted ${memberLabel}` : `${memberLabel} joined`,
        );
        break;
      }
      case 'lobbyDenied':
        push(sequenced, 'deny', `${actor} denied ${event.name ?? nameOf(event.peer)}`);
        break;
      case 'kicked': {
        if (processEffect !== null) {
          // The `kicked` half of a room-agreed removal is logged by `memberRemoved`.
          processEffect = null;
          break;
        }
        const suspended = log.some(
          (other) =>
            other.event.type === 'memberSuspended' &&
            other.event.suspension.member === event.peer &&
            other.at === sequenced.at &&
            other.by === sequenced.by,
        );
        push(
          sequenced,
          'kick',
          suspended
            ? `${actor} suspended ${event.name ?? nameOf(event.peer)} while the group decides on removal`
            : `${actor} removed ${event.name ?? nameOf(event.peer)}`,
        );
        break;
      }
      case 'memberSuspended':
        // The kick line above already names the suspension.
        break;
      case 'suspensionLifted':
        push(
          sequenced,
          'kick',
          event.reason === 'withdrawn'
            ? `${actor} withdrew the removal question; ${event.name}’s suspension lifts and the seat works again`
            : `${actor} objected; ${event.name}’s suspension lifts and the seat works again`,
        );
        break;
      case 'removalResponded':
        push(sequenced, 'proposal', `${nameOf(event.peer)} was heard on their removal`);
        break;
      case 'memberRemoved':
        if (processEffect !== null) {
          pushRoom(sequenced, `${event.name} is removed until ${event.review}`);
        } else {
          push(sequenced, 'kick', `${actor} removed ${event.name} until ${event.review}`);
        }
        break;
      case 'removalRenewed':
        if (processEffect !== null) {
          pushRoom(
            sequenced,
            `${event.name ?? nameOf(event.member)}’s removal is renewed until ${event.review}`,
          );
          processEffect = null;
        } else {
          push(
            sequenced,
            'proposal',
            `${actor} renewed ${event.name ?? nameOf(event.member)}’s removal until ${event.review}`,
          );
        }
        break;
      case 'removalLifted':
        if (processEffect !== null) {
          pushRoom(sequenced, `${event.name ?? nameOf(event.member)}’s removal is lifted`);
          processEffect = null;
        } else {
          push(
            sequenced,
            'proposal',
            `${actor} lifted ${event.name ?? nameOf(event.member)}’s removal`,
          );
        }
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
      case 'roomHostActing':
        push(
          sequenced,
          'host',
          `${nameOf(event.acting)} is hosting while ${nameOf(event.owner)} is away`,
        );
        break;
      case 'roomHostReturned':
        push(sequenced, 'host', `${nameOf(event.owner)} is back and hosting again`);
        break;
      case 'settingsChanged':
        push(sequenced, 'settings', `${actor} changed session settings`);
        break;
      case 'frameAnswered': {
        const option =
          event.option === null
            ? 'cleared their answer'
            : event.option === 'agree'
              ? 'agreed'
              : event.option === 'not-yet'
                ? 'answered not yet'
                : 'objected';
        push(
          sequenced,
          'proposal',
          event.relayedBy === undefined
            ? `${actor} ${option} on the frame`
            : `${nameOf(event.peer)} ${option} on the frame (relayed by ${actor})`,
        );
        break;
      }
      case 'frameAgreed':
        pushRoom(
          sequenced,
          state.assembly === 'agents'
            ? `${agreementPhrase(state, event.agreedBy.length).replace(/^a/, 'A')} on the frame`
            : 'The room agreed the frame',
        );
        break;
      case 'frameAmended':
        push(
          sequenced,
          'proposal',
          `${actor} amended the frame (version ${event.version}); answers cleared`,
        );
        break;
      case 'frameRuleSet':
        push(
          sequenced,
          'proposal',
          event.rule === null
            ? `${actor} dropped the frame’s lazy-consent clause`
            : `${actor} set the frame’s lazy-consent clause`,
        );
        break;
      case 'processProposed':
        push(
          sequenced,
          'proposal',
          `${actor} proposed a process change: ${processChangeLabel(state, event.change)}`,
        );
        break;
      case 'processAnswered': {
        const change = (state.processChanges ?? []).find(
          (candidate) => candidate.id === event.changeId,
        );
        if (change !== undefined) {
          const option =
            event.option === null
              ? 'cleared their answer'
              : event.option === 'agree'
                ? 'agreed'
                : event.option === 'not-yet'
                  ? 'answered not yet'
                  : 'objected';
          // A relayed answer is the person's own; the relayer stays the entry's actor (ADR 0062).
          push(
            sequenced,
            'proposal',
            event.relayedBy === undefined
              ? `${actor} ${option} on: ${processChangeLabel(state, change)}`
              : `${nameOf(event.peer)} ${option} on: ${processChangeLabel(state, change)} (relayed by ${actor})`,
          );
        }
        break;
      }
      case 'processWithdrawn': {
        const change = (state.processChanges ?? []).find(
          (candidate) => candidate.id === event.changeId,
        );
        push(
          sequenced,
          'proposal',
          change === undefined
            ? `${actor} withdrew a process change`
            : `${actor} withdrew: ${processChangeLabel(state, change)}`,
        );
        break;
      }
      case 'processBlocked':
        processEffect = null;
        push(sequenced, 'proposal', `The agreed process change cannot apply yet: ${event.detail}`);
        break;
      case 'processApplied': {
        const change = (state.processChanges ?? []).find(
          (candidate) => candidate.id === event.changeId,
        );
        if (event.appliedBy === 'protects-members') {
          push(
            sequenced,
            'proposal',
            change === undefined
              ? `${actor} applied a protective process change at once`
              : `${actor} applied at once (protects members): ${processChangeLabel(state, change)}`,
          );
        } else if (state.assembly === 'agents') {
          const by = event.agreedBy.length;
          pushRoom(
            sequenced,
            change === undefined
              ? `${agreementPhrase(state, by).replace(/^a/, 'A')}: a process change`
              : `${agreementPhrase(state, by).replace(/^a/, 'A')}: ${processChangeLabel(state, change)}`,
          );
        } else {
          pushRoom(
            sequenced,
            change === undefined
              ? 'The room agreed to a process change'
              : `The room agreed to: ${processChangeLabel(state, change)}`,
          );
        }
        processEffect =
          change === undefined ||
          change.kind === 'skip' ||
          change.kind === 'repeat' ||
          change.kind === 'next-structure' ||
          change.kind === 'remove-member' ||
          change.kind === 'renew-removal' ||
          change.kind === 'lift-removal' ||
          change.kind === 'rebind-seat'
            ? { by: sequenced.by, at: sequenced.at }
            : null;
        break;
      }
      case 'stringProposed':
        if (event.proposal.kind === 'agenda-expansion') {
          entries.push({
            seq: sequenced.seq,
            at: sequenced.at,
            actor: EXPANSION_RULE,
            actorName: 'the expansion rule',
            text: `The expansion rule proposed an expansion: ${event.proposal.string.title}`,
            kind: 'proposal',
            agent: false,
          });
        } else {
          push(sequenced, 'proposal', `${actor} proposed a string: ${event.proposal.string.title}`);
        }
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
      case 'sessionStarted': {
        const run = event.run ?? 1;
        if (run > 1 || event.asker !== undefined) {
          const asker = event.asker === undefined ? '' : ` ${nameOf(event.asker)} asks this time.`;
          push(sequenced, 'step', `Run ${run} started.${asker}`);
        } else {
          push(sequenced, 'step', `${actor} started ${event.string.title}`);
        }
        break;
      }
      case 'askerSet':
        push(sequenced, 'step', `${actor} named ${nameOf(event.peer)} as asker`);
        break;
      case 'stepStarted':
        if (processEffect !== null) {
          processEffect = null;
          pushRoom(
            sequenced,
            `The room’s agreed change moved to ${stepTitle(event.structureId, event.stepIndex)}`,
          );
        } else if (event.from === 'start') {
          push(
            sequenced,
            'step',
            `The room agreed the frame; ${stepTitle(event.structureId, event.stepIndex)} started`,
          );
        } else {
          push(
            sequenced,
            'step',
            `${actor} moved to ${stepTitle(event.structureId, event.stepIndex)}`,
          );
        }
        break;
      case 'reachRecorded': {
        const target = nameOf(event.peer);
        push(
          sequenced,
          'reach',
          event.kind === 'nudge'
            ? `${actor} reminded ${target} (step ${stepTitleOfId(event.stepId)})`
            : `${actor} sent ${target} a digest`,
        );
        break;
      }
      case 'summarized':
        if (processEffect !== null) {
          processEffect = null;
          pushRoom(
            sequenced,
            `The room’s agreed change finished ${structureTitle(event.summary.structureId)}`,
          );
        } else {
          push(sequenced, 'step', `${actor} finished ${structureTitle(event.summary.structureId)}`);
        }
        break;
      case 'nextChanged': {
        const upcoming = event.string.steps[event.stringIndex]?.structureId ?? '';
        const title =
          event.string.structures.find((plan) => plan.id === upcoming)?.title ?? upcoming;
        if (processEffect !== null) {
          processEffect = null;
          pushRoom(sequenced, `The room’s agreed change changed the next structure to ${title}`);
        } else {
          push(sequenced, 'step', `${actor} changed the next structure to ${title}`);
        }
        break;
      }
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
