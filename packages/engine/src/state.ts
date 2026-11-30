/**
 * Pure state: creating a session, applying one event, and taking/restoring snapshots.
 *
 * `applyEvent` is a total function of (state, event): it never reads a clock, never throws
 * for a well-formed event, and returns the next state. That is what makes event sourcing
 * honest here — the same events in the same order always give the same state, which
 * `test/engine.test.ts` proves by replaying a session onto a snapshot and comparing.
 *
 * Snapshots are deep copies of the state at a seq. A peer that detects a gap (it receives
 * seq N + 2 while it has applied N) asks for the latest snapshot, restores it and then
 * applies events from `seq + 1`, which the engine's `snapshotRequest`/`applyFrames` helpers
 * model for callers.
 */
import type {
  Event,
  Group,
  PendingKnock,
  SessionMember,
  SessionState,
  StepPosition,
} from './model.js';

/** The mutable working shape the reducer fills in before freezing the result. */
type Draft = {
  -readonly [Key in keyof SessionState]: SessionState[Key];
};

/** The initial state of a session that has not started yet. */
export function createSession(options: {
  readonly sessionId: string;
  readonly structure: string;
  readonly stateHost: string;
}): SessionState {
  return {
    sessionId: options.sessionId,
    structure: options.structure,
    stateHost: options.stateHost,
    roster: [],
    lobby: [],
    current: null,
    groups: [],
    artifacts: [],
    timer: null,
    banned: [],
    updatedAt: 0,
    seq: 0,
  };
}

/** Deep copy, so no caller can mutate a state it handed to another (or to a snapshot). */
export function cloneState(state: SessionState): SessionState {
  return {
    ...state,
    roster: state.roster.map((member) => ({ ...member, capabilities: [...member.capabilities] })),
    lobby: state.lobby.map((knock) => ({ ...knock, requested: [...knock.requested] })),
    current: state.current ? { ...state.current } : null,
    groups: state.groups.map((group) => ({ ...group, members: [...group.members] })),
    artifacts: state.artifacts.map((artifact) => ({ ...artifact })),
    timer: state.timer ? { ...state.timer } : null,
    banned: [...state.banned],
  };
}

/** Apply one event at host time `at`; returns the new state (the input is not mutated). */
export function applyEvent(state: SessionState, event: Event, at: number): SessionState {
  const next: Draft = cloneState(state);
  next.updatedAt = at;
  switch (event.type) {
    case 'memberJoined': {
      const others = next.roster.filter((member) => member.peer !== event.member.peer);
      next.roster = [...others, event.member];
      next.lobby = next.lobby.filter((knock) => knock.peer !== event.member.peer);
      next.banned = next.banned.filter((peer) => peer !== event.member.peer);
      return next;
    }
    case 'lobbyJoined': {
      if (next.roster.some((member) => member.peer === event.knock.peer)) return next;
      if (next.banned.includes(event.knock.peer)) return next;
      const others = next.lobby.filter((knock) => knock.peer !== event.knock.peer);
      next.lobby = [...others, event.knock];
      return next;
    }
    case 'lobbyDenied': {
      next.lobby = next.lobby.filter((knock) => knock.peer !== event.peer);
      next.banned = next.banned.includes(event.peer) ? next.banned : [...next.banned, event.peer];
      return next;
    }
    case 'memberLeft': {
      next.roster = next.roster.filter((member) => member.peer !== event.peer);
      next.lobby = next.lobby.filter((knock) => knock.peer !== event.peer);
      // A person's own notes leave with them; their group keeps its id so a re-admitted peer
      // can be placed back among familiar faces.
      next.artifacts = next.artifacts.filter(
        (artifact) => artifact.owner !== event.peer || artifact.scope !== 'participant',
      );
      return next;
    }
    case 'kicked': {
      next.roster = next.roster.filter((member) => member.peer !== event.peer);
      next.lobby = next.lobby.filter((knock) => knock.peer !== event.peer);
      next.artifacts = next.artifacts.filter(
        (artifact) => artifact.owner !== event.peer || artifact.scope !== 'participant',
      );
      if (!next.banned.includes(event.peer)) next.banned = [...next.banned, event.peer];
      return next;
    }
    case 'capabilitiesGranted': {
      next.roster = next.roster.map((member) =>
        member.peer === event.peer
          ? { ...member, capabilities: unique([...member.capabilities, ...event.capabilities]) }
          : member,
      );
      return next;
    }
    case 'capabilitiesRevoked': {
      next.roster = next.roster.map((member) =>
        member.peer === event.peer
          ? {
              ...member,
              capabilities: member.capabilities.filter(
                (capability) => !event.capabilities.includes(capability),
              ),
            }
          : member,
      );
      return next;
    }
    case 'settingsChanged': {
      if (event.settings.structureId !== undefined) next.structure = event.settings.structureId;
      return next;
    }
    case 'stepStarted': {
      const position: StepPosition = {
        structureId: event.structureId,
        stepIndex: event.stepIndex,
      };
      next.current = position;
      next.timer = event.timer ? { ...event.timer } : null;
      next.groups = event.groups.map((group) => ({ ...group, members: [...group.members] }));
      next.artifacts = event.artifacts.map((artifact) => ({ ...artifact }));
      return next;
    }
    case 'timerChanged': {
      next.timer = event.timer ? { ...event.timer } : null;
      return next;
    }
    case 'groupingChanged': {
      next.groups = event.groups.map((group) => ({ ...group, members: [...group.members] }));
      return next;
    }
    case 'artifactPosted': {
      const others = next.artifacts.filter(
        (artifact) =>
          !(
            artifact.stepId === event.artifact.stepId &&
            artifact.artifactId === event.artifact.artifactId &&
            artifact.owner === event.artifact.owner
          ),
      );
      next.artifacts = [...others, { ...event.artifact }];
      return next;
    }
  }
}

/** Members of a group, as the UI shows them. */
export function groupOf(state: SessionState, peer: string): Group | undefined {
  return state.groups.find((group) => group.members.includes(peer));
}

/** The member with this peer id, if admitted. */
export function memberOf(state: SessionState, peer: string): SessionMember | undefined {
  return state.roster.find((member) => member.peer === peer);
}

/** A pending knock with this peer id, if waiting. */
export function lobbyEntryOf(state: SessionState, peer: string): PendingKnock | undefined {
  return state.lobby.find((knock) => knock.peer === peer);
}

/** Unique values, in first-seen order. */
export function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}
