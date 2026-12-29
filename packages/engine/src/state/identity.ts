/**
 * Moving one person's identity references when their socket id changes or they leave.
 */
import {
  cloneRoleRound,
  cloneRotation,
  cloneStationWalk,
  cloneTurn,
  cloneTurnRecord,
} from './clone.js';
import type { Draft } from './shared.js';
import type { Artifact, GridPlan } from '../model.js';
import { renamedValueTarget } from '../prompt-answers.js';

/**
 * Everything one socket owned moves to another: their own notes (never a group's output, which
 * belongs to the group id), their place in the current grouping and in a running rotation, and
 * the values a summary screen names. Used when a person comes back on a new socket, whether the
 * move is the identity claim itself or the admission that preceded it.
 */
export function moveOwnership(state: Draft, from: string, to: string): Draft {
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
  state.promptAnswers = state.promptAnswers.map((answered) => {
    // A value's card names its owner (`note:<artifactId>@<owner>`): it follows the owner too.
    const target = renamedValueTarget(answered.target, from, to);
    const card = target === answered.target ? answered : { ...answered, target };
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
export function dropPromptAnswers(state: Draft, peer: string): void {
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
export function moveIdentityReferences(state: Draft, from: string, to: string): void {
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
  if (state.flags !== undefined) {
    state.flags = state.flags.map((flag) => ({
      ...flag,
      peer: flag.peer === from ? to : flag.peer,
      ...(flag.relayedBy === from ? { relayedBy: to } : {}),
    }));
  }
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
      ...(change.member !== undefined ? { member: rename(change.member) } : {}),
      ...(change.relayedBy !== undefined ? { relayedBy: rename(change.relayedBy) } : {}),
      ...(change.response !== undefined ? { response: { ...change.response } } : {}),
      answers: change.answers.map((answer) => ({
        ...answer,
        peer: rename(answer.peer),
        ...(answer.relayedBy !== undefined ? { relayedBy: rename(answer.relayedBy) } : {}),
      })),
      ...(change.agreedBy !== undefined
        ? { agreedBy: change.agreedBy.map((peer) => rename(peer)) }
        : {}),
      ...(change.blocked !== undefined ? { blocked: { ...change.blocked } } : {}),
    }));
  }
  // A removal or suspension follows the person's socket id too (ADR 0065).
  if (state.removals !== undefined) {
    state.removals = state.removals.map((record) =>
      record.member === from ? { ...record, member: to } : record,
    );
  }
  if (state.suspensions !== undefined) {
    state.suspensions = state.suspensions.map((record) =>
      record.member === from ? { ...record, member: to } : record,
    );
  }
  // An expansion answer and a proposal stay their person's after a reconnect, like a process change.
  if (state.expansionAnswers !== undefined) {
    state.expansionAnswers = state.expansionAnswers.map((answer) => ({
      ...answer,
      peer: answer.peer === from ? to : answer.peer,
      ...(answer.relayedBy !== undefined
        ? { relayedBy: answer.relayedBy === from ? to : answer.relayedBy }
        : {}),
    }));
  }
  // The frame's answers (and who agreed it) belong to the same people across a reconnect.
  if (state.frame !== undefined && state.frame !== null) {
    const rename = (peer: string): string => (peer === from ? to : peer);
    state.frame = {
      ...state.frame,
      answers: state.frame.answers.map((answer) => ({
        ...answer,
        peer: rename(answer.peer),
        ...(answer.relayedBy !== undefined ? { relayedBy: rename(answer.relayedBy) } : {}),
      })),
      ...(state.frame.agreedBy !== undefined ? { agreedBy: state.frame.agreedBy.map(rename) } : {}),
    };
  }
  state.proposals = state.proposals.map((proposal) =>
    proposal.by === from ? { ...proposal, by: to } : proposal,
  );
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
export function dropFromGate(state: Draft, peer: string): void {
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
export function releaseSeats(state: Draft, peer: string): void {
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
