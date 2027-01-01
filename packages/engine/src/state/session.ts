/**
 * Creating a session and reading the plain selectors reducers and commands ask about it.
 */
import type { Draft } from './shared.js';
import { isAssemblyMember } from '../assembly.js';
import { holds } from '../capabilities.js';
import {
  type Artifact,
  BOARD_STEP_ID,
  type Group,
  type LsStringPlan,
  type PendingKnock,
  type SessionMember,
  type SessionState,
} from '../model.js';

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

/**
 * The string to start again or save as a reusable string (ADR 0048, ADR 0053): the planned
 * string before any mid-session topic expansion. A running session without a recorded plan
 * falls back to its current string.
 */
export function plannedStringOf(state: SessionState): LsStringPlan {
  return state.plannedString ?? state.string;
}

/** The initial state of a session that has not started yet. */
export function createSession(options: {
  readonly sessionId: string;
  readonly stateHost: string;
  /** The person the host duties were delegated from; defaults to the state host. */
  readonly roomHost?: string;
  /** The room kind fixed at creation (ADR 0073 §1): `'agents'` is an agent assembly. */
  readonly assembly?: 'agents';
}): SessionState {
  return {
    sessionId: options.sessionId,
    string: emptyString(),
    stateHost: options.stateHost,
    roomHost: options.roomHost ?? options.stateHost,
    acting: null,
    roster: [],
    lobby: [],
    knockEpoch: 0,
    stringIndex: null,
    current: null,
    reached: [],
    stepVisits: [],
    skipped: [],
    groups: [],
    artifacts: [],
    outputs: [],
    timer: null,
    stepRound: 1,
    gate: null,
    cohorts: null,
    summary: null,
    rotation: null,
    roleRound: null,
    stationWalk: null,
    joins: [],
    openSeats: [],
    releases: [],
    stopped: false,
    run: 1,
    runs: [],
    banned: [],
    removals: [],
    settings: {},
    ...(options.assembly === 'agents' ? { assembly: 'agents' as const } : {}),
    clusters: [],
    tags: [],
    entryTags: [],
    spotlights: [],
    turn: null,
    turnRounds: [],
    lazyConsents: [],
    proposals: [],
    frame: null,
    updatedAt: 0,
    seq: 0,
  };
}

/** Keep the highest step index one string entry reached. */
export function markReached(state: Draft, stringIndex: number, stepIndex: number): void {
  const reached = state.reached ?? [];
  const existing = reached.find((entry) => entry.stringIndex === stringIndex);
  if (existing === undefined) {
    state.reached = [...reached, { stringIndex, stepIndex }];
  } else if (stepIndex > existing.stepIndex) {
    state.reached = reached.map((entry) =>
      entry.stringIndex === stringIndex ? { ...entry, stepIndex } : entry,
    );
  }
}

/**
 * The value as the session record keeps it: stamped with the string entry it was written in.
 * A string-level board note belongs to the whole string, not one entry, so it is never stamped.
 */
export function recorded(artifact: Artifact, entry: number | null): Artifact {
  if (entry === null || artifact.stepId === BOARD_STEP_ID) return artifact;
  return { ...artifact, entry };
}

/**
 * Replace the value with the same identity, or add it. A note card's identity is
 * (step, artifact, owner, noteId) — one person's board holds many cards; every other kind is
 * one value per (step, artifact, owner), as it always was. A replaced card keeps its place
 * in the list: the board's flow layout reads that order, so an edit never rearranges the
 * other cards.
 */
/** The id of a structure plan's step at an index, or empty when the plan is missing it. */
export function stepIdAt(string: LsStringPlan, structureId: string, stepIndex: number): string {
  return (
    string.structures.find((structure) => structure.id === structureId)?.steps[stepIndex]?.id ?? ''
  );
}

export function upsertArtifact(artifacts: readonly Artifact[], artifact: Artifact): Artifact[] {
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

/** The people seated in an open-seat step (ADR 0035 §13); empty when none have taken one. */
export function seatsOf(
  state: SessionState,
  stringIndex: number,
  stepId: string,
): readonly string[] {
  return (
    state.openSeats.find((entry) => entry.stringIndex === stringIndex && entry.stepId === stepId)
      ?.seated ?? []
  );
}

/** Who held an open-seat step's seats when that step ended (ADR 0055); empty before it ends. */
export function closedSeatsOf(
  state: SessionState,
  stringIndex: number,
  stepId: string,
): readonly string[] {
  return (
    state.openSeats.find((entry) => entry.stringIndex === stringIndex && entry.stepId === stepId)
      ?.closed ?? []
  );
}

/** The helpers who joined one commitment (ADR 0035 §11); empty when nobody has joined. */
export function helpersOf(
  state: SessionState,
  stepId: string,
  artifactId: string,
  owner: string,
): readonly string[] {
  return (
    state.joins.find(
      (entry) =>
        entry.stepId === stepId && entry.artifactId === artifactId && entry.owner === owner,
    )?.helpers ?? []
  );
}

/**
 * The helpers of a commitment as the record holds it. A card is recorded where it was last
 * written, and people join it in a later step of the same structure: the newest step's joins count.
 */
export function recordedHelpersOf(
  state: SessionState,
  card: Pick<Artifact, 'stepId' | 'artifactId' | 'owner' | 'entry'>,
): readonly string[] {
  const structureId = state.string.steps[card.entry ?? state.stringIndex ?? -1]?.structureId;
  const steps =
    state.string.structures
      .find((structure) => structure.id === structureId)
      ?.steps.map((step) => step.id) ?? [];
  const written = steps.indexOf(card.stepId);
  for (const stepId of written < 0 ? [] : steps.slice(written + 1).reverse()) {
    const helpers = helpersOf(state, stepId, card.artifactId, card.owner);
    if (helpers.length > 0) return helpers;
  }
  return helpersOf(state, card.stepId, card.artifactId, card.owner);
}

/** The part each helper of one commitment said they will carry, by helper peer id. */
export function helperPartsOf(
  state: SessionState,
  stepId: string,
  artifactId: string,
  owner: string,
): Readonly<Record<string, string>> {
  return (
    state.joins.find(
      (entry) =>
        entry.stepId === stepId && entry.artifactId === artifactId && entry.owner === owner,
    )?.parts ?? {}
  );
}

/** The live notes on one string-level board (ADR 0035 §5), in the order they were written. */
export function boardNotesOf(state: SessionState, boardId: string): Artifact[] {
  return state.artifacts.filter(
    (artifact) =>
      artifact.stepId === BOARD_STEP_ID &&
      artifact.artifactId === boardId &&
      artifact.deleted !== true,
  );
}

/** Members of a group, as the UI shows them. */
export function groupOf(state: SessionState, peer: string): Group | undefined {
  return state.groups.find((group) => group.members.includes(peer));
}

/** The member with this peer id, if admitted. */
export function memberOf(state: SessionState, peer: string): SessionMember | undefined {
  return state.roster.find((member) => member.peer === peer);
}

/**
 * Who takes part in an async step's gate: a deciding member (ADR 0073 §2) who is admitted,
 * not banned and holding `contribute`. In an assembly that is the agents; watchers never
 * count in a quorum or an "all done" count, even when granted `contribute`.
 */
export function gateEligible(state: SessionState): SessionMember[] {
  return state.roster.filter(
    (member) =>
      isAssemblyMember(state, member) &&
      !isGuestMember(member) &&
      !state.banned.includes(member.peer) &&
      holds(member, 'contribute'),
  );
}

/** True when the member is a guest respondent rather than a room participant (ADR 0047). */
export function isGuestMember(member: SessionMember): boolean {
  return member.kind === 'guest' && member.guest !== undefined;
}

/**
 * Whether a roster entry has a socket a body can be addressed to. An invited seat (a personal
 * link or a guest link nobody has opened yet) is on the roster under a synthetic id the relay
 * does not know, so a peer-by-peer send skips it until the seat is claimed.
 */
export function isReachableMember(member: SessionMember): boolean {
  return member.invited !== true;
}

/**
 * Whether a facilitator (or a closed cohort node) has released this (step, artifact) for
 * `owner` while it ran (ADR 0035 §3). Without an owner, any release of the artifact counts.
 */
export function releasedAt(
  state: SessionState,
  stepId: string,
  artifactId: string,
  owner?: string,
): boolean {
  return state.releases.some(
    (entry) =>
      entry.stepId === stepId &&
      entry.artifactId === artifactId &&
      (owner === undefined || entry.owners === undefined || entry.owners.includes(owner)),
  );
}

/** A pending knock with this peer id, if waiting. */
export function lobbyEntryOf(state: SessionState, peer: string): PendingKnock | undefined {
  return state.lobby.find((knock) => knock.peer === peer);
}

/** Give a member exactly the scopes given, replacing what they hold. */
export function setScopes(state: Draft, peer: string, scopes: readonly string[]): void {
  state.roster = state.roster.map((member) =>
    member.peer === peer ? { ...member, capabilities: [...scopes] } : member,
  );
}
