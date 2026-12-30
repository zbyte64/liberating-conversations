/**
 * Grouping a step: seating the room, stations, positions and partnership history.
 */
import { rotationRound } from './rotation.js';
import {
  callers,
  core,
  exactGroups,
  fold,
  groupsOf,
  merge,
  pairs,
  type Station,
  stationRound,
} from '../grouping.js';
import type {
  Artifact,
  Group,
  RoleRound,
  RotationState,
  SessionMember,
  SessionState,
  Spotlight,
  StationWalk,
  StepPlan,
  StructurePlan,
} from '../model.js';
import { isAssemblyMember } from '../assembly.js';
import { holds } from '../capabilities.js';
import type { AssemblyKind } from '../assembly.js';
import { isGuestMember } from '../state/index.js';

// ------------------------------------------------------------------ grouping

/** The roster in stable admission order, so a rejoin that moves an entry changes no seat. */
function admissionOrder(roster: readonly SessionMember[]): SessionMember[] {
  return roster
    .map((member, index) => ({ member, index }))
    .sort((a, b) => a.member.joinedAt - b.member.joinedAt || a.index - b.index)
    .map((entry) => entry.member);
}

/**
 * Whether grouping seats this member with others (ADR 0073 §2: agents in an assembly, people
 * otherwise). In an agent assembly a facilitator-only member (no `contribute`, §3) never writes,
 * so seating it in a pair or small group would leave its partners talking to nobody.
 */
export function isGroupedMember(member: SessionMember, assembly?: AssemblyKind): boolean {
  return (
    isAssemblyMember({ assembly }, member) && (assembly !== 'agents' || holds(member, 'contribute'))
  );
}

/**
 * Deciding members present who are grouped ({@link isGroupedMember}), in stable admission
 * order. Used for grouping and the rotation's circle.
 */
export function humansInAdmissionOrder(
  roster: readonly SessionMember[],
  assembly?: AssemblyKind,
): string[] {
  return (
    admissionOrder(roster)
      // Participation (ADR 0073 §2): grouping follows the predicate.
      .filter((member) => isGroupedMember(member, assembly) && !isGuestMember(member))
      .map((member) => member.peer)
  );
}

/**
 * A late joiner's seat at the next regroup: the smallest existing group (ties keep the
 * earlier group), appended after the people already seated there, so nobody already in a
 * group moves and no existing client or presenter changes chair.
 */
function seatMissingHumans(groups: string[][], people: readonly string[]): void {
  const seated = new Set(groups.flat());
  for (const peer of people) {
    if (seated.has(peer)) continue;
    let target: string[] | undefined;
    for (const group of groups) {
      if (target === undefined || group.length < target.length) target = group;
    }
    if (target === undefined) groups.push([peer]);
    else target.push(peer);
    seated.add(peer);
  }
}

/**
 * The station walk a step enters: the station cards snapshotted when the setup step ended,
 * reused for every round of the walk. Null for any other step.
 */
function stationWalkFor(
  state: SessionState,
  step: StepPlan,
  stringIndex: number,
  structureId: string,
  previousStep: StepPlan | undefined,
): StationWalk | null {
  const rule = step.grouping;
  if (rule.kind !== 'stations') return null;
  const from = rule.from ?? 'stations';
  const existing = state.stationWalk;
  if (
    existing !== null &&
    existing.stringIndex === stringIndex &&
    existing.structureId === structureId &&
    existing.from === from
  ) {
    return existing;
  }
  // The walk begins when a step outside it ends (the setup step): snapshot the live cards
  // that step holds. A card created later in the walk never seats anyone.
  const stations = previousStep === undefined ? [] : (stationsOf(state, step, previousStep) ?? []);
  return {
    stringIndex,
    structureId,
    from,
    stations,
    audiences:
      stations.length === 0
        ? []
        : stationRound(humansInAdmissionOrder(state.roster, state.assembly), stations, 1).map(
            (group) => group.members.slice(1),
          ),
  };
}

export interface StepSeating {
  readonly groups: Group[];
  readonly roleRound: RoleRound | null;
  readonly stationWalk: StationWalk | null;
}

/**
 * The grouping, round seats and station snapshot a step starts with. A rotating-roles round's
 * seats and client are fixed at the round's first step and reused by its later steps; a
 * stations walk reuses the snapshot its setup step established.
 */
export function seatStep(options: {
  readonly state: SessionState;
  readonly step: StepPlan;
  readonly stepIndex: number;
  readonly stringIndex: number;
  readonly structureId: string;
  readonly previousGroups: readonly Group[];
  readonly previousStep?: StepPlan;
  readonly rotation: RotationState | null;
  readonly positions?: ReadonlyMap<string, number>;
  readonly spotlight?: Spotlight;
}): StepSeating {
  const { state, step, stepIndex, stringIndex, structureId } = options;
  const stationWalk = stationWalkFor(state, step, stringIndex, structureId, options.previousStep);
  const stations = stationWalk?.stations;
  const derive = (roleRound: RoleRound | null): Group[] =>
    groupsForStep(
      step,
      state.roster,
      options.previousGroups,
      stepIndex,
      options.rotation,
      options.positions,
      options.spotlight,
      stations,
      roleRound,
      stationWalk,
      state.assembly,
    );
  if (step.roles?.pick === 'rotate') {
    const existing = state.roleRound;
    if (
      existing !== null &&
      existing.stringIndex === stringIndex &&
      existing.structureId === structureId &&
      existing.round === step.roles.round
    ) {
      return { groups: derive(existing), roleRound: existing, stationWalk };
    }
    const groups = derive(null);
    // Participation (ADR 0073 §2): watchers/guests are not the circle's deciding members.
    const apart = new Set(
      state.roster
        .filter((member) => !isAssemblyMember(state, member) || isGuestMember(member))
        .map((member) => member.peer),
    );
    const roleRound: RoleRound = {
      stringIndex,
      structureId,
      round: step.roles.round,
      groups: groups
        .map((group) => group.members.filter((peer) => !apart.has(peer)))
        .filter((members) => members.length > 0),
    };
    return { groups, roleRound, stationWalk };
  }
  return { groups: derive(null), roleRound: null, stationWalk };
}

/**
 * The grouping for a step, from the roster and what happened before. Pure: everything a rule
 * needs beyond the roster is passed in, and nothing here remembers earlier steps.
 *
 * - `solo`, `pairs`, `groupsOf`, `merge`, `all` work from the roster or the previous step;
 * - `rotatePairs` turns the circle over the rotation's seats (see {@link rotationRound}).
 *   `rotation.round` is the 0-based index of the turn, so the first round of a step is turn 0;
 * - `exact` makes groups of exactly `size` (a trio structure), leaving one smaller group;
 * - `callout` makes `count` one-person groups (whoever calls) and one group of everybody else;
 * - `fold` orders people by their `positions` (see {@link foldPositions}) and folds the line;
 * - `groupsOf` with `without: 'spotlight'` leaves the round's client and consultants out, so
 *   they are seated in no group (`spotlight` is the round's record, when one is chosen);
 * - a rotating-roles round reuses its `roleRound` seats (fixed at the round's first step) and
 *   a station walk reuses its `stationWalk` snapshot;
 * - any human present who is not in a derived group (a late joiner) joins the smallest group,
 *   so the next regroup seats them.
 */
export function groupsForStep(
  step: StepPlan,
  roster: readonly SessionMember[],
  previous: readonly Group[],
  stepIndex: number,
  rotation: RotationState | null = null,
  positions?: ReadonlyMap<string, number>,
  spotlight?: Spotlight,
  stations?: readonly Station[],
  roleRound?: RoleRound | null,
  stationWalk?: StationWalk | null,
  assembly?: AssemblyKind,
): Group[] {
  const ordered = admissionOrder(roster).filter((member) => !isGuestMember(member));
  // Participation (ADR 0073 §2): grouping follows the predicate. `people` are the deciding
  // members grouped by the rule (agents in an assembly, people otherwise); `agents` (kept as
  // the historical variable name) are the others, who consult alone except on an `all` step.
  const agents = ordered
    .filter((member) => !isGroupedMember(member, assembly))
    .map((member) => member.peer);
  const people = ordered
    .filter((member) => isGroupedMember(member, assembly))
    .map((member) => member.peer);
  const rule = step.grouping;
  if (rule.kind === 'stations') {
    // A station group is named by its card, so it keeps its id across the rounds that seat it.
    // Agents consult alone, as under every rule but `all`.
    let seated: { readonly station?: string; readonly members: string[] }[];
    if (stationWalk !== null && stationWalk !== undefined && stationWalk.stations.length > 0) {
      const present = new Set(people);
      const presenters = new Set(stationWalk.stations.map((station) => station.presenter));
      const audiences = stationWalk.stations.map((_, index) =>
        (stationWalk.audiences[index] ?? []).filter((peer) => present.has(peer)),
      );
      const seatedIn = new Set(audiences.flat());
      for (const peer of people) {
        if (presenters.has(peer) || seatedIn.has(peer)) continue;
        let smallest = 0;
        for (let index = 1; index < audiences.length; index += 1) {
          if ((audiences[index]?.length ?? 0) < (audiences[smallest]?.length ?? 0)) {
            smallest = index;
          }
        }
        (audiences[smallest] as string[]).push(peer);
        seatedIn.add(peer);
      }
      const count = stationWalk.stations.length;
      const round = rule.round ?? 1;
      seated = stationWalk.stations.map((station, index) => {
        const group = (((index - (round - 1)) % count) + count) % count;
        return {
          station: station.id,
          members: [station.presenter, ...((audiences[group] ?? []) as string[])],
        };
      });
    } else {
      seated = stationRound(people, stationWalk?.stations ?? stations ?? [], rule.round ?? 1);
    }
    const grouped = seated.map((group) => ({
      id: group.station === undefined ? `g${stepIndex + 1}-1` : `station-${group.station}`,
      members: [...group.members],
    }));
    const alone = agents.map((agent, index) => ({
      id: `g${stepIndex + 1}-${grouped.length + index + 1}`,
      members: [agent],
    }));
    return [...grouped, ...alone];
  }
  if (
    step.roles?.pick === 'rotate' &&
    roleRound !== null &&
    roleRound !== undefined &&
    roleRound.round === step.roles.round
  ) {
    const present = new Set(people);
    const groups = roleRound.groups
      .map((members) => members.filter((peer) => present.has(peer)))
      .filter((members) => members.length > 0);
    seatMissingHumans(groups, people);
    const seated = groups.map((members, index) => ({
      id: `g${stepIndex + 1}-${index + 1}`,
      members,
    }));
    const alone = agents.map((agent, index) => ({
      id: `g${stepIndex + 1}-${seated.length + index + 1}`,
      members: [agent],
    }));
    return [...seated, ...alone];
  }
  const raw: string[][] = [];
  switch (rule.kind) {
    case 'solo':
      raw.push(...people.map((peer) => [peer]));
      break;
    case 'pairs':
      raw.push(...pairs(people));
      break;
    case 'groupsOf': {
      const left = new Set(
        rule.without === 'spotlight' && spotlight !== undefined
          ? [
              ...(spotlight.client !== undefined ? [spotlight.client] : []),
              ...spotlight.consultants,
            ]
          : [],
      );
      raw.push(
        ...groupsOf(
          people.filter((peer) => !left.has(peer)),
          rule.min ?? 3,
          rule.max ?? 4,
        ),
      );
      break;
    }
    case 'merge': {
      // Fold the previous step's groups; a solo step's groups are single people, which the
      // merge treats as units to combine. `merge` is the tested unit-preserving algorithm
      // (`test/grouping.property.test.ts`) — an inline copy here once split a pair. An agent
      // never sat in a human group, so its singleton never folds into one either.
      const agentSet = new Set(agents);
      const units =
        previous.length > 0
          ? previous
              .map((group) => group.members.filter((peer) => !agentSet.has(peer)))
              .filter((members) => members.length > 0)
          : people.map((peer) => [peer]);
      const target = Math.max(2, rule.size ?? 4);
      const limit = rule.max ?? target + 2;
      raw.push(...merge(units, target, limit));
      break;
    }
    case 'rotatePairs':
      raw.push(
        ...rotationRound(rotation?.seats ?? people, rotation?.round ?? 0, rotation?.seen ?? []),
      );
      break;
    case 'exact':
      raw.push(...exactGroups(people, rule.size ?? 3));
      break;
    case 'fold':
      raw.push(...fold(people, (peer) => positions?.get(peer), rule.size === 4 ? 4 : 2));
      break;
    case 'callout': {
      const chosen = callers(people, rule.count ?? 1);
      raw.push(...chosen);
      raw.push(
        ...core(
          people,
          chosen.map((group) => group[0] as string),
        ),
      );
      break;
    }
    case 'all':
      if (people.length > 0) raw.push([...people]);
      break;
  }
  // A late joiner who arrived after the step began is seated at the next regroup: the smallest
  // group, so nobody already seated moves. The rules that derive from the roster already
  // include everybody; `merge` folds the previous step's groups and would otherwise drop the
  // newcomer, and a stale rotation seat list would too. Rules that deliberately seat somebody
  // in no group (`groupsOf` without the spotlight) leave them out.
  if (rule.kind === 'merge' || rule.kind === 'rotatePairs') seatMissingHumans(raw, people);
  // An agent never sits in a human group: it consults alone. An `all` step is the exception —
  // the shared harvest is exactly where an agent belongs — and with no humans present the
  // agents are the whole room.
  if (rule.kind === 'all') {
    if (agents.length > 0) {
      if (raw.length === 0) raw.push([...agents]);
      else (raw[0] as string[]).push(...agents);
    }
  } else {
    for (const agent of agents) raw.push([agent]);
  }
  return raw.map((members, index) => ({ id: `g${stepIndex + 1}-${index + 1}`, members }));
}

/** One value of a position artifact: its parsed axis values (absent or malformed: none). */
export function positionOf(artifact: Artifact): Readonly<Record<string, number>> {
  try {
    const parsed = JSON.parse(artifact.text) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, number] => typeof entry[1] === 'number',
      ),
    );
  } catch {
    return {};
  }
}

/**
 * Where each person stood on the axis a `fold` step orders its line by: the value of the
 * position artifact (`from`) the step being left holds. The axis is the rule's, or else the
 * artifact's first. Absent when the step does not fold, or nobody has a value yet (then
 * everybody counts as the middle, so the line is roster order).
 */
export function foldPositions(
  state: SessionState,
  step: StepPlan,
  previous: StepPlan,
): ReadonlyMap<string, number> | undefined {
  const rule = step.grouping;
  if (rule.kind !== 'fold' || rule.from === undefined) return undefined;
  const declared = previous.artifacts.find((artifact) => artifact.id === rule.from);
  const axis = rule.axis ?? declared?.axes?.[0];
  if (axis === undefined) return undefined;
  const values = new Map<string, number>();
  for (const artifact of state.artifacts) {
    if (artifact.stepId !== previous.id || artifact.artifactId !== rule.from) continue;
    const value = positionOf(artifact)[axis];
    if (value !== undefined) values.set(artifact.owner, value);
  }
  return values;
}

/**
 * The stations a `stations` step seats: the live cards of `from` that the step being left holds,
 * one per presenter (their first card, in the order the session wrote them). Absent when the
 * step does not seat stations.
 */
export function stationsOf(
  state: SessionState,
  step: StepPlan,
  previous: StepPlan,
): Station[] | undefined {
  const rule = step.grouping;
  if (rule.kind !== 'stations' || rule.from === undefined) return undefined;
  // Participation (ADR 0073 §2): station presenters are the room's deciding members.
  const humans = new Set(
    state.roster
      .filter((member) => isAssemblyMember(state, member) && !isGuestMember(member))
      .map((member) => member.peer),
  );
  const presenters = new Set<string>();
  const stations: Station[] = [];
  for (const artifact of state.artifacts) {
    if (artifact.stepId !== previous.id || artifact.artifactId !== rule.from) continue;
    if (artifact.noteId === undefined || artifact.deleted === true) continue;
    if (!humans.has(artifact.owner) || presenters.has(artifact.owner)) continue;
    presenters.add(artifact.owner);
    stations.push({ id: artifact.noteId, presenter: artifact.owner });
  }
  return stations;
}

/**
 * Why the walk cannot start yet, or undefined when it can. Only the advance into the walk is held:
 * rounds past the stations are skipped, not checked. Every station needs a listener to visit it, so
 * a room with stations but nobody left to listen (or more stations than listeners) holds at the step
 * before, and the audience is never seated alone. A walk has rounds for at most its stations steps.
 */
export function stationsHold(
  state: SessionState,
  structure: StructurePlan,
  next: StepPlan,
  previous: StepPlan,
): string | undefined {
  if (next.grouping.kind !== 'stations' || previous.grouping.kind === 'stations') return undefined;
  const stations = stationsOf(state, next, previous) ?? [];
  if (stations.length === 0) {
    return 'Nobody has set up a station yet: presenters put up a station card first.';
  }
  const presenters = new Set(stations.map((station) => station.presenter));
  // Participation (ADR 0073 §2): listeners are the room's deciding members.
  const listeners = state.roster.filter(
    (member) =>
      isAssemblyMember(state, member) && !isGuestMember(member) && !presenters.has(member.peer),
  ).length;
  if (listeners === 0) {
    return 'Nobody is left to visit a station: ask one or two presenters to take their card back.';
  }
  if (stations.length > listeners) {
    const extra = stations.length - listeners;
    return `There are ${stations.length} stations for ${listeners} listening: ask ${extra} ${extra === 1 ? 'presenter' : 'presenters'} to take a card back.`;
  }
  const rounds = walkRounds(structure);
  if (stations.length > rounds) {
    const extra = stations.length - rounds;
    return `There are ${stations.length} stations, but the walk has ${rounds} rounds: ask ${extra} ${extra === 1 ? 'presenter' : 'presenters'} to take a card back.`;
  }
  return undefined;
}

/** The most rounds the walk's stations steps run: a station past them could never be visited. */
function walkRounds(structure: StructurePlan): number {
  return Math.max(
    0,
    ...structure.steps.map((step) =>
      step.grouping.kind === 'stations' ? (step.grouping.round ?? 0) : 0,
    ),
  );
}

/** Every partnership the past rounds produced (a trio contributes three). */
export function partnershipsOf(rounds: readonly (readonly Group[])[]): [string, string][] {
  const met: [string, string][] = [];
  for (const round of rounds) {
    for (const group of round) {
      for (let first = 0; first < group.members.length; first += 1) {
        for (let second = first + 1; second < group.members.length; second += 1) {
          met.push([group.members[first] as string, group.members[second] as string]);
        }
      }
    }
  }
  return met;
}
