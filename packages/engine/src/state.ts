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
  CohortNode,
  CohortSpan,
  Event,
  GateState,
  GridPlan,
  Group,
  LsStringPlan,
  PendingKnock,
  RoleRound,
  RotationState,
  SessionMember,
  SessionState,
  StationWalk,
  StepPosition,
  Tempo,
  TurnRecord,
  TurnRound,
} from './model.js';
import { BOARD_STEP_ID } from './model.js';
import { carryIntoNode } from './cohort.js';
import { DEFAULT_MEMBER_CAPABILITIES, holds, HOST_CAPABILITIES } from './capabilities.js';
import { anonymizeScoreValues, redactPromptAnswers } from './privacy.js';
import { speakersOf } from './turn.js';

export { BOARD_STEP_ID };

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
    settings: {},
    clusters: [],
    tags: [],
    entryTags: [],
    spotlights: [],
    turn: null,
    turnRounds: [],
    lazyConsents: [],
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
    roster: state.roster.map((member) => ({
      ...member,
      capabilities: [...member.capabilities],
      ...(member.guest !== undefined
        ? {
            guest: {
              ...member.guest,
              ...(member.guest.readBack !== undefined
                ? { readBack: { ...member.guest.readBack } }
                : {}),
            },
          }
        : {}),
      ...(member.nudgedSteps !== undefined
        ? { nudgedSteps: member.nudgedSteps.map((entry) => ({ ...entry })) }
        : {}),
    })),
    lobby: state.lobby.map((knock) => ({ ...knock, requested: [...knock.requested] })),
    current: state.current ? { ...state.current } : null,
    reached: (state.reached ?? []).map((entry) => ({ ...entry })),
    stepVisits: (state.stepVisits ?? []).map((entry) => ({ ...entry })),
    skipped: [...state.skipped],
    groups: cloneGroups(state.groups),
    artifacts: state.artifacts.map((artifact) => ({ ...artifact })),
    outputs: state.outputs.map((artifact) => ({ ...artifact })),
    timer: state.timer ? { ...state.timer } : null,
    gate: cloneGate(state.gate),
    cohorts: state.cohorts ? cloneCohortSpan(state.cohorts) : null,
    summary: state.summary
      ? {
          ...state.summary,
          artifacts: state.summary.artifacts.map((artifact) => ({ ...artifact })),
        }
      : null,
    rotation: state.rotation ? cloneRotation(state.rotation) : null,
    roleRound: state.roleRound ? cloneRoleRound(state.roleRound) : null,
    stationWalk: state.stationWalk ? cloneStationWalk(state.stationWalk) : null,
    joins: state.joins.map((entry) => ({ ...entry, helpers: [...entry.helpers] })),
    openSeats: state.openSeats.map((entry) => ({
      ...entry,
      seated: [...entry.seated],
      ...(entry.closed !== undefined ? { closed: [...entry.closed] } : {}),
    })),
    releases: state.releases.map((entry) => ({
      ...entry,
      ...(entry.owners !== undefined ? { owners: [...entry.owners] } : {}),
    })),
    ...(state.runs !== undefined ? { runs: state.runs.map((record) => ({ ...record })) } : {}),
    ...(state.dueReviews !== undefined
      ? { dueReviews: state.dueReviews.map((entry) => ({ ...entry })) }
      : {}),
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
    turn: state.turn ? cloneTurn(state.turn) : null,
    turnRounds: (state.turnRounds ?? []).map(cloneTurnRecord),
    ...(state.lazyConsents !== undefined
      ? {
          lazyConsents: state.lazyConsents.map((record) => ({
            ...record,
            peers: [...record.peers],
            versions: { ...record.versions },
          })),
        }
      : {}),
    proposals: state.proposals.map((proposal) => ({
      ...proposal,
      string: cloneString(proposal.string),
      ...(proposal.base !== undefined ? { base: cloneString(proposal.base) } : {}),
    })),
    ...(state.plannedString !== undefined
      ? { plannedString: cloneString(state.plannedString) }
      : {}),
    ...(state.expansionAnswers !== undefined
      ? { expansionAnswers: state.expansionAnswers.map((answer) => ({ ...answer })) }
      : {}),
    ...(state.promptAnswers !== undefined
      ? {
          promptAnswers: state.promptAnswers.map((card) => ({
            ...card,
            counts: { ...card.counts },
            answers: { ...card.answers },
          })),
        }
      : {}),
    ...(state.processChanges !== undefined
      ? {
          processChanges: state.processChanges.map((change) => ({
            ...change,
            answers: change.answers.map((answer) => ({ ...answer })),
            ...(change.agreedBy !== undefined ? { agreedBy: [...change.agreedBy] } : {}),
            ...(change.blocked !== undefined ? { blocked: { ...change.blocked } } : {}),
            ...(change.entry !== undefined ? { entry: { ...change.entry } } : {}),
            ...(change.following !== undefined
              ? { following: change.following.map((carry) => ({ ...carry })) }
              : {}),
            ...(change.structure !== undefined
              ? {
                  structure: {
                    ...change.structure,
                    steps: change.structure.steps.map((step) => ({ ...step })),
                  },
                }
              : {}),
          })),
        }
      : {}),
  };
}

/** Mark open process changes expired; the trail keeps how each one ended. */
function expireProcessChanges(next: Draft, at: number, where?: 'step' | 'summary'): void {
  if (next.processChanges === undefined) return;
  next.processChanges = next.processChanges.map((change) =>
    change.status === 'open' && (where === undefined || change.where === where)
      ? { ...change, status: 'expired' as const, expiredAt: at }
      : change,
  );
}

function cloneGroups(groups: readonly Group[]): Group[] {
  return groups.map((group) => ({ ...group, members: [...group.members] }));
}

/** A cohort node with its own lists, so no two states share mutable data. */
function cloneCohortNode(node: CohortNode): CohortNode {
  return {
    ...node,
    members: [...node.members],
    inputs: [...node.inputs],
    gate: {
      ...node.gate,
      closed: node.gate.closed ? { ...node.gate.closed } : null,
      done: [...node.gate.done],
      abstained: [...node.gate.abstained],
    },
  };
}

function cloneCohortSpan(span: CohortSpan): CohortSpan {
  return { ...span, nodes: span.nodes.map(cloneCohortNode) };
}

function cloneGate(gate: GateState | null): GateState | null {
  // A snapshot saved before gates existed has no `gate` field at all; it had no gate.
  if (gate === null || gate === undefined) return null;
  return {
    ...gate,
    closed: gate.closed ? { ...gate.closed } : null,
    done: [...gate.done],
    abstained: [...gate.abstained],
  };
}

/** A rotation state with its own arrays, so no two states share mutable data. */
function cloneRotation(rotation: RotationState): RotationState {
  return {
    ...rotation,
    seats: [...rotation.seats],
    seen: rotation.seen.map(([first, second]) => [first, second] as [string, string]),
  };
}

/** A rotating-roles round with its own group arrays. */
function cloneRoleRound(round: RoleRound): RoleRound {
  return { ...round, groups: round.groups.map((group) => [...group]) };
}

/** A stations walk with its own station and audience arrays. */
function cloneStationWalk(walk: StationWalk): StationWalk {
  return {
    ...walk,
    stations: walk.stations.map((station) => ({ ...station })),
    audiences: walk.audiences.map((group) => [...group]),
  };
}

function cloneTempo(tempo: Tempo): Tempo {
  if (tempo.kind === 'sync') return { kind: 'sync' };
  const { gate } = tempo;
  const copiedGate = {
    ...gate,
    ...(gate.quorum !== undefined && typeof gate.quorum === 'object'
      ? { quorum: { ...gate.quorum } }
      : {}),
  };
  if (tempo.kind === 'cohort') return { kind: 'cohort', gate: copiedGate };
  return {
    kind: 'async',
    gate: copiedGate,
    ...(tempo.personalTimerMs !== undefined ? { personalTimerMs: tempo.personalTimerMs } : {}),
  };
}

function cloneString(string: LsStringPlan): LsStringPlan {
  return {
    ...string,
    ...(string.cadence ? { cadence: { ...string.cadence } } : {}),
    ...(string.boards
      ? {
          boards: string.boards.map((board) => ({
            ...board,
            ...(board.zones !== undefined
              ? { zones: board.zones.map((zone) => ({ ...zone })) }
              : {}),
          })),
        }
      : {}),
    steps: string.steps.map((step) => ({
      ...step,
      ...(step.tempo
        ? {
            tempo: Object.fromEntries(
              Object.entries(step.tempo).map(([id, tempo]) => [id, cloneTempo(tempo)]),
            ),
          }
        : {}),
      carryOver: step.carryOver.map((carry) => ({ ...carry })),
    })),
    structures: string.structures.map((structure) => ({
      ...structure,
      attribution: { ...structure.attribution },
      ...(structure.expands !== undefined
        ? {
            expands: {
              ...structure.expands,
              routes: { ...structure.expands.routes },
            },
          }
        : {}),
      ...(structure.boards
        ? {
            boards: structure.boards.map((board) => ({
              ...board,
              ...(board.axes ? { axes: board.axes.map((axis) => ({ ...axis })) } : {}),
              ...(board.slots
                ? {
                    slots: board.slots.map((slot) =>
                      'text' in slot ? { ...slot } : { id: slot.id, from: { ...slot.from } },
                    ),
                  }
                : {}),
            })),
          }
        : {}),
      steps: structure.steps.map((step) => ({
        ...step,
        ...(step.tempo ? { tempo: cloneTempo(step.tempo) } : {}),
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
  moveIdentityReferences(state, from, to);
  return state;
}

/** The grid declaration of a value, when the value is a grid cell record. */
function gridPlanFor(state: Draft, artifact: Artifact): GridPlan | undefined {
  const entry =
    artifact.entry !== undefined
      ? state.string.steps[artifact.entry]
      : state.string.steps[state.stringIndex ?? 0];
  const current = entry
    ? state.string.structures.find((candidate) => candidate.id === entry.structureId)
    : undefined;
  const structures =
    current === undefined
      ? state.string.structures
      : [current, ...state.string.structures.filter((candidate) => candidate !== current)];
  for (const structure of structures) {
    const step = structure.steps.find((candidate) => candidate.id === artifact.stepId);
    const declared = step?.artifacts.find((candidate) => candidate.id === artifact.artifactId);
    if (declared?.kind === 'grid' && declared.grid !== undefined) return declared.grid;
  }
  return undefined;
}

/**
 * Rewrite a grid value's cells for a peer's new socket id: people-row keys and the values of
 * person columns follow the person, so a nomination still names them after a reload (ADR 0050).
 * Returns the new text, or null when nothing changed.
 */
function remapGridText(text: string, grid: GridPlan, from: string, to: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const peopleRows = grid.rows.kind === 'people';
  const personColumns = new Set(
    grid.columns.filter((column) => column.cell === 'person').map((column) => column.id),
  );
  const next: Record<string, Record<string, unknown>> = {};
  let changed = false;
  for (const [row, rawColumns] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof rawColumns !== 'object' || rawColumns === null || Array.isArray(rawColumns))
      continue;
    const nextRow = peopleRows && row === from ? to : row;
    if (nextRow !== row) changed = true;
    const columns: Record<string, unknown> = { ...(next[nextRow] ?? {}) };
    for (const [column, cell] of Object.entries(rawColumns as Record<string, unknown>)) {
      const nextCell = personColumns.has(column) && cell === from ? to : cell;
      if (nextCell !== cell) changed = true;
      columns[column] = nextCell;
    }
    next[nextRow] = columns;
  }
  return changed ? JSON.stringify(next) : null;
}

/** Rename one person's prompt-card answers when their socket id changes (ADR 0056). */
function renamePromptAnswers(state: Draft, from: string, to: string): void {
  if (state.promptAnswers === undefined || from === to) return;
  state.promptAnswers = state.promptAnswers.map((card) => {
    const moved = card.answers[from];
    if (moved === undefined) return card;
    const answers = { ...card.answers };
    delete answers[from];
    if (answers[to] !== undefined) {
      // Two sockets held an answer for the same person: keep one answer and lose the
      // duplicate's count so the tally stays one per person.
      const counts = { ...card.counts, [moved]: Math.max(0, card.counts[moved] - 1) };
      return { ...card, answers, counts };
    }
    answers[to] = moved;
    return { ...card, answers };
  });
}

/** Remove a departed person's prompt-card answers and lower the counts they held (ADR 0056). */
function dropPromptAnswers(state: Draft, peer: string): void {
  if (state.promptAnswers === undefined) return;
  const cards = state.promptAnswers.flatMap((card) => {
    const answer = card.answers[peer];
    if (answer === undefined) return [card];
    const answers = { ...card.answers };
    delete answers[peer];
    const counts = { ...card.counts, [answer]: Math.max(0, card.counts[answer] - 1) };
    const total = counts.agree + counts.unsure + counts.disagree + counts.heart;
    return total === 0 ? [] : [{ ...card, answers, counts }];
  });
  if (cards.length === 0) delete state.promptAnswers;
  else state.promptAnswers = cards;
}

/** Carry open seats, round seats, grid person references and commitment joins to a new socket id. */
function moveIdentityReferences(state: Draft, from: string, to: string): void {
  renamePromptAnswers(state, from, to);
  if (state.roleRound) {
    state.roleRound = cloneRoleRound({
      ...state.roleRound,
      groups: state.roleRound.groups.map((group) =>
        group.map((peer) => (peer === from ? to : peer)),
      ),
    });
  }
  if (state.stationWalk) {
    state.stationWalk = cloneStationWalk({
      ...state.stationWalk,
      stations: state.stationWalk.stations.map((station) =>
        station.presenter === from ? { ...station, presenter: to } : station,
      ),
      audiences: state.stationWalk.audiences.map((group) =>
        group.map((peer) => (peer === from ? to : peer)),
      ),
    });
  }
  state.openSeats = state.openSeats.map((entry) => ({
    ...entry,
    seated: entry.seated.map((peer) => (peer === from ? to : peer)),
    ...(entry.closed !== undefined
      ? { closed: entry.closed.map((peer) => (peer === from ? to : peer)) }
      : {}),
  }));
  state.joins = state.joins.map((entry) => ({
    ...entry,
    owner: entry.owner === from ? to : entry.owner,
    helpers: entry.helpers.map((helper) => (helper === from ? to : helper)),
  }));
  if (state.gate) {
    state.gate = {
      ...state.gate,
      done: state.gate.done.map((peer) => (peer === from ? to : peer)),
      abstained: state.gate.abstained.map((peer) => (peer === from ? to : peer)),
    };
  }
  if (state.cohorts) {
    state.cohorts = {
      ...state.cohorts,
      nodes: state.cohorts.nodes.map((node) => ({
        ...node,
        members: node.members.map((peer) => (peer === from ? to : peer)),
        gate: {
          ...node.gate,
          done: node.gate.done.map((peer) => (peer === from ? to : peer)),
          abstained: node.gate.abstained.map((peer) => (peer === from ? to : peer)),
        },
      })),
    };
  }
  if (state.asker === from) state.asker = to;
  if (state.lazyConsents !== undefined) {
    state.lazyConsents = state.lazyConsents.map((record) => ({
      ...record,
      peers: record.peers.map((peer) => (peer === from ? to : peer)),
      versions: { ...record.versions },
    }));
  }
  if (state.processChanges !== undefined) {
    const rename = (peer: string): string => (peer === from ? to : peer);
    state.processChanges = state.processChanges.map((change) => ({
      ...change,
      by: rename(change.by),
      answers: change.answers.map((answer) => ({ ...answer, peer: rename(answer.peer) })),
      ...(change.agreedBy !== undefined
        ? { agreedBy: change.agreedBy.map((peer) => rename(peer)) }
        : {}),
      ...(change.blocked !== undefined ? { blocked: { ...change.blocked } } : {}),
    }));
  }
  // A speaking round keeps following the same person into their new socket id.
  if (state.turn) {
    const rename = (peer: string): string => (peer === from ? to : peer);
    state.turn = cloneTurn({
      ...state.turn,
      order: state.turn.order.map(rename),
      starter: rename(state.turn.starter),
      passes: state.turn.passes.map(rename),
    });
  }
  if (state.turnRounds !== undefined) {
    const rename = (peer: string): string => (peer === from ? to : peer);
    state.turnRounds = state.turnRounds.map((record) => ({
      ...cloneTurnRecord(record),
      order: [...new Set(record.order.map(rename))],
      starter: rename(record.starter),
      passes: [...new Set(record.passes.map(rename))],
    }));
  }
  // Ledger provenance names the person by peer too, so a later run keeps the same owner
  // after a rekey (ADR 0048).
  const rekeyLedger = (artifact: Artifact): Artifact =>
    artifact.ledger?.by.peer === from
      ? {
          ...artifact,
          ledger: { ...artifact.ledger, by: { ...artifact.ledger.by, peer: to } },
        }
      : artifact;
  const remapGrid = (artifact: Artifact): Artifact => {
    if (artifact.deleted === true) return artifact;
    const grid = gridPlanFor(state, artifact);
    if (grid === undefined) return artifact;
    if (grid.rows.kind !== 'people' && !grid.columns.some((column) => column.cell === 'person')) {
      return artifact;
    }
    const text = remapGridText(artifact.text, grid, from, to);
    return text === null ? artifact : { ...artifact, text };
  };
  const remapValue = (artifact: Artifact): Artifact => remapGrid(rekeyLedger(artifact));
  state.artifacts = state.artifacts.map(remapValue);
  state.outputs = state.outputs.map(remapValue);
  if (state.summary) {
    state.summary = { ...state.summary, artifacts: state.summary.artifacts.map(remapValue) };
  }
}

/** A departure drops the person from an open gate's done and abstained lists. */
function dropFromGate(state: Draft, peer: string): void {
  if (state.gate) {
    state.gate = {
      ...state.gate,
      done: state.gate.done.filter((candidate) => candidate !== peer),
      abstained: state.gate.abstained.filter((candidate) => candidate !== peer),
    };
  }
  if (!state.cohorts) return;
  state.cohorts = {
    ...state.cohorts,
    nodes: state.cohorts.nodes.map((node) => ({
      ...node,
      gate: {
        ...node.gate,
        done: node.gate.done.filter((candidate) => candidate !== peer),
        abstained: node.gate.abstained.filter((candidate) => candidate !== peer),
      },
    })),
  };
}

/** A departure frees any open seat the person held and removes them as a helper. */
function releaseSeats(state: Draft, peer: string): void {
  state.openSeats = state.openSeats.map((entry) =>
    entry.seated.includes(peer)
      ? { ...entry, seated: entry.seated.filter((seated) => seated !== peer) }
      : entry,
  );
  state.joins = state.joins.flatMap((entry) => {
    if (entry.owner === peer) return [];
    const helpers = entry.helpers.filter((helper) => helper !== peer);
    if (helpers.length === entry.helpers.length) return [entry];
    return helpers.length === 0 ? [] : [{ ...entry, helpers }];
  });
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
      syncTurnRoster(next, at);
      return next;
    }
    case 'memberInvited': {
      // An invited member is on the roster from the invite: member defaults, a person, with
      // the seat hash their personal link will prove. The first claim clears `invited`.
      const member: SessionMember = {
        peer: event.peer,
        name: event.name,
        capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
        agent: false,
        joinedAt: at,
        seat: event.seat,
        invited: true,
      };
      const others = next.roster.filter((candidate) => candidate.peer !== event.peer);
      next.roster = [...others, member];
      next.lobby = next.lobby.filter((knock) => knock.peer !== event.peer);
      return next;
    }
    case 'guestInvited': {
      // A guest respondent (ADR 0047): on the roster so the room can show their answer and
      // the gate can tell their writes apart, but holding no room capability and never part
      // of groups, quorums or counts. The first identity claim clears `invited`.
      const guest = {
        ...event.guest,
        ...(event.guest.readBack !== undefined ? { readBack: { ...event.guest.readBack } } : {}),
      };
      const member: SessionMember = {
        peer: event.peer,
        name: event.name,
        capabilities: [],
        agent: false,
        joinedAt: at,
        kind: 'guest',
        seat: event.seat,
        invited: true,
        guest,
      };
      const others = next.roster.filter((candidate) => candidate.peer !== event.peer);
      next.roster = [...others, member];
      next.lobby = next.lobby.filter((knock) => knock.peer !== event.peer);
      return next;
    }
    case 'guestConsented': {
      next.roster = next.roster.map((member) =>
        member.peer === event.peer && member.guest !== undefined
          ? { ...member, guest: { ...member.guest, consentedAt: event.at } }
          : member,
      );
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
        // Drop the briefly admitted socket's turn seat before the old seat is renamed onto it,
        // so the person keeps their original place instead of appearing twice.
        dropTurnSeat(next, event.peer, at);
        moveOwnership(next, event.peer, event.from);
      }
      // The move clears `invited`: the first claim is when a personally invited member took
      // their seat. Copy the fields explicitly so the flag cannot ride along.
      const moved: SessionMember = {
        peer: event.peer,
        name: event.name ?? previous.name,
        capabilities: previous.capabilities,
        agent: previous.agent,
        joinedAt: previous.joinedAt,
        ...(previous.kind !== undefined ? { kind: previous.kind } : {}),
        ...(previous.seat !== undefined ? { seat: previous.seat } : {}),
        ...(previous.guest !== undefined
          ? {
              guest: {
                ...previous.guest,
                ...(previous.guest.readBack !== undefined
                  ? { readBack: { ...previous.guest.readBack } }
                  : {}),
              },
            }
          : {}),
        ...(previous.nudgedSteps !== undefined
          ? { nudgedSteps: previous.nudgedSteps.map((entry) => ({ ...entry })) }
          : {}),
        ...(previous.lastDigestAt !== undefined ? { lastDigestAt: previous.lastDigestAt } : {}),
      };
      // The peer running the engine follows its socket to the new id (a host that restarted or
      // came back after a network change), and the room's owner keeps the room's protection
      // under the new socket: the host duties are delegated from the person the room belongs
      // to, not from a socket id.
      if (next.stateHost === event.from) next.stateHost = event.peer;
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
      moveIdentityReferences(next, event.from, event.peer);
      syncTurnRoster(next, at);
      return next;
    }
    case 'memberLeft': {
      next.roster = next.roster.filter((member) => member.peer !== event.peer);
      next.lobby = next.lobby.filter((knock) => knock.peer !== event.peer);
      dropPromptAnswers(next, event.peer);
      // A person's own notes leave with them; their group keeps its id so a re-admitted peer
      // can be placed back among familiar faces. String-level board notes stay on the board.
      next.artifacts = next.artifacts.filter(
        (artifact) =>
          artifact.stepId === BOARD_STEP_ID ||
          artifact.owner !== event.peer ||
          artifact.scope !== 'participant',
      );
      next.rotation = event.rotation ? cloneRotation(event.rotation) : null;
      releaseSeats(next, event.peer);
      dropFromGate(next, event.peer);
      syncTurnRoster(next, at);
      return next;
    }
    case 'kicked': {
      next.roster = next.roster.filter((member) => member.peer !== event.peer);
      next.lobby = next.lobby.filter((knock) => knock.peer !== event.peer);
      dropPromptAnswers(next, event.peer);
      next.artifacts = next.artifacts.filter(
        (artifact) =>
          artifact.stepId === BOARD_STEP_ID ||
          artifact.owner !== event.peer ||
          artifact.scope !== 'participant',
      );
      if (!next.banned.includes(event.peer)) next.banned = [...next.banned, event.peer];
      next.rotation = event.rotation ? cloneRotation(event.rotation) : null;
      if (next.asker === event.peer) delete next.asker;
      releaseSeats(next, event.peer);
      dropFromGate(next, event.peer);
      syncTurnRoster(next, at);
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
      const run = event.run ?? 1;
      if (run > 1) {
        // A new run resets the working state of the one before: steps, outputs, gates,
        // cohorts and the per-run slots leave live state; the ledger seed in `artifacts`
        // carries what people kept and promised. Reach per member resets differently:
        // `nudgedSteps` belong to a step run, `lastDigestAt` is per person per day.
        next.outputs = [];
        next.joins = [];
        next.openSeats = [];
        next.releases = [];
        next.clusters = [];
        next.tags = [];
        next.entryTags = [];
        next.spotlights = [];
        next.proposals = [];
        next.turnRounds = [];
        next.lazyConsents = [];
        next.stepVisits = [];
        next.roster = next.roster.map((member) => {
          if (member.nudgedSteps === undefined) return member;
          const { nudgedSteps: _nudged, ...rest } = member;
          return rest;
        });
      }
      next.string = event.string;
      next.plannedString = cloneString(event.string);
      next.entryStartedAt = at;
      next.expansionAnswers = [];
      delete next.promptAnswers;
      delete next.processChanges;
      next.stringIndex = event.stringIndex;
      delete next.dueReviews;
      next.current = { structureId: event.structureId, stepIndex: event.stepIndex };
      next.reached = [{ stringIndex: event.stringIndex, stepIndex: event.stepIndex }];
      next.stepVisits = [
        {
          stringIndex: event.stringIndex,
          structureId: event.structureId,
          stepId: stepIdAt(event.string, event.structureId, event.stepIndex),
          count: 1,
        },
      ];
      next.skipped = [...event.skipped];
      next.groups = cloneGroups(event.groups);
      next.artifacts = event.artifacts.map((artifact) => ({ ...artifact }));
      // Board notes seeded from a ledger are part of the session record from its first moment.
      for (const artifact of event.artifacts) {
        if (artifact.stepId !== BOARD_STEP_ID) continue;
        next.outputs = upsertArtifact(next.outputs, { ...artifact });
      }
      next.timer = event.timer ? { ...event.timer } : null;
      next.summary = null;
      next.gate = null;
      next.cohorts = event.cohorts ? cloneCohortSpan(event.cohorts) : null;
      next.rotation = event.rotation ? cloneRotation(event.rotation) : null;
      next.roleRound = event.roleRound ? cloneRoleRound(event.roleRound) : null;
      next.stationWalk = event.stationWalk ? cloneStationWalk(event.stationWalk) : null;
      next.stopped = false;
      next.turn = null;
      next.run = run;
      next.runs = [
        ...(next.runs ?? []).filter((record) => record.run !== run),
        { run, startedAt: at },
      ];
      if (event.asker !== undefined) next.asker = event.asker;
      else delete next.asker;
      return next;
    }
    case 'stepStarted': {
      const position: StepPosition = {
        structureId: event.structureId,
        stepIndex: event.stepIndex,
      };
      if (event.from === 'next' || event.from === 'start') next.entryStartedAt = at;
      next.stringIndex = event.stringIndex;
      next.current = position;
      // The round outlives its timer: skipping the clock clears `timer`, never the round.
      const roundBefore =
        next.stepRound ??
        (next.rotation?.round !== undefined ? next.rotation.round + 1 : (next.timer?.round ?? 1));
      next.stepRound = event.from === 'round' ? roundBefore + 1 : 1;
      markReached(next, event.stringIndex, event.stepIndex);
      if (event.from !== 'round' && event.from !== 'repeat') {
        const stepId = stepIdAt(next.string, event.structureId, event.stepIndex);
        if (event.from === 'start' || event.from === 'next') {
          next.stepVisits = [
            { stringIndex: event.stringIndex, structureId: event.structureId, stepId, count: 1 },
          ];
        } else {
          const visits = next.stepVisits ?? [];
          const existing = visits.find(
            (visit) =>
              visit.stringIndex === event.stringIndex &&
              visit.structureId === event.structureId &&
              visit.stepId === stepId,
          );
          next.stepVisits =
            existing === undefined
              ? [
                  ...visits,
                  {
                    stringIndex: event.stringIndex,
                    structureId: event.structureId,
                    stepId,
                    count: 1,
                  },
                ]
              : visits.map((visit) =>
                  visit === existing ? { ...visit, count: visit.count + 1 } : visit,
                );
        }
      }
      // A new round of the same step keeps what the structure skipped so far.
      if (event.from === 'repeat') {
        next.skipped = [...next.skipped];
      } else if (event.from !== 'round') {
        next.skipped =
          event.from === 'step' ? [...next.skipped, ...event.skipped] : [...event.skipped];
      }
      expireProcessChanges(next, at);
      next.timer = event.timer ? { ...event.timer } : null;
      next.groups = cloneGroups(event.groups);
      next.artifacts = event.artifacts.map((artifact) => ({ ...artifact }));
      // A structure entry starts with cards carried in from the one before: record those
      // copies in this entry's outputs so its summary, export and history see them too.
      if (event.from === 'next') {
        for (const artifact of event.artifacts) {
          if (artifact.stepId === BOARD_STEP_ID || artifact.noteId === undefined) continue;
          next.outputs = upsertArtifact(next.outputs, recorded(artifact, event.stringIndex));
        }
      }
      next.summary = null;
      next.gate = null;
      delete next.promptAnswers;
      next.cohorts = event.cohorts ? cloneCohortSpan(event.cohorts) : null;
      // A rotation's seats and rounds travel with the event, so every replica computes the
      // same next round without keeping any history of other steps.
      next.rotation = event.rotation ? cloneRotation(event.rotation) : null;
      next.roleRound = event.roleRound ? cloneRoleRound(event.roleRound) : null;
      next.stationWalk = event.stationWalk ? cloneStationWalk(event.stationWalk) : null;
      // A round belongs to the step it runs in; moving on ends it as stopped.
      closeTurn(next, at, 'stopped');
      return next;
    }
    case 'rosterChanged': {
      next.rotation = event.rotation ? cloneRotation(event.rotation) : null;
      return next;
    }
    case 'gateOpened': {
      next.gate = {
        stepId: event.stepId,
        entry: event.entry,
        openedAt: at,
        deadlineAt: event.deadlineAt,
        closed: null,
        done: [],
        abstained: [],
      };
      return next;
    }
    case 'doneMarked': {
      if (next.cohorts) {
        const node = next.cohorts.nodes.find(
          (candidate) =>
            candidate.members.includes(event.peer) &&
            candidate.gate.closed === null &&
            candidate.gate.opened !== null &&
            next.string.structures.find((structure) => structure.id === next.cohorts?.structureId)
              ?.steps[candidate.stepIndex]?.id === event.stepId,
        );
        if (!node) return next;
        const done = event.done
          ? unique([...node.gate.done, event.peer])
          : node.gate.done.filter((peer) => peer !== event.peer);
        next.cohorts = {
          ...next.cohorts,
          nodes: next.cohorts.nodes.map((candidate) =>
            candidate.id === node.id
              ? { ...candidate, gate: { ...candidate.gate, done } }
              : candidate,
          ),
        };
        return next;
      }
      if (!next.gate || next.gate.stepId !== event.stepId || next.gate.closed !== null) return next;
      const done = event.done
        ? unique([...next.gate.done, event.peer])
        : next.gate.done.filter((peer) => peer !== event.peer);
      next.gate = { ...next.gate, done };
      return next;
    }
    case 'gateClosed': {
      if (!next.gate || next.gate.stepId !== event.stepId || next.gate.closed !== null) return next;
      next.gate = {
        ...next.gate,
        closed: { at, reason: event.reason },
        abstained: [...event.abstained],
      };
      return next;
    }
    case 'nodeOpened': {
      const span = next.cohorts;
      if (!span) return next;
      const node = span.nodes.find((candidate) => candidate.id === event.nodeId);
      if (!node || node.gate.opened !== null || node.gate.closed !== null) return next;
      const openedNode: CohortNode = {
        ...node,
        gate: { ...node.gate, opened: event.at },
      };
      next.cohorts = {
        ...span,
        nodes: span.nodes.map((candidate) => (candidate.id === node.id ? openedNode : candidate)),
      };
      const carried = carryIntoNode(next, next.cohorts, openedNode);
      if (carried.length > 0) next.artifacts = [...next.artifacts, ...carried];
      return next;
    }
    case 'nodeClosed': {
      const span = next.cohorts;
      if (!span) return next;
      const node = span.nodes.find((candidate) => candidate.id === event.nodeId);
      if (!node || node.gate.closed !== null) return next;
      next.cohorts = {
        ...span,
        nodes: span.nodes.map((candidate) =>
          candidate.id === node.id
            ? {
                ...candidate,
                gate: {
                  ...candidate.gate,
                  closed: { at, reason: event.reason },
                  abstained: [...event.abstained],
                },
              }
            : candidate,
        ),
      };
      return next;
    }
    case 'reachRecorded': {
      // Per-member reach ledger: a nudge is remembered against the current string entry and
      // step so the same step id in a later entry starts fresh; a digest stamps the host clock.
      const entry = next.stringIndex ?? 0;
      next.roster = next.roster.map((member) => {
        if (member.peer !== event.peer) return member;
        if (event.kind === 'digest') return { ...member, lastDigestAt: event.at };
        const nudgedSteps = member.nudgedSteps ?? [];
        if (nudgedSteps.some((nudge) => nudge.entry === entry && nudge.stepId === event.stepId)) {
          return member;
        }
        return {
          ...member,
          nudgedSteps: [...nudgedSteps, { entry, stepId: event.stepId }],
        };
      });
      return next;
    }
    case 'askerSet': {
      next.asker = event.peer;
      return next;
    }
    case 'summarized': {
      next.summary = {
        ...event.summary,
        artifacts: event.summary.artifacts.map((artifact) => ({ ...artifact })),
      };
      // The structure is over: no step is running while the summary is up.
      next.current = null;
      expireProcessChanges(next, at, 'step');
      next.groups = [];
      next.timer = null;
      next.gate = null;
      next.cohorts = null;
      if (event.summary.last) {
        next.stopped = true;
        const run = next.run ?? 1;
        next.runs = (next.runs ?? []).map((record) =>
          record.run === run && record.endedAt === undefined ? { ...record, endedAt: at } : record,
        );
      }
      next.roleRound = null;
      next.stationWalk = null;
      closeTurn(next, at, 'stopped');
      return next;
    }
    case 'nextChanged': {
      next.string = cloneString(event.string);
      if (next.summary) next.summary = { ...next.summary, prompt: event.prompt };
      expireProcessChanges(next, at, 'summary');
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
    case 'noteColored':
    case 'noteMoved':
    case 'noteReviewed':
    case 'proposalConfirmed':
    case 'topicUpdated': {
      // A card keeps its identity: replace it by (step, artifact, owner, noteId), never by
      // owner alone — one person's board holds many cards.
      next.artifacts = upsertArtifact(next.artifacts, event.artifact);
      next.outputs = upsertArtifact(next.outputs, recorded(event.artifact, next.stringIndex));
      return next;
    }
    case 'reviewsDue': {
      if (event.entries.length === 0) delete next.dueReviews;
      else next.dueReviews = event.entries.map((entry) => ({ ...entry }));
      return next;
    }
    case 'lazyConsented': {
      next.lazyConsents = [
        ...(next.lazyConsents ?? []),
        {
          ...event.record,
          peers: [...event.record.peers],
          versions: { ...event.record.versions },
        },
      ];
      return next;
    }
    case 'noteKept':
    case 'commitmentMarked':
    case 'noteMarked': {
      // A status (or keep mark) is a property of one card: the same upsert key as a move, so the
      // record and the board's live copy change together.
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
    case 'rated':
    case 'chose':
    case 'placed':
    case 'cellSet':
    case 'scored': {
      next.artifacts = upsertArtifact(next.artifacts, event.artifact);
      next.outputs = upsertArtifact(next.outputs, recorded(event.artifact, next.stringIndex));
      return next;
    }
    case 'commitmentJoined': {
      // One record per (step, artifact, owner): helpers are a set, and an empty one disappears.
      const existing = next.joins.find(
        (entry) =>
          entry.stepId === event.stepId &&
          entry.artifactId === event.artifactId &&
          entry.owner === event.owner,
      );
      const helpers = existing?.helpers ?? [];
      const nextHelpers = event.joined
        ? unique([...helpers, event.helper])
        : helpers.filter((helper) => helper !== event.helper);
      const others = next.joins.filter(
        (entry) =>
          !(
            entry.stepId === event.stepId &&
            entry.artifactId === event.artifactId &&
            entry.owner === event.owner
          ),
      );
      next.joins =
        nextHelpers.length === 0
          ? others
          : [
              ...others,
              {
                stepId: event.stepId,
                artifactId: event.artifactId,
                owner: event.owner,
                helpers: nextHelpers,
              },
            ];
      return next;
    }
    case 'seatTaken': {
      // Keyed by (string entry, step id): a repeat take is a no-op, a new take appends.
      const existing = next.openSeats.find(
        (entry) => entry.stringIndex === event.stringIndex && entry.stepId === event.stepId,
      );
      if (existing) {
        if (!existing.seated.includes(event.peer)) {
          next.openSeats = next.openSeats.map((entry) =>
            entry.stringIndex === event.stringIndex && entry.stepId === event.stepId
              ? { ...entry, seated: [...entry.seated, event.peer] }
              : entry,
          );
        }
      } else {
        next.openSeats = [
          ...next.openSeats,
          { stringIndex: event.stringIndex, stepId: event.stepId, seated: [event.peer] },
        ];
      }
      return next;
    }
    case 'seatLeft': {
      next.openSeats = next.openSeats.map((entry) =>
        entry.stringIndex === event.stringIndex &&
        entry.stepId === event.stepId &&
        entry.seated.includes(event.peer)
          ? { ...entry, seated: entry.seated.filter((peer) => peer !== event.peer) }
          : entry,
      );
      return next;
    }
    case 'seatsClosed': {
      // The step ended with these holders (ADR 0055): keep them beside the live seats so a
      // later sameAs step reads the record even after a departure frees the live seat.
      const existing = next.openSeats.find(
        (entry) => entry.stringIndex === event.stringIndex && entry.stepId === event.stepId,
      );
      next.openSeats = existing
        ? next.openSeats.map((entry) =>
            entry.stringIndex === event.stringIndex && entry.stepId === event.stepId
              ? { ...entry, closed: [...event.seated] }
              : entry,
          )
        : [
            ...next.openSeats,
            {
              stringIndex: event.stringIndex,
              stepId: event.stepId,
              seated: [...event.seated],
              closed: [...event.seated],
            },
          ];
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
      // One event per (step, artifact) or per node owner set. Already-visible values are left
      // alone: a second release is a no-op, not a move.
      const owners = event.owners === undefined ? null : new Set(event.owners);
      const matches = (artifact: Artifact): boolean =>
        artifact.stepId === event.stepId &&
        artifact.artifactId === event.artifactId &&
        artifact.held === true &&
        (owners === null || owners.has(artifact.owner));
      const revealed = (artifact: Artifact): Artifact =>
        matches(artifact) ? { ...artifact, held: false } : artifact;
      const revealedAny = [...next.artifacts, ...next.outputs].some(matches);
      next.artifacts = next.artifacts.map(revealed);
      next.outputs = next.outputs.map(revealed);
      // A release that revealed a value records the artifact as open for the rest of the step
      // (or for the owners named): later writes post unheld instead of silently re-sealing it.
      if (revealedAny) {
        const existing = next.releases.find(
          (entry) => entry.stepId === event.stepId && entry.artifactId === event.artifactId,
        );
        if (existing === undefined) {
          next.releases = [
            ...next.releases,
            {
              stepId: event.stepId,
              artifactId: event.artifactId,
              ...(event.owners !== undefined ? { owners: [...event.owners] } : {}),
            },
          ];
        } else if (event.owners === undefined) {
          next.releases = next.releases.map((entry) =>
            entry.stepId === event.stepId && entry.artifactId === event.artifactId
              ? { stepId: entry.stepId, artifactId: entry.artifactId }
              : entry,
          );
        } else if (existing.owners !== undefined && event.owners !== undefined) {
          const incoming = event.owners;
          next.releases = next.releases.map((entry) =>
            entry.stepId === event.stepId && entry.artifactId === event.artifactId
              ? { ...entry, owners: unique([...(entry.owners ?? []), ...incoming]) }
              : entry,
          );
        }
      }
      return next;
    }
    case 'turnStarted': {
      next.turn = cloneTurn(event.turn);
      return next;
    }
    case 'turnAdvanced': {
      next.turn = cloneTurn(event.turn);
      return next;
    }
    case 'turnEnded': {
      next.turnRounds = [...(next.turnRounds ?? []), cloneTurnRecord(event.record)];
      next.turn = null;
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
    case 'processProposed': {
      const change = {
        ...event.change,
        answers: event.change.answers.map((answer) => ({ ...answer })),
        ...(event.change.agreedBy !== undefined ? { agreedBy: [...event.change.agreedBy] } : {}),
        ...(event.change.entry !== undefined ? { entry: { ...event.change.entry } } : {}),
        ...(event.change.following !== undefined
          ? { following: event.change.following.map((carry) => ({ ...carry })) }
          : {}),
      };
      next.processChanges = [
        ...(next.processChanges ?? []).filter((existing) => existing.id !== change.id),
        change,
      ].slice(-32);
      return next;
    }
    case 'processAnswered': {
      next.processChanges = (next.processChanges ?? []).map((change) => {
        if (change.id !== event.changeId) return change;
        const { blocked: _blocked, ...rest } = change;
        const others = change.answers.filter((answer) => answer.peer !== event.peer);
        const answers =
          event.option === null
            ? others
            : [...others, { peer: event.peer, option: event.option, at: event.at }];
        return { ...rest, answers };
      });
      return next;
    }
    case 'processBlocked': {
      next.processChanges = (next.processChanges ?? []).map((change) =>
        change.id === event.changeId && change.status === 'open'
          ? {
              ...change,
              blocked: {
                reason: event.reason,
                detail: event.detail,
                at: event.at,
              },
            }
          : change,
      );
      return next;
    }
    case 'processWithdrawn': {
      next.processChanges = (next.processChanges ?? []).map((change) => {
        if (change.id !== event.changeId || change.status !== 'open') return change;
        const { blocked: _blocked, ...rest } = change;
        return { ...rest, status: 'withdrawn' as const, withdrawnAt: event.at };
      });
      return next;
    }
    case 'processApplied': {
      next.processChanges = (next.processChanges ?? []).map((change) => {
        if (change.id !== event.changeId) return change;
        const { blocked: _blocked, ...rest } = change;
        return {
          ...rest,
          status: 'applied' as const,
          appliedAt: event.at,
          appliedBy: 'room-agreement' as const,
          agreedBy: [...event.agreedBy],
        };
      });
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
    case 'promptAnswered': {
      const same = (card: {
        readonly entry: number;
        readonly stepId: string;
        readonly round: number;
        readonly nodeId?: string;
        readonly target: string;
      }): boolean =>
        card.entry === event.entry &&
        card.stepId === event.stepId &&
        card.round === event.round &&
        card.nodeId === event.nodeId &&
        card.target === event.target;
      const existing = (next.promptAnswers ?? []).find(same);
      const answers = { ...(existing?.answers ?? {}) };
      if (event.peer !== '') {
        if (event.answer === null) delete answers[event.peer];
        else answers[event.peer] = event.answer;
      }
      const counts = { ...event.counts };
      const total = counts.agree + counts.unsure + counts.disagree + counts.heart;
      const card = {
        entry: event.entry,
        stepId: event.stepId,
        round: event.round,
        ...(event.nodeId !== undefined ? { nodeId: event.nodeId } : {}),
        target: event.target,
        counts,
        answers,
      };
      const others = (next.promptAnswers ?? []).filter((candidate) => !same(candidate));
      if (total === 0) {
        if (others.length === 0) delete next.promptAnswers;
        else next.promptAnswers = others;
      } else if (existing !== undefined) {
        next.promptAnswers = (next.promptAnswers ?? []).map((candidate) =>
          same(candidate) ? card : candidate,
        );
      } else {
        next.promptAnswers = [...others, card];
      }
      return next;
    }
    case 'expansionAnswered': {
      const others = (next.expansionAnswers ?? []).filter(
        (answer) => !(answer.proposalId === event.proposalId && answer.peer === event.peer),
      );
      next.expansionAnswers =
        event.option === null
          ? others
          : [
              ...others,
              {
                proposalId: event.proposalId,
                peer: event.peer,
                option: event.option,
                at: event.at,
              },
            ];
      return next;
    }
    case 'proposalAccepted': {
      expireProcessChanges(next, at, 'summary');
      next.proposals = next.proposals.filter((proposal) => proposal.id !== event.proposalId);
      next.expansionAnswers = (next.expansionAnswers ?? []).filter(
        (answer) => answer.proposalId !== event.proposalId,
      );
      next.string = cloneString(event.string);
      if (next.summary && event.prompt !== undefined) {
        next.summary = { ...next.summary, prompt: event.prompt };
      }
      return next;
    }
    case 'proposalRejected': {
      expireProcessChanges(next, at, 'summary');
      next.proposals = next.proposals.filter((proposal) => proposal.id !== event.proposalId);
      next.expansionAnswers = (next.expansionAnswers ?? []).filter(
        (answer) => answer.proposalId !== event.proposalId,
      );
      return next;
    }
  }
}

/** A speaking round copied so snapshots never share its lists. */
function cloneTurn(turn: TurnRound): TurnRound {
  return { ...turn, order: [...turn.order], passes: [...turn.passes] };
}

/** A completed speaking round copied the same way. */
function cloneTurnRecord(record: TurnRecord): TurnRecord {
  return { ...record, order: [...record.order], passes: [...record.passes] };
}

/** The finished record of an active round. */
function recordOf(turn: TurnRound, at: number, ended: TurnRecord['ended']): TurnRecord {
  return {
    id: turn.id,
    stringIndex: turn.stringIndex,
    structureId: turn.structureId,
    stepId: turn.stepId,
    order: [...turn.order],
    starter: turn.starter,
    direction: turn.direction,
    passes: [...turn.passes],
    ...(turn.seconds !== undefined ? { seconds: turn.seconds } : {}),
    noPass: turn.noPass,
    startedAt: turn.startedAt,
    endedAt: at,
    ended,
  };
}

/** Put the active round's record in history and clear it. */
function closeTurn(state: Draft, at: number, ended: TurnRecord['ended']): void {
  if (!state.turn) return;
  state.turnRounds = [...(state.turnRounds ?? []), recordOf(state.turn, at, ended)];
  state.turn = null;
}

/**
 * Keep the active round's order matching the humans present: people who left drop out, a new
 * human joins at the end, and if the current speaker left the next one takes the turn (a fresh
 * per-speaker deadline). With no speaker left the round ends as stopped.
 */
/** A copy of a round with new lists and index, keeping its identity and options. */
function turnWith(
  turn: TurnRound,
  order: readonly string[],
  passes: readonly string[],
  index: number,
  turnEndsAt: number | undefined,
): TurnRound {
  return {
    id: turn.id,
    stringIndex: turn.stringIndex,
    structureId: turn.structureId,
    stepId: turn.stepId,
    order: [...order],
    index,
    direction: turn.direction,
    starter: turn.starter,
    noPass: turn.noPass,
    passes: [...passes],
    startedAt: turn.startedAt,
    ...(turn.seconds !== undefined ? { seconds: turn.seconds } : {}),
    ...(turnEndsAt !== undefined ? { turnEndsAt } : {}),
  };
}

/**
 * Remove one seat from the active round (a briefly admitted socket before a rekey), lowering
 * the current index when the seat sat before it and stopping the round if none is left.
 */
function dropTurnSeat(state: Draft, peer: string, at: number): void {
  const turn = state.turn ?? null;
  if (turn === null) return;
  const seat = turn.order.indexOf(peer);
  if (seat < 0) return;
  const order = turn.order.filter((candidate) => candidate !== peer);
  const passes = turn.passes.filter((candidate) => candidate !== peer);
  if (order.length === 0) {
    state.turnRounds = [
      ...(state.turnRounds ?? []),
      recordOf({ ...turn, order, passes }, at, 'stopped'),
    ];
    state.turn = null;
    return;
  }
  const index =
    seat < turn.index
      ? turn.index - 1
      : seat === turn.index
        ? Math.min(seat, order.length - 1)
        : turn.index;
  const deadline =
    seat === turn.index && turn.seconds !== undefined ? at + turn.seconds * 1000 : turn.turnEndsAt;
  state.turn = turnWith(turn, order, passes, index, deadline);
}

function syncTurnRoster(state: Draft, at: number): void {
  const turn = state.turn ?? null;
  if (turn === null) return;
  const present = new Set(speakersOf(state.roster));
  const currentPeer = turn.order[turn.index];
  // Dedupe by keeping the first occurrence: a rekey can briefly leave two ids for one person.
  const seen = new Set<string>();
  const order: string[] = [];
  for (const peer of turn.order) {
    if (!present.has(peer) || seen.has(peer)) continue;
    seen.add(peer);
    order.push(peer);
  }
  for (const peer of speakersOf(state.roster)) {
    if (seen.has(peer)) continue;
    seen.add(peer);
    order.push(peer);
  }
  const seenPasses = new Set<string>();
  const passes: string[] = [];
  for (const peer of turn.passes) {
    if (!present.has(peer) || seenPasses.has(peer)) continue;
    seenPasses.add(peer);
    passes.push(peer);
  }
  if (order.length === 0) {
    state.turnRounds = [
      ...(state.turnRounds ?? []),
      recordOf({ ...turn, order, passes }, at, 'stopped'),
    ];
    state.turn = null;
    return;
  }
  const withDeadline = (index: number, turnEndsAt: number | undefined): TurnRound =>
    turnWith(turn, order, passes, index, turnEndsAt);
  if (currentPeer !== undefined && present.has(currentPeer)) {
    state.turn = withDeadline(order.indexOf(currentPeer), turn.turnEndsAt);
    return;
  }
  const oldOrder = new Set(turn.order);
  let nextPeer: string | undefined;
  for (let index = turn.index + 1; index < turn.order.length; index += 1) {
    const candidate = turn.order[index];
    if (candidate !== undefined && present.has(candidate)) {
      nextPeer = candidate;
      break;
    }
  }
  // A human who joined after the round started is appended after the old order.
  if (nextPeer === undefined) nextPeer = order.find((peer) => !oldOrder.has(peer));
  if (nextPeer === undefined) {
    state.turnRounds = [
      ...(state.turnRounds ?? []),
      recordOf({ ...turn, order, passes }, at, 'stopped'),
    ];
    state.turn = null;
    return;
  }
  const deadline = turn.seconds === undefined ? undefined : at + turn.seconds * 1000;
  state.turn = withDeadline(order.indexOf(nextPeer), deadline);
}

/** Keep the highest step index one string entry reached. */
function markReached(state: Draft, stringIndex: number, stepIndex: number): void {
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
function recorded(artifact: Artifact, entry: number | null): Artifact {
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
function stepIdAt(string: LsStringPlan, structureId: string, stepIndex: number): string {
  return (
    string.structures.find((structure) => structure.id === structureId)?.steps[stepIndex]?.id ?? ''
  );
}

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
 * Who takes part in an async step's gate: admitted, not banned, holding `contribute`. Agents
 * that contribute count like anybody else.
 */
export function gateEligible(state: SessionState): SessionMember[] {
  return state.roster.filter(
    (member) =>
      !isGuestMember(member) && !state.banned.includes(member.peer) && holds(member, 'contribute'),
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
  next.lobby = [];
  next.banned = [];
  // A held value is its author's until released (ADR 0035 §3): an agent's snapshot obeys the
  // same boundary as its live view, including held ballots.
  const keep = (artifact: Artifact): boolean =>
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
  return next;
}
