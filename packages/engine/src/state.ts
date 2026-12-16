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
  LsStringPlan,
  PendingKnock,
  RotationState,
  SessionMember,
  SessionState,
  StepPosition,
} from './model.js';
import { HOST_CAPABILITIES } from './capabilities.js';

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
  /** The person the host duties were delegated from; defaults to the state host. */
  readonly roomHost?: string;
}): SessionState {
  return {
    sessionId: options.sessionId,
    string: emptyString(),
    stateHost: options.stateHost,
    roomHost: options.roomHost ?? options.stateHost,
    acting: null,
    roster: [],
    lobby: [],
    stringIndex: null,
    current: null,
    skipped: [],
    groups: [],
    artifacts: [],
    outputs: [],
    timer: null,
    summary: null,
    rotation: null,
    stopped: false,
    banned: [],
    settings: {},
    clusters: [],
    tags: [],
    entryTags: [],
    spotlights: [],
    proposals: [],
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
    skipped: [...state.skipped],
    groups: cloneGroups(state.groups),
    artifacts: state.artifacts.map((artifact) => ({ ...artifact })),
    outputs: state.outputs.map((artifact) => ({ ...artifact })),
    timer: state.timer ? { ...state.timer } : null,
    summary: state.summary
      ? {
          ...state.summary,
          artifacts: state.summary.artifacts.map((artifact) => ({ ...artifact })),
        }
      : null,
    rotation: state.rotation ? cloneRotation(state.rotation) : null,
    banned: [...state.banned],
    settings: { ...state.settings },
    clusters: state.clusters.map((entry) => ({
      stepId: entry.stepId,
      artifactId: entry.artifactId,
      clusters: entry.clusters.map((cluster) => ({
        label: cluster.label,
        members: cluster.members.map((member) => ({ ...member })),
      })),
    })),
    tags: state.tags.map((entry) => ({ ...entry, tags: [...entry.tags] })),
    entryTags: state.entryTags.map((entry) => ({ ...entry, tags: [...entry.tags] })),
    spotlights: state.spotlights.map((spotlight) => ({
      ...spotlight,
      consultants: [...spotlight.consultants],
    })),
    proposals: state.proposals.map((proposal) => ({
      ...proposal,
      string: cloneString(proposal.string),
    })),
  };
}

function cloneGroups(groups: readonly Group[]): Group[] {
  return groups.map((group) => ({ ...group, members: [...group.members] }));
}

/** A rotation state with its own arrays, so no two states share mutable data. */
function cloneRotation(rotation: RotationState): RotationState {
  return {
    ...rotation,
    seats: [...rotation.seats],
    seen: rotation.seen.map(([first, second]) => [first, second] as [string, string]),
  };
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

/**
 * Everything one socket owned moves to another: their own notes (never a group's output, which
 * belongs to the group id), their place in the current grouping and in a running rotation, and
 * the values a summary screen names. Used when a person comes back on a new socket, whether the
 * move is the identity claim itself or the admission that preceded it.
 */
function moveOwnership(state: Draft, from: string, to: string): Draft {
  state.artifacts = state.artifacts.map((artifact) =>
    artifact.owner === from && artifact.scope === 'participant'
      ? { ...artifact, owner: to }
      : artifact,
  );
  state.outputs = state.outputs.map((artifact) =>
    artifact.owner === from && artifact.scope === 'participant'
      ? { ...artifact, owner: to }
      : artifact,
  );
  state.groups = state.groups.map((group) =>
    group.members.includes(from)
      ? { ...group, members: group.members.map((peer) => (peer === from ? to : peer)) }
      : group,
  );
  if (state.rotation && state.rotation.seats.includes(from)) {
    state.rotation = cloneRotation({
      ...state.rotation,
      seats: state.rotation.seats.map((peer) => (peer === from ? to : peer)),
      seen: state.rotation.seen.map(
        ([first, second]) =>
          [first === from ? to : first, second === from ? to : second] as [string, string],
      ),
    });
  }
  if (state.summary) {
    state.summary = {
      ...state.summary,
      artifacts: state.summary.artifacts.map((artifact) =>
        artifact.owner === from && artifact.scope === 'participant'
          ? { ...artifact, owner: to }
          : artifact,
      ),
    };
  }
  return state;
}

/** Apply one event at host time `at`; returns the new state (the input is not mutated). */
export function applyEvent(state: SessionState, event: Event, at: number): SessionState {
  const next: Draft = cloneState(state);
  next.updatedAt = at;
  switch (event.type) {
    case 'memberJoined': {
      // An admission is one member per socket. Two people may share a display name, so the
      // reducer never guesses that a same-named arrival is somebody who left; a rejoin is the
      // identity claim's job (`identityChanged`), which names the previous socket.
      const others = next.roster.filter((member) => member.peer !== event.member.peer);
      next.roster = [...others, { ...event.member, capabilities: [...event.member.capabilities] }];
      next.lobby = next.lobby.filter((knock) => knock.peer !== event.member.peer);
      next.banned = next.banned.filter((peer) => peer !== event.member.peer);
      // A late joiner is appended to a running rotation's seats (see `extendedRotation`): the
      // event carries the new state, so the reducer never has to guess the seat order.
      if (event.rotation !== undefined) {
        next.rotation = event.rotation ? cloneRotation(event.rotation) : null;
      }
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
    case 'identityChanged': {
      // The person re-joining under a new relay socket: their member entry moves to the new
      // id, keeping role capabilities, admission order and kind — so the roster, their "my
      // group" and everything they wrote keep naming them.
      const previous = next.roster.find((member) => member.peer === event.from);
      if (!previous || event.from === event.peer) return next;
      // The new socket may have been admitted before its claim arrived (a reload whose knock
      // beat the identity body). Anything it owns in those seconds belongs to this person:
      // consolidate it under the old id first, so the move below carries all of it across and
      // nothing is left owned by a socket that no longer has a member entry.
      if (next.roster.some((member) => member.peer === event.peer)) {
        moveOwnership(next, event.peer, event.from);
      }
      const moved: SessionMember = {
        ...previous,
        peer: event.peer,
        joinedAt: event.at,
        ...(event.name !== undefined ? { name: event.name } : {}),
      };
      // The room's owner keeps the room's protection under the new socket: the host duties are
      // delegated from the person the room belongs to, not from a socket id.
      if (next.roomHost === event.from) next.roomHost = event.peer;
      if (next.acting?.peer === event.from) next.acting = { ...next.acting, peer: event.peer };
      // One entry for the person, under their new socket: the old id and the briefly-admitted
      // new id both give way to the moved member (a swap would leave the stale one behind).
      next.roster = [
        ...next.roster.filter((member) => member.peer !== event.from && member.peer !== event.peer),
        moved,
      ];
      next.lobby = next.lobby.map((knock) =>
        knock.peer === event.from ? { ...knock, peer: event.peer } : knock,
      );
      // Their own artifacts move with them. Group-scoped values stay where they are: a
      // group's output belongs to the group id, not to whoever wrote it.
      next.artifacts = next.artifacts.map((artifact) =>
        artifact.owner === event.from && artifact.scope === 'participant'
          ? { ...artifact, owner: event.peer }
          : artifact,
      );
      next.outputs = next.outputs.map((artifact) =>
        artifact.owner === event.from && artifact.scope === 'participant'
          ? { ...artifact, owner: event.peer }
          : artifact,
      );
      // The grouping of the current step follows the person into their new socket id.
      next.groups = next.groups.map((group) =>
        group.members.includes(event.from)
          ? {
              ...group,
              members: group.members.map((peer) => (peer === event.from ? event.peer : peer)),
            }
          : group,
      );
      if (next.rotation && next.rotation.seats.includes(event.from)) {
        next.rotation = cloneRotation({
          ...next.rotation,
          seats: next.rotation.seats.map((peer) => (peer === event.from ? event.peer : peer)),
          seen: next.rotation.seen.map(
            ([first, second]) =>
              [
                first === event.from ? event.peer : first,
                second === event.from ? event.peer : second,
              ] as [string, string],
          ),
        });
      }
      // A summary screen's values name their owner the same way.
      if (next.summary) {
        next.summary = {
          ...next.summary,
          artifacts: next.summary.artifacts.map((artifact) =>
            artifact.owner === event.from && artifact.scope === 'participant'
              ? { ...artifact, owner: event.peer }
              : artifact,
          ),
        };
      }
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
      next.rotation = event.rotation ? cloneRotation(event.rotation) : null;
      return next;
    }
    case 'kicked': {
      next.roster = next.roster.filter((member) => member.peer !== event.peer);
      next.lobby = next.lobby.filter((knock) => knock.peer !== event.peer);
      next.artifacts = next.artifacts.filter(
        (artifact) => artifact.owner !== event.peer || artifact.scope !== 'participant',
      );
      if (!next.banned.includes(event.peer)) next.banned = [...next.banned, event.peer];
      next.rotation = event.rotation ? cloneRotation(event.rotation) : null;
      return next;
    }
    case 'roomHostActing': {
      // One acting host at a time: whoever stood in before gives back exactly what they held.
      if (next.acting) setScopes(next, next.acting.peer, next.acting.scopes);
      next.acting = { peer: event.acting, owner: event.owner, scopes: [...event.scopes] };
      // The acting host gains the owner's host duties and facilitation, on top of what they hold.
      next.roster = next.roster.map((member) =>
        member.peer === event.acting
          ? { ...member, capabilities: unique([...member.capabilities, ...HOST_CAPABILITIES]) }
          : member,
      );
      return next;
    }
    case 'roomHostReturned': {
      setScopes(next, event.acting, event.scopes);
      next.acting = null;
      next.roomHost = event.owner;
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
      // Which structures run is fixed by `sessionStarted` (the string), but the settings are
      // carried in the state so every peer can show them: `disableLocalSaving` is the one the
      // UI acts on today.
      next.settings = { ...event.settings };
      return next;
    }
    case 'sessionStarted': {
      next.string = event.string;
      next.stringIndex = event.stringIndex;
      next.current = { structureId: event.structureId, stepIndex: event.stepIndex };
      next.skipped = [...event.skipped];
      next.groups = cloneGroups(event.groups);
      next.artifacts = event.artifacts.map((artifact) => ({ ...artifact }));
      next.timer = event.timer ? { ...event.timer } : null;
      next.summary = null;
      next.rotation = event.rotation ? cloneRotation(event.rotation) : null;
      next.stopped = false;
      return next;
    }
    case 'stepStarted': {
      const position: StepPosition = {
        structureId: event.structureId,
        stepIndex: event.stepIndex,
      };
      next.stringIndex = event.stringIndex;
      next.current = position;
      // A new round of the same step keeps what the structure skipped so far.
      if (event.from !== 'round') {
        next.skipped =
          event.from === 'step' ? [...next.skipped, ...event.skipped] : [...event.skipped];
      }
      next.timer = event.timer ? { ...event.timer } : null;
      next.groups = cloneGroups(event.groups);
      next.artifacts = event.artifacts.map((artifact) => ({ ...artifact }));
      next.summary = null;
      // A rotation's seats and rounds travel with the event, so every replica computes the
      // same next round without keeping any history of other steps.
      next.rotation = event.rotation ? cloneRotation(event.rotation) : null;
      return next;
    }
    case 'rosterChanged': {
      next.rotation = event.rotation ? cloneRotation(event.rotation) : null;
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
      next.outputs = upsertArtifact(next.outputs, recorded(event.artifact, next.stringIndex));
      return next;
    }
    case 'noteEdited':
    case 'noteMoved': {
      // A card keeps its identity: replace it by (step, artifact, owner, noteId), never by
      // owner alone — one person's board holds many cards.
      next.artifacts = upsertArtifact(next.artifacts, event.artifact);
      next.outputs = upsertArtifact(next.outputs, recorded(event.artifact, next.stringIndex));
      return next;
    }
    case 'noteMarked': {
      // A status is a property of one card: the same upsert key as a move, so the record and the
      // board's live copy change together.
      next.artifacts = upsertArtifact(next.artifacts, event.artifact);
      next.outputs = upsertArtifact(next.outputs, recorded(event.artifact, next.stringIndex));
      return next;
    }
    case 'noteDeleted': {
      const gone = (artifact: Artifact): boolean =>
        artifact.artifactId === event.artifact.artifactId &&
        artifact.owner === event.artifact.owner &&
        artifact.noteId === event.artifact.noteId;
      next.artifacts = next.artifacts.filter(
        (artifact) => !(gone(artifact) && artifact.stepId === event.artifact.stepId),
      );
      // The record marks every copy of the card torn: it keeps the text for the export, and
      // a later carry reads the mark so a deleted card never comes back at any rung.
      next.outputs = next.outputs.map((artifact) =>
        gone(artifact) ? { ...artifact, deleted: true } : artifact,
      );
      // The card leaves the live board; the session record (`outputs`) keeps it, so the
      // export still names every note the room wrote and an undo can re-post the same card.
      return next;
    }
    case 'voted':
    case 'rated': {
      next.artifacts = upsertArtifact(next.artifacts, event.artifact);
      next.outputs = upsertArtifact(next.outputs, recorded(event.artifact, next.stringIndex));
      return next;
    }
    case 'artifactsClustered': {
      // One clustering per (step, artifact): a later command replaces the earlier answer
      // rather than stacking two readings of the same harvest.
      const others = next.clusters.filter(
        (entry) => !(entry.stepId === event.stepId && entry.artifactId === event.artifactId),
      );
      next.clusters = [
        ...others,
        {
          stepId: event.stepId,
          artifactId: event.artifactId,
          clusters: event.clusters.map((cluster) => ({
            label: cluster.label,
            members: cluster.members.map((member) => ({ ...member })),
          })),
        },
      ];
      return next;
    }
    case 'artifactTagged': {
      const others = next.tags.filter(
        (entry) =>
          !(
            entry.stepId === event.stepId &&
            entry.artifactId === event.artifactId &&
            entry.owner === event.owner
          ),
      );
      // An empty list clears the value's tags instead of storing an empty entry.
      next.tags =
        event.tags.length === 0
          ? others
          : [
              ...others,
              {
                stepId: event.stepId,
                artifactId: event.artifactId,
                owner: event.owner,
                tags: [...event.tags],
              },
            ];
      return next;
    }
    case 'released': {
      // One event per (step, artifact) instead of one per value, so a wall fills in a single
      // apply. Already-visible values are left alone: a second release is a no-op, not a move.
      const revealed = (artifact: Artifact): Artifact =>
        artifact.stepId === event.stepId &&
        artifact.artifactId === event.artifactId &&
        artifact.held === true
          ? { ...artifact, held: false }
          : artifact;
      next.artifacts = next.artifacts.map(revealed);
      next.outputs = next.outputs.map(revealed);
      return next;
    }
    case 'spotlightSet': {
      // One record per (string entry, round): a later choice replaces the earlier one.
      const { stringIndex, round } = event.spotlight;
      next.spotlights = [
        ...next.spotlights.filter(
          (spotlight) => spotlight.stringIndex !== stringIndex || spotlight.round !== round,
        ),
        { ...event.spotlight, consultants: [...event.spotlight.consultants] },
      ];
      return next;
    }
    case 'entryTagged': {
      // One flag set per (step, artifact, owner, entry): a later command replaces the earlier
      // answer instead of stacking two readings of the same line.
      const others = next.entryTags.filter(
        (entry) =>
          !(
            entry.stepId === event.stepId &&
            entry.artifactId === event.artifactId &&
            entry.owner === event.owner &&
            entry.entry === event.entry
          ),
      );
      // An empty list clears the entry's flags instead of storing an empty entry.
      next.entryTags =
        event.tags.length === 0
          ? others
          : [
              ...others,
              {
                stepId: event.stepId,
                artifactId: event.artifactId,
                owner: event.owner,
                entry: event.entry,
                tags: [...event.tags],
              },
            ];
      return next;
    }
    case 'stringProposed': {
      const others = next.proposals.filter((proposal) => proposal.id !== event.proposal.id);
      // Bounded: a room that has been open for a long time keeps the newest handful, so the
      // state cannot grow without limit before the session even starts.
      next.proposals = [
        ...others,
        { ...event.proposal, string: cloneString(event.proposal.string) },
      ].slice(-8);
      return next;
    }
    case 'proposalAccepted': {
      next.proposals = next.proposals.filter((proposal) => proposal.id !== event.proposalId);
      next.string = cloneString(event.string);
      return next;
    }
    case 'proposalRejected': {
      next.proposals = next.proposals.filter((proposal) => proposal.id !== event.proposalId);
      return next;
    }
  }
}

/** The value as the session record keeps it: stamped with the string entry it was written in. */
function recorded(artifact: Artifact, entry: number | null): Artifact {
  return entry === null ? artifact : { ...artifact, entry };
}

/**
 * Replace the value with the same identity, or add it. A note card's identity is
 * (step, artifact, owner, noteId) — one person's board holds many cards; every other kind is
 * one value per (step, artifact, owner), as it always was. A replaced card keeps its place
 * in the list: the board's flow layout reads that order, so an edit never rearranges the
 * other cards.
 */
function upsertArtifact(artifacts: readonly Artifact[], artifact: Artifact): Artifact[] {
  const copy = { ...artifact, ...(artifact.pos ? { pos: { ...artifact.pos } } : {}) };
  const at = artifacts.findIndex(
    (candidate) =>
      candidate.stepId === artifact.stepId &&
      candidate.artifactId === artifact.artifactId &&
      candidate.owner === artifact.owner &&
      (artifact.noteId === undefined || candidate.noteId === artifact.noteId),
  );
  if (at < 0) return [...artifacts, copy];
  return artifacts.map((candidate, index) => (index === at ? copy : candidate));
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

/** Give a member exactly the scopes given, replacing what they hold. */
function setScopes(state: Draft, peer: string, scopes: readonly string[]): void {
  state.roster = state.roster.map((member) =>
    member.peer === peer ? { ...member, capabilities: [...scopes] } : member,
  );
}

/** Unique values, in first-seen order. */
export function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

/**
 * The visibility a step declares for one of its artifacts, or `undefined` when no step of the
 * carried string declares it (a value carried in from another structure).
 */
function declaredVisibility(
  state: SessionState,
  stepId: string,
  artifactId: string,
): 'all' | 'group' | 'agents-excluded' | undefined {
  for (const structure of state.string.structures) {
    const step = structure.steps.find((candidate) => candidate.id === stepId);
    if (step?.artifacts.some((artifact) => artifact.id === artifactId)) {
      return step.visibility ?? 'group';
    }
  }
  return undefined;
}

/**
 * The state an agent may be served (Phase 6 "agents excluded").
 *
 * The view filters what an agent reads live; this is the same boundary for a *snapshot*, so a
 * joiner cannot recover what a step keeps away from agents by asking for the state. Two things
 * leave: the lobby and the ban list (host-only decisions), and every artifact value whose
 * declaring step is not `all` — except the agent's own values, which it wrote itself.
 *
 * The event stream is not redacted per peer: `flow-event` broadcasts carry the room's whole
 * ciphertext to everybody, so the room key is the trust boundary (ADR 0028). This function is
 * the snapshot half of the same social contract as the view.
 */
export function redactForAgent(state: SessionState, agentPeer: string): SessionState {
  const next: Draft = cloneState(state);
  next.lobby = [];
  next.banned = [];
  const keep = (artifact: Artifact): boolean =>
    declaredVisibility(state, artifact.stepId, artifact.artifactId) === 'all' ||
    artifact.owner === agentPeer;
  next.artifacts = next.artifacts.filter(keep);
  next.outputs = next.outputs.filter(keep);
  if (next.summary) {
    next.summary = { ...next.summary, artifacts: next.summary.artifacts.filter(keep) };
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
  return next;
}
