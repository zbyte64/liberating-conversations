/**
 * Deep copies of session state, so no caller or snapshot ever shares mutable lists with another.
 */
import type { ActiveCharterField } from '../charter.js';
import type {
  CohortNode,
  CohortSpan,
  GateState,
  Group,
  LsStringPlan,
  RoleRound,
  RotationState,
  SessionState,
  StationWalk,
  Tempo,
  TurnRecord,
  TurnRound,
} from '../model.js';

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
    ...(state.departures !== undefined
      ? { departures: state.departures.map((entry) => ({ ...entry })) }
      : {}),
    removals: (state.removals ?? []).map((record) => ({
      ...record,
      agreedBy: [...record.agreedBy],
    })),
    ...(state.suspensions !== undefined
      ? { suspensions: state.suspensions.map((record) => ({ ...record })) }
      : {}),
    settings: {
      ...state.settings,
    },
    ...(state.catalogue !== undefined ? { catalogue: { ...state.catalogue } } : {}),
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
    ...(state.flags !== undefined ? { flags: state.flags.map((flag) => ({ ...flag })) } : {}),
    ...(state.repliesOff !== undefined ? { repliesOff: { ...state.repliesOff } } : {}),
    ...(state.withheldHistory !== undefined
      ? { withheldHistory: state.withheldHistory.map((entry) => ({ ...entry })) }
      : {}),
    frame: cloneFrame(state.frame ?? null),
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
            ...(card.watcherCounts !== undefined
              ? { watcherCounts: { ...card.watcherCounts } }
              : {}),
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
            ...(change.response !== undefined ? { response: { ...change.response } } : {}),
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

/** Copy the frame, its answers, clause and previous snapshot so snapshots share nothing. */
function cloneFrame(frame: SessionState['frame']): SessionState['frame'] {
  if (frame === null || frame === undefined) return null;
  return {
    ...frame,
    answers: frame.answers.map((answer) => ({ ...answer })),
    ...(frame.lazyConsent !== undefined ? { lazyConsent: { ...frame.lazyConsent } } : {}),
    ...(frame.previous !== undefined
      ? {
          previous: {
            string: cloneString(frame.previous.string),
            ...(frame.previous.lazyConsent !== undefined
              ? { lazyConsent: { ...frame.previous.lazyConsent } }
              : {}),
          },
        }
      : {}),
    ...(frame.agreedBy !== undefined ? { agreedBy: [...frame.agreedBy] } : {}),
    ...(frame.adoptedCharter !== undefined
      ? { adoptedCharter: cloneCharterFields(frame.adoptedCharter) }
      : {}),
  };
}

/** Copy charter field rows so snapshots share no mutable list. */
function cloneCharterFields(fields: readonly ActiveCharterField[]): ActiveCharterField[] {
  return fields.map(
    (field) =>
      ({
        ...field,
        ...(field.agreedBy !== undefined ? { agreedBy: [...field.agreedBy] } : {}),
        ...(field.field === 'languages' ? { value: [...field.value] } : {}),
      }) as ActiveCharterField,
  );
}

export function cloneGroups(groups: readonly Group[]): Group[] {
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

export function cloneCohortSpan(span: CohortSpan): CohortSpan {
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
export function cloneRotation(rotation: RotationState): RotationState {
  return {
    ...rotation,
    seats: [...rotation.seats],
    seen: rotation.seen.map(([first, second]) => [first, second] as [string, string]),
  };
}

/** A rotating-roles round with its own group arrays. */
export function cloneRoleRound(round: RoleRound): RoleRound {
  return { ...round, groups: round.groups.map((group) => [...group]) };
}

/** A stations walk with its own station and audience arrays. */
export function cloneStationWalk(walk: StationWalk): StationWalk {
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

export function cloneString(string: LsStringPlan): LsStringPlan {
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

/** A speaking round copied so snapshots never share its lists. */
export function cloneTurn(turn: TurnRound): TurnRound {
  return { ...turn, order: [...turn.order], passes: [...turn.passes] };
}

/** A completed speaking round copied the same way. */
export function cloneTurnRecord(record: TurnRecord): TurnRecord {
  return { ...record, order: [...record.order], passes: [...record.passes] };
}
