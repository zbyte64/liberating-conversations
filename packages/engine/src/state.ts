/**
 * Pure state: creating a session, applying one event, and taking/restoring snapshots.
 *
 * `applyEvent` is a total function of (state, event): it never reads a clock, never throws
 * for a well-formed event, and returns the next state. That is what makes event sourcing
 * honest here — the same events in the same order always give the same state, which
 * `test/engine.test.ts` proves by replaying a session onto a snapshot and comparing.
 *
 * A session walks its string: `sessionStarted` → steps of entry 0 → `summarized` (the screen
 * between two structures) → steps of entry 1 → … → a closing summary with `last: true`.
 * A single structure is a string of one entry, so there is one path, not two.
 */
import type {
  Artifact,
  Event,
  Group,
  GroupingHistory,
  LsStringPlan,
  PendingKnock,
  SessionMember,
  SessionState,
  StepPosition,
} from './model.js';

/** The mutable working shape the reducer fills in before freezing the result. */
type Draft = {
  -readonly [Key in keyof SessionState]: SessionState[Key];
};

/**
 * The string a session carries before `start` replaces it. It has no structures, so a command
 * that needs one answers `unknown-structure` until the session starts — the same path as a
 * session whose start was never broadcast.
 */
export function emptyString(): LsStringPlan {
  return {
    id: 'none',
    title: 'No string yet',
    summary: 'The session has not started.',
    invitation: 'What shall we work on?',
    steps: [],
    structures: [],
  };
}

/** The initial state of a session that has not started yet. */
export function createSession(options: {
  readonly sessionId: string;
  readonly stateHost: string;
}): SessionState {
  return {
    sessionId: options.sessionId,
    string: emptyString(),
    stateHost: options.stateHost,
    roster: [],
    lobby: [],
    stringIndex: null,
    current: null,
    groups: [],
    artifacts: [],
    timer: null,
    summary: null,
    pastGroups: [],
    stopped: false,
    banned: [],
    updatedAt: 0,
    seq: 0,
  };
}

/** Deep copy, so no caller can mutate a state it handed to another (or to a snapshot). */
export function cloneState(state: SessionState): SessionState {
  return {
    ...state,
    string: cloneString(state.string),
    roster: state.roster.map((member) => ({ ...member, capabilities: [...member.capabilities] })),
    lobby: state.lobby.map((knock) => ({ ...knock, requested: [...knock.requested] })),
    current: state.current ? { ...state.current } : null,
    groups: cloneGroups(state.groups),
    artifacts: state.artifacts.map((artifact) => ({ ...artifact })),
    timer: state.timer ? { ...state.timer } : null,
    summary: state.summary
      ? {
          ...state.summary,
          artifacts: state.summary.artifacts.map((artifact) => ({ ...artifact })),
        }
      : null,
    pastGroups: state.pastGroups.map((history) =>
      history.target ? withTarget(cloneGroups(history), history.target) : cloneGroups(history),
    ),
    banned: [...state.banned],
  };
}

function cloneGroups(groups: readonly Group[]): Group[] {
  return groups.map((group) => ({ ...group, members: [...group.members] }));
}

/** A clone of `groups` that also records which step the grouping belonged to. */
function withTarget(
  groups: Group[],
  target: NonNullable<GroupingHistory['target']>,
): GroupingHistory {
  return Object.assign(groups, { target });
}

function cloneString(string: LsStringPlan): LsStringPlan {
  return {
    ...string,
    steps: string.steps.map((step) => ({
      ...step,
      carryOver: step.carryOver.map((carry) => ({ ...carry })),
    })),
    structures: string.structures.map((structure) => ({
      ...structure,
      attribution: { ...structure.attribution },
      steps: structure.steps.map((step) => ({
        ...step,
        grouping: { ...step.grouping },
        artifacts: step.artifacts.map((artifact) => ({ ...artifact })),
      })),
      ...(structure.summaryScreen ? { summaryScreen: { ...structure.summaryScreen } } : {}),
    })),
  };
}

/** Apply one event at host time `at`; returns the new state (the input is not mutated). */
export function applyEvent(state: SessionState, event: Event, at: number): SessionState {
  const next: Draft = cloneState(state);
  next.updatedAt = at;
  switch (event.type) {
    case 'memberJoined': {
      const others = next.roster.filter((member) => member.peer !== event.member.peer);
      next.roster = [...others, { ...event.member, capabilities: [...event.member.capabilities] }];
      next.lobby = next.lobby.filter((knock) => knock.peer !== event.member.peer);
      next.banned = next.banned.filter((peer) => peer !== event.member.peer);
      return next;
    }
    case 'lobbyJoined': {
      if (next.roster.some((member) => member.peer === event.knock.peer)) return next;
      if (next.banned.includes(event.knock.peer)) return next;
      const others = next.lobby.filter((knock) => knock.peer !== event.knock.peer);
      next.lobby = [...others, { ...event.knock, requested: [...event.knock.requested] }];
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
      // Nothing in the session depends on it yet: which structures run is fixed by
      // `sessionStarted` (the string), and the visible name of a setting is configuration.
      return next;
    }
    case 'sessionStarted': {
      next.string = event.string;
      next.stringIndex = event.stringIndex;
      next.current = { structureId: event.structureId, stepIndex: event.stepIndex };
      next.groups = cloneGroups(event.groups);
      next.artifacts = event.artifacts.map((artifact) => ({ ...artifact }));
      next.timer = event.timer ? { ...event.timer } : null;
      next.summary = null;
      next.pastGroups = [];
      next.stopped = false;
      return next;
    }
    case 'stepStarted': {
      const position: StepPosition = {
        structureId: event.structureId,
        stepIndex: event.stepIndex,
      };
      if (event.from === 'step' || event.from === 'round') {
        // The grouping that just ended becomes the history of the step it was played in: a
        // rotation avoids the rounds of its own step, not the groupings of other steps.
        if (next.groups.length > 0) {
          // A *round* transition stays in one step: the grouping being replaced is the step's
          // own earlier round, and a *step* transition leaves its grouping with the step it was
          // played in. Both are what `ended` names.
          next.pastGroups = [
            ...next.pastGroups,
            withTarget(cloneGroups(next.groups), {
              stringIndex: event.ended.stringIndex,
              structureId: event.ended.structureId,
              stepIndex: event.ended.stepIndex,
            }),
          ];
        }
      }
      if (event.from === 'next' || event.from === 'start') next.pastGroups = [];
      next.stringIndex = event.stringIndex;
      next.current = position;
      next.timer = event.timer ? { ...event.timer } : null;
      next.groups = cloneGroups(event.groups);
      next.artifacts = event.artifacts.map((artifact) => ({ ...artifact }));
      next.summary = null;
      return next;
    }
    case 'summarized': {
      next.summary = {
        ...event.summary,
        artifacts: event.summary.artifacts.map((artifact) => ({ ...artifact })),
      };
      // The structure is over: no step is running while the summary is up.
      next.current = null;
      next.groups = [];
      next.timer = null;
      if (event.summary.last) next.stopped = true;
      return next;
    }
    case 'timerChanged': {
      next.timer = event.timer ? { ...event.timer } : null;
      return next;
    }
    case 'groupingChanged': {
      next.groups = cloneGroups(event.groups);
      return next;
    }
    case 'artifactPosted': {
      next.artifacts = upsertArtifact(next.artifacts, event.artifact);
      return next;
    }
    case 'voted': {
      next.artifacts = upsertArtifact(next.artifacts, event.artifact);
      return next;
    }
  }
}

/** Replace the value with the same (step, artifact, owner), or add it. */
function upsertArtifact(artifacts: readonly Artifact[], artifact: Artifact): Artifact[] {
  const others = artifacts.filter(
    (candidate) =>
      !(
        candidate.stepId === artifact.stepId &&
        candidate.artifactId === artifact.artifactId &&
        candidate.owner === artifact.owner
      ),
  );
  return [...others, { ...artifact }];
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
