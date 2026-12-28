/**
 * The client part of a step that declares `roles`, the role holders a `writer: 'role'`
 * artifact answers to, and the derived holder of `roles.pick: 'derived'` (ADR 0050).
 *
 * `rotate` (a consulting trio, catalog §2.4): each group works one client at a time. In round
 * `r` the group's `r`-th member, in the group's own order, is the client, and the others
 * consult. A round past the group's size has no client, so everybody waits. A group under two
 * people has nobody to consult.
 *
 * `chosen` (catalog §1): the round's spotlight decides. Its client and consultants
 * have their roles wherever they sit; everybody else in a group observes.
 *
 * `open` (an open-seat structure, ADR 0035 §13): the people who took the free seats hold the
 * step's role.
 *
 * `derived` (a derived selection, ADR 0050): the holder is computed from a revealed grid's
 * person column by one published rule — most nominations; a tie goes to a self-nominee among
 * the tied (if any tied candidates nominated themself, they remain); still tied, a
 * deterministic lot seeded by room and step. There is no "current holder" step and no
 * facilitator pick.
 *
 * These are pure functions of the plan, the group's members and (for `chosen`) the round's
 * spotlight, so the engine (refusing a client's write), the view (filtering what the client
 * sees) and the facilitator's console all derive the same answer without storing it.
 */
import { isAssemblyMember } from './assembly.js';
import { cellsOf } from './grid.js';
import type { Artifact, GridPlan, SessionState, Spotlight, StepPlan } from './model.js';
import { sha256 } from './seat.js';
import { seatsOf } from './state/index.js';

/** A person's part in a roles step: a client, a consultant, an observer, or waiting for the rotation. */
export type StepRole = 'client' | 'consultant' | 'waiting' | 'observer';

/** The client of a group this step, or `undefined` when the group has none. */
export function clientOfGroup(
  step: Pick<StepPlan, 'roles'>,
  members: readonly string[],
): string | undefined {
  if (step.roles?.pick !== 'rotate' || members.length < 2) return undefined;
  return members[step.roles.round - 1];
}

/**
 * The spotlight that governs a step's roles: the record for the step's round. `undefined` when
 * the step chooses no spotlight (`rotate`, no roles) or chooses every round's client
 * (`round` 0), which no single round governs.
 */
export function spotlightOfStep(
  step: Pick<StepPlan, 'roles'>,
  spotlights: readonly Spotlight[],
  stringIndex: number,
): Spotlight | undefined {
  if (step.roles?.pick !== 'chosen' || step.roles.round === 0) return undefined;
  return spotlights.find(
    (spotlight) => spotlight.stringIndex === stringIndex && spotlight.round === step.roles?.round,
  );
}

/**
 * The part `peer` plays this step. A `chosen` step seats the spotlight's client and consultants
 * whether or not they are in a group (a `without: 'spotlight'` grouping leaves them out), so a
 * peer is `observer` only when it is in a group. `undefined` when the step declares no roles,
 * the peer has no part in it, or the role is derived (its holder is not a client or consultant).
 */
export function roleInGroup(
  step: Pick<StepPlan, 'roles'>,
  members: readonly string[],
  peer: string,
  spotlight?: Spotlight,
): StepRole | undefined {
  if (step.roles === undefined) return undefined;
  if (step.roles.pick === 'derived') return undefined;
  if (step.roles.pick === 'chosen') {
    if (spotlight?.client === peer) return 'client';
    if (spotlight?.consultants.includes(peer)) return 'consultant';
    return members.includes(peer) ? 'observer' : undefined;
  }
  if (!members.includes(peer)) return undefined;
  const client = clientOfGroup(step, members);
  if (client === undefined) return 'waiting';
  return client === peer ? 'client' : 'consultant';
}

/** One person's nominations in a grid's person column. */
export interface PersonTallyEntry {
  readonly peer: string;
  readonly count: number;
  /** True when this person nominated themself (their own row names them). */
  readonly selfNominee: boolean;
}

/** The count of one person column across a grid's rows: most nominations first, ties by peer id. */
export interface PersonTally {
  readonly entries: readonly PersonTallyEntry[];
  readonly total: number;
}

/** The public rule every derived role uses (shown on screen beside its tally). */
export const SELECTION_RULE =
  'Most nominations; a tie goes to a self-nominee among the tied; still tied: drawn by lot, and the screen says so.';

/**
 * Whether `peer` is an active deciding member who may hold a role (ADR 0073 §2): a person in
 * a people room, an agent in an assembly; never a guest or banned member.
 */
export function isRoleCandidate(state: SessionState, peer: string): boolean {
  const member = state.roster.find((candidate) => candidate.peer === peer);
  if (member === undefined) return false;
  // Participation (ADR 0073 §2): role candidates follow the predicate.
  if (!isAssemblyMember(state, member)) return false;
  if (member.kind === 'guest') return false;
  if (state.banned.includes(peer)) return false;
  return true;
}

function cleanTally(counts: Map<string, { count: number; selfNominee: boolean }>): PersonTally {
  const entries = [...counts.entries()]
    .map(([peer, value]) => ({ peer, count: value.count, selfNominee: value.selfNominee }))
    .filter((entry) => entry.count > 0)
    .sort((first, second) => second.count - first.count || first.peer.localeCompare(second.peer));
  return { entries, total: entries.reduce((sum, entry) => sum + entry.count, 0) };
}

/**
 * Count every entry in a person column across a grid's rows: each author's cell naming a peer
 * is one nomination. A self-nomination is an entry in the person's own row that names them.
 */
export function tallyPersonColumn(
  grid: GridPlan,
  columnId: string,
  values: readonly Artifact[],
): PersonTally {
  if (!grid.columns.some((column) => column.id === columnId && column.cell === 'person')) {
    return { entries: [], total: 0 };
  }
  const counts = new Map<string, { count: number; selfNominee: boolean }>();
  for (const value of values) {
    if (value.deleted === true || value.held === true) continue;
    for (const [row, columns] of Object.entries(cellsOf(value))) {
      const cell = columns[columnId];
      if (typeof cell !== 'string' || cell === '') continue;
      const entry = counts.get(cell) ?? { count: 0, selfNominee: false };
      entry.count += 1;
      if (row === cell) entry.selfNominee = true;
      counts.set(cell, entry);
    }
  }
  return cleanTally(counts);
}

/** Each row's newest visible person value in a column: row → peer id. */
function rowNominees(
  grid: GridPlan,
  columnId: string,
  values: readonly Artifact[],
): Map<string, string> {
  const rows = new Map<string, { peer: string; at: number }>();
  if (!grid.columns.some((column) => column.id === columnId && column.cell === 'person')) {
    return new Map();
  }
  const ordered = [...values]
    .filter((value) => value.deleted !== true && value.held !== true)
    .sort((first, second) => first.updatedAt - second.updatedAt);
  for (const value of ordered) {
    for (const [row, columns] of Object.entries(cellsOf(value))) {
      const cell = columns[columnId];
      if (typeof cell !== 'string' || cell === '') continue;
      rows.set(row, { peer: cell, at: value.updatedAt });
    }
  }
  return new Map([...rows.entries()].map(([row, entry]) => [row, entry.peer]));
}

/**
 * Count the final nomination per row: the primary grid's person cell for that row when it has
 * one, otherwise the fallback grid's cell for the same row (a change round: each person's
 * change if they made one, else their first nomination).
 */
function tallyWithFallback(
  primary: { grid: GridPlan; column: string; values: readonly Artifact[] },
  fallback: { grid: GridPlan; column: string; values: readonly Artifact[] },
): PersonTally {
  const primaryRows = rowNominees(primary.grid, primary.column, primary.values);
  const fallbackRows = rowNominees(fallback.grid, fallback.column, fallback.values);
  const rows = new Set([...primaryRows.keys(), ...fallbackRows.keys()]);
  const counts = new Map<string, { count: number; selfNominee: boolean }>();
  for (const row of rows) {
    const peer = primaryRows.get(row) ?? fallbackRows.get(row);
    if (peer === undefined) continue;
    const entry = counts.get(peer) ?? { count: 0, selfNominee: false };
    entry.count += 1;
    if (row === peer) entry.selfNominee = true;
    counts.set(peer, entry);
  }
  return cleanTally(counts);
}

/** How a derived role's holder was chosen. */
export type DerivationMethod = 'most' | 'self-nominee' | 'lot' | 'none';

/** A derived role's tally, tie handling and holder. */
export interface DerivedSelection {
  readonly artifact: string;
  readonly column: string;
  readonly fallback?: { readonly artifact: string; readonly column: string };
  readonly counts: readonly PersonTallyEntry[];
  /** The candidates tied for the highest count, in peer-id order. */
  readonly tied: readonly string[];
  readonly holder: string | null;
  readonly method: DerivationMethod;
  /** Present when the holder came from a lot: the candidates and the chosen index. */
  readonly lot?: { readonly candidates: readonly string[]; readonly index: number };
}

/** The inputs a derived rule reads when computing a holder, beyond the step's own plan. */
export interface DerivedSelectionContext {
  readonly sessionId: string;
  readonly stringIndex: number;
  /** True when `peer` may hold a role (a deciding member, not a guest or banned). */
  readonly isCandidate: (peer: string) => boolean;
}

/**
 * The derived holder of a step (`roles.pick: 'derived'`) from the supplied revealed artifact
 * values, or null when the step declares no derived role. Callers pass the values belonging
 * to the step (or the structure instance's latest source values).
 */
export function derivedSelectionFrom(
  step: Pick<StepPlan, 'id' | 'roles' | 'artifacts'>,
  values: readonly Artifact[],
  context: DerivedSelectionContext,
): DerivedSelection | null {
  const from = step.roles?.pick === 'derived' ? step.roles.from : undefined;
  if (from === undefined) return null;
  const valuesFor = (artifactId: string): Artifact[] =>
    values.filter(
      (value) => value.artifactId === artifactId && value.deleted !== true && value.held !== true,
    );
  const primary = step.artifacts.find((artifact) => artifact.id === from.artifact);
  const primaryGrid = primary?.kind === 'grid' ? primary.grid : undefined;
  const fallbackRef = from.fallback;
  const fallbackArtifact =
    fallbackRef === undefined
      ? undefined
      : step.artifacts.find((candidate) => candidate.id === fallbackRef.artifact);
  const fallbackGrid = fallbackArtifact?.kind === 'grid' ? fallbackArtifact.grid : undefined;
  const base = {
    artifact: from.artifact,
    column: from.column,
    ...(fallbackRef !== undefined ? { fallback: fallbackRef } : {}),
  };
  if (primaryGrid === undefined) {
    return { ...base, counts: [], tied: [], holder: null, method: 'none' };
  }
  const tally =
    fallbackRef === undefined || fallbackGrid === undefined
      ? tallyPersonColumn(primaryGrid, from.column, valuesFor(from.artifact))
      : tallyWithFallback(
          { grid: primaryGrid, column: from.column, values: valuesFor(from.artifact) },
          {
            grid: fallbackGrid,
            column: fallbackRef.column,
            values: valuesFor(fallbackRef.artifact),
          },
        );
  const entries = tally.entries.filter((entry) => context.isCandidate(entry.peer));
  if (entries.length === 0) {
    return { ...base, counts: [], tied: [], holder: null, method: 'none' };
  }
  const max = entries[0]?.count ?? 0;
  const tied = entries
    .filter((entry) => entry.count === max)
    .map((entry) => entry.peer)
    .sort();
  if (tied.length === 1) {
    return {
      ...base,
      counts: entries,
      tied,
      holder: tied[0] ?? null,
      method: 'most',
    };
  }
  const selfTied = entries
    .filter((entry) => entry.count === max && entry.selfNominee)
    .map((entry) => entry.peer)
    .sort();
  if (selfTied.length === 1) {
    return {
      ...base,
      counts: entries,
      tied,
      holder: selfTied[0] ?? null,
      method: 'self-nominee',
    };
  }
  const candidates = selfTied.length > 1 ? selfTied : tied;
  const seed = [
    context.sessionId,
    String(context.stringIndex),
    from.artifact,
    from.column,
    // The tally source is part of the seed, never the step: the same rule applied in the
    // proposal, consent, nominee and result steps of one selection picks the same person.
    from.fallback?.artifact ?? '',
    from.fallback?.column ?? '',
    ...candidates,
  ].join('\u0000');
  const digest = sha256(new TextEncoder().encode(seed));
  const index =
    ((((digest[0] as number) << 24) |
      ((digest[1] as number) << 16) |
      ((digest[2] as number) << 8) |
      (digest[3] as number)) >>>
      0) %
    candidates.length;
  return {
    ...base,
    counts: entries,
    tied,
    holder: candidates[index] ?? null,
    method: 'lot',
    lot: { candidates, index },
  };
}

/**
 * The derived holder of the running or recorded step from `state.artifacts` of that step.
 */
export function derivedSelectionOf(
  state: SessionState,
  step: Pick<StepPlan, 'id' | 'roles' | 'artifacts'>,
): DerivedSelection | null {
  return derivedSelectionFrom(
    step,
    state.artifacts.filter((value) => value.stepId === step.id),
    {
      sessionId: state.sessionId,
      stringIndex: state.stringIndex ?? 0,
      isCandidate: (peer) => isRoleCandidate(state, peer),
    },
  );
}

/**
 * The people who hold the step's role: a rotate step's group clients, a chosen step's
 * spotlight client, an open step's seated people, or a derived step's computed holder.
 */
export function roleHoldersOf(
  state: SessionState,
  step: Pick<StepPlan, 'id' | 'roles' | 'artifacts'>,
): readonly string[] {
  const roles = step.roles;
  if (roles === undefined) return [];
  const active = (peer: string): boolean => isRoleCandidate(state, peer);
  if (roles.pick === 'rotate') {
    const clients: string[] = [];
    for (const group of state.groups) {
      const client = clientOfGroup({ roles }, group.members);
      if (client !== undefined && active(client) && !clients.includes(client)) clients.push(client);
    }
    return clients;
  }
  if (roles.pick === 'chosen') {
    const client = spotlightOfStep({ roles }, state.spotlights, state.stringIndex ?? 0)?.client;
    return client === undefined || !active(client) ? [] : [client];
  }
  if (roles.pick === 'open') {
    return seatsOf(state, state.stringIndex ?? 0, step.id).filter((peer) => active(peer));
  }
  if (roles.pick === 'derived') {
    const selection = derivedSelectionOf(state, step);
    return selection?.holder == null ? [] : [selection.holder];
  }
  return [];
}
