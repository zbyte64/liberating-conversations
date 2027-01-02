/**
 * Artifact writes: positions, choices, scores, placements, cells, votes and ratings.
 */
import { foldedInto, noLiveCard } from './missing-card.js';
import {
  gateClosedRefusal,
  ownerOf,
  placementsOf,
  type VoteDot,
  votesOf,
  writerRefusal,
  writeStep,
} from './artifacts.js';
import { positionOf } from './groups.js';
import { liveCard } from './links.js';
import { externalFlag, heldFlag } from './organize.js';
import { routedFor } from './seating.js';
import { type CommandContext, reject } from './shared.js';
import { encodeChoiceValue, proposalVersionOf, recordChoice } from '../consent.js';
import { cellsOf, type GridCellValue } from '../grid.js';
import type {
  Artifact,
  ArtifactPlan,
  Command,
  CommandResult,
  SessionMember,
  SessionState,
  StepPlan,
} from '../model.js';
import { isScoreValue, parseScoreText, type ScoreValue } from '../score.js';
import { isAssemblyMember } from '../assembly.js';
import { isGuestMember, memberOf, releasedAt } from '../state/index.js';

/**
 * Place the sender on one axis of a `position` artifact. The value is rounded to three decimals
 * and written with the owner's other axes, in declaration order; one value per person.
 */
export function setPosition(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'setPosition' }>,
  context: CommandContext,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared || declared.kind !== 'position') {
    return reject('unknown-artifact', collectsNo(step, 'position', 'position', command.artifactId));
  }
  const sender = memberOf(state, from) as SessionMember;
  // Safety boundary (ADR 0073 §2): agents-excluded stays keyed on the agent flag.
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const refused = writerRefusal(state, step, declared, sender, from);
  if (refused) return refused;
  const axes = declared.axes ?? [];
  if (!axes.includes(command.axis)) {
    return reject('invalid', `${command.axis} is not an axis of ${declared.id}`);
  }
  if (!Number.isFinite(command.value) || command.value < 0 || command.value > 1) {
    return reject('invalid', 'a position is a fraction of the axis, 0 to 1');
  }
  const current = state.artifacts.find(
    (artifact) =>
      artifact.stepId === step.id && artifact.artifactId === declared.id && artifact.owner === from,
  );
  const held = current ? positionOf(current) : {};
  const values: Record<string, number> = {};
  for (const axis of axes) {
    const value = axis === command.axis ? command.value : held[axis];
    if (value !== undefined) values[axis] = Math.round(value * 1000) / 1000;
  }
  const artifact: Artifact = {
    stepId: step.id,
    artifactId: declared.id,
    owner: from,
    scope: 'participant',
    text: JSON.stringify(values),
    ...heldFlag(state, step.id, declared, from),
    updatedAt: context.now,
  };
  return { ok: true, events: [{ type: 'artifactPosted', artifact }] };
}

/** The longest reason a not yet or an object answer carries. */
const CHOICE_REASON_MAX = 500;

/**
 * Choose one option for one card of a `choice` artifact (ADR 0035 §12), or clear it with
 * `null`. The card must be a live card of the artifact's `of` in this step, the option one the
 * artifact declares, and the choice belongs to the sender (a consent round is per person).
 */
export function choose(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'choose' }>,
  context: CommandContext,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared || declared.kind !== 'choice') {
    return reject('unknown-artifact', collectsNo(step, 'choice', 'choice', command.artifactId));
  }
  const sender = memberOf(state, from) as SessionMember;
  // Safety boundary (ADR 0073 §2): agents-excluded stays keyed on the agent flag.
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const refused = writerRefusal(state, step, declared, sender, from);
  if (refused) return refused;
  const of = declared.of ?? '';
  if (!liveCard(state, step.id, of, command.noteId)) {
    return reject('unknown-note', noLiveCard(state, step.id, of, command.noteId));
  }
  if (
    command.option !== null &&
    !(declared.options ?? []).some((option) => option.id === command.option)
  ) {
    return reject('invalid', `${command.option} is not an option of ${declared.id}`);
  }
  const reason = command.reason?.trim();
  if (command.reason !== undefined) {
    if (
      declared.consent !== true ||
      (command.option !== 'not-yet' && command.option !== 'object')
    ) {
      return reject('invalid', 'a reason goes only with a not yet or an object answer');
    }
    if (reason === undefined || reason.length < 1 || reason.length > CHOICE_REASON_MAX) {
      return reject('invalid', `a reason is 1 to ${CHOICE_REASON_MAX} characters`);
    }
  }
  const owner = ownerOf(state, from, declared.scope === 'group');
  if (owner === undefined) {
    return reject('no-core-group', `${from} is not in a group this step writes to`);
  }
  let current = state.artifacts.find(
    (artifact) =>
      artifact.stepId === step.id &&
      artifact.artifactId === declared.id &&
      artifact.owner === owner,
  );
  if (current === undefined) {
    // A loop re-entry starts the step's live artifacts empty; the earlier cast is still in
    // the record, so the new cast extends its history instead of wiping it (ADR 0049).
    const entryIndex = state.stringIndex ?? 0;
    current = state.outputs
      .filter(
        (artifact) =>
          artifact.stepId === step.id &&
          artifact.artifactId === declared.id &&
          artifact.owner === owner &&
          (artifact.entry === undefined || artifact.entry === entryIndex),
      )
      .sort((first, second) => second.updatedAt - first.updatedAt)[0];
  }
  // A consent verdict is stamped with the proposal card's current version (ADR 0049): a
  // choice cast on an older version stays in the trail but no longer counts.
  const targetCard =
    declared.consent === true
      ? state.artifacts.find(
          (value) =>
            value.stepId === step.id &&
            value.artifactId === of &&
            value.noteId === command.noteId &&
            value.deleted !== true,
        )
      : undefined;
  const version = targetCard === undefined ? 1 : proposalVersionOf(targetCard);
  const pass = (state.stepVisits ?? []).find(
    (visit) => visit.stringIndex === (state.stringIndex ?? 0) && visit.stepId === step.id,
  )?.count;
  const next = recordChoice(
    current,
    command.noteId,
    command.option,
    version,
    context.now,
    reason,
    pass,
  );
  const artifact: Artifact = {
    stepId: step.id,
    artifactId: declared.id,
    owner,
    scope: declared.scope,
    text: encodeChoiceValue(next.current, next.history),
    ...heldFlag(state, step.id, declared, owner),
    ...externalFlag(state, owner),
    updatedAt: context.now,
  };
  return { ok: true, events: [{ type: 'chose', artifact }] };
}

/**
 * Score one card on one criterion, or answer one survey question (ADR 0042). Each owner has
 * one record per artifact in the step: a re-score replaces the earlier value in place, and
 * the record keeps the held flag while the artifact is sealed.
 */
export function score(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'score' }>,
  context: CommandContext,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared || declared.kind !== 'score') {
    return reject('unknown-artifact', collectsNo(step, 'scores', 'score', command.artifactId));
  }
  // An anonymous survey stops taking answers once it is open (released), and a later step
  // that redeclares it unheld is read-only: a late answer would arrive already attributed.
  if (
    declared.anonymous === true &&
    (declared.held !== true || releasedAt(state, step.id, declared.id))
  ) {
    return reject('anonymous-closed', 'an anonymous survey stops taking answers once it is open');
  }
  const sender = memberOf(state, from) as SessionMember;
  // Safety boundary (ADR 0073 §2): agents-excluded stays keyed on the agent flag.
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const refused = writerRefusal(state, step, declared, sender, from);
  if (refused) return refused;
  const scale = declared.scale;
  if (scale === undefined) return reject('invalid', `${declared.id} declares no scale`);
  const survey = declared.questions !== undefined;
  let text: string;
  if (survey) {
    if (
      typeof command.question !== 'string' ||
      command.noteId !== undefined ||
      command.criterion !== undefined
    ) {
      return reject(
        'invalid',
        'a survey answer names its question in `question`, with no card or criterion',
      );
    }
    if (!(declared.questions ?? []).some((question) => question.id === command.question)) {
      return reject('invalid', `${command.question} is not a question of ${declared.id}`);
    }
    if (!isScoreValue(scale, command.value)) {
      return reject('invalid', `${String(command.value)} is not a value on ${declared.id}'s scale`);
    }
  } else {
    if (
      typeof command.noteId !== 'string' ||
      typeof command.criterion !== 'string' ||
      command.question !== undefined
    ) {
      return reject('invalid', 'a card score names one card and one criterion');
    }
    if (!liveCard(state, step.id, declared.of ?? '', command.noteId)) {
      return reject('unknown-note', noLiveCard(state, step.id, declared.of ?? '', command.noteId));
    }
    if (!(declared.criteria ?? []).some((criterion) => criterion.id === command.criterion)) {
      return reject('invalid', `${command.criterion} is not a criterion of ${declared.id}`);
    }
    if (!isScoreValue(scale, command.value)) {
      return reject('invalid', `${String(command.value)} is not a value on ${declared.id}'s scale`);
    }
  }
  const owner = ownerOf(state, from, declared.scope === 'group');
  if (owner === undefined) {
    return reject('no-core-group', `${from} is not in a group this step writes to`);
  }
  const current = state.artifacts.find(
    (artifact) =>
      artifact.stepId === step.id &&
      artifact.artifactId === declared.id &&
      artifact.owner === owner,
  );
  const parsed = current === undefined ? null : parseScoreText(current.text);
  if (survey) {
    const answers: Record<string, ScoreValue> = { ...(parsed?.answers ?? {}) };
    answers[command.question as string] = command.value;
    text = JSON.stringify({ answers });
  } else {
    const scores: Record<string, Record<string, ScoreValue>> = {};
    for (const [noteId, byCriterion] of Object.entries(parsed?.scores ?? {})) {
      scores[noteId] = { ...byCriterion };
    }
    const noteId = command.noteId as string;
    scores[noteId] = { ...(scores[noteId] ?? {}), [command.criterion as string]: command.value };
    text = JSON.stringify({ scores });
  }
  const artifact: Artifact = {
    stepId: step.id,
    artifactId: declared.id,
    owner,
    scope: declared.scope,
    text,
    ...heldFlag(state, step.id, declared, owner),
    ...externalFlag(state, owner),
    updatedAt: context.now,
  };
  return { ok: true, events: [{ type: 'scored', artifact }] };
}

/**
 * Place one card of a `placement` artifact on its axes (ADR 0035 §2). The given axes merge
 * with the card's other axes at three decimals; `null` takes the card off the sender's map.
 * A group-scoped placement writes the group's value, so any member may move any card.
 */
export function placeCard(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'placeCard' }>,
  context: CommandContext,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared || declared.kind !== 'placement') {
    return reject(
      'unknown-artifact',
      collectsNo(step, 'placement', 'placement', command.artifactId),
    );
  }
  const sender = memberOf(state, from) as SessionMember;
  // Safety boundary (ADR 0073 §2): agents-excluded stays keyed on the agent flag.
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const refused = writerRefusal(state, step, declared, sender, from);
  if (refused) return refused;
  const of = declared.of ?? '';
  if (!liveCard(state, step.id, of, command.noteId)) {
    return reject('unknown-note', noLiveCard(state, step.id, of, command.noteId));
  }
  const axes = declared.axes ?? [];
  let rounded: Record<string, number> | null = null;
  if (command.values !== null) {
    const entries = Object.entries(command.values);
    if (entries.length === 0) {
      return reject('invalid', 'a placement needs at least one axis value');
    }
    rounded = {};
    for (const [axis, value] of entries) {
      if (!axes.includes(axis)) {
        return reject('invalid', `${axis} is not an axis of ${declared.id}`);
      }
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
        return reject('invalid', 'a placement is a fraction of the axis, 0 to 1');
      }
      rounded[axis] = Math.round(value * 1000) / 1000;
    }
  }
  const owner = ownerOf(state, from, declared.scope === 'group');
  if (owner === undefined) {
    return reject('no-core-group', `${from} is not in a group this step writes to`);
  }
  const current = state.artifacts.find(
    (artifact) =>
      artifact.stepId === step.id &&
      artifact.artifactId === declared.id &&
      artifact.owner === owner,
  );
  const placements: Record<string, Record<string, number>> = {};
  if (current) {
    for (const [noteId, values] of Object.entries(placementsOf(current))) {
      placements[noteId] = { ...values };
    }
  }
  if (rounded === null) delete placements[command.noteId];
  else placements[command.noteId] = { ...(placements[command.noteId] ?? {}), ...rounded };
  const artifact: Artifact = {
    stepId: step.id,
    artifactId: declared.id,
    owner,
    scope: declared.scope,
    text: JSON.stringify(placements),
    ...heldFlag(state, step.id, declared, owner),
    updatedAt: context.now,
  };
  return { ok: true, events: [{ type: 'placed', artifact }] };
}

/** The longest text a grid cell holds, in characters (ADR 0043). */
const GRID_TEXT_LIMIT = 140;

/**
 * Set or clear one cell of a `grid` artifact (ADR 0043). Each author's cells live in one value
 * they own (`{ [row]: { [column]: value } }`), so several people may write in one cell and a
 * clear removes only the sender's entry. The row must resolve for the grid's row source and
 * the write rule; the value must match the column's cell type.
 */
export function setCell(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'setCell' }>,
  context: CommandContext,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared || declared.kind !== 'grid' || declared.grid === undefined) {
    return reject('unknown-artifact', collectsNo(step, 'grid', 'grid', command.artifactId));
  }
  const sender = memberOf(state, from) as SessionMember;
  // Safety boundary (ADR 0073 §2): agents-excluded stays keyed on the agent flag.
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const refused = writerRefusal(state, step, declared, sender, from);
  if (refused) return refused;
  const grid = declared.grid;
  const column = grid.columns.find((candidate) => candidate.id === command.column);
  if (!column) {
    return reject('invalid', `${command.column} is not a column of ${declared.id}`);
  }
  const rows = grid.rows;
  if (rows.kind === 'people') {
    if (!memberOf(state, command.row)) {
      return reject('unknown-peer', `${command.row} is not in the room`);
    }
    if (grid.write === 'own-row' && command.row !== from) {
      return reject('invalid', 'you may write only your own row');
    }
    if (grid.write === 'others-rows' && command.row === from) {
      return reject('invalid', 'write in everyone’s row except your own');
    }
  } else if (rows.kind === 'labels') {
    if (!rows.labels.some((label) => label.id === command.row)) {
      return reject('invalid', `${command.row} is not a row of ${declared.id}`);
    }
  } else if (!liveCard(state, step.id, rows.of, command.row)) {
    return reject('unknown-note', `no live card ${command.row} on ${rows.of}`);
  }
  let value: GridCellValue | null;
  if (command.value === null) {
    value = null;
  } else if (column.cell === 'tick') {
    if (typeof command.value !== 'boolean') {
      return reject('invalid', `${column.id} holds a tick, true or false`);
    }
    value = command.value ? true : null;
  } else if (column.cell === 'text') {
    if (typeof command.value !== 'string') {
      return reject('invalid', `${column.id} holds a short text`);
    }
    const text = command.value.trim();
    if (text === '') return reject('empty-note', 'a cell text needs some text');
    if (text.length > GRID_TEXT_LIMIT) {
      return reject('invalid', `a cell text is at most ${GRID_TEXT_LIMIT} characters`);
    }
    value = text;
  } else if (column.cell === 'person') {
    // Participation (ADR 0073 §2): person cells follow the predicate (agents in an assembly,
    // people otherwise); the cell picks one of the room's deciding members.
    if (!isAssemblyMember(state, sender)) {
      return reject('agents-excluded', 'only a deciding member nominates a member');
    }
    if (typeof command.value !== 'string') {
      return reject('invalid', `${column.id} holds a person from the roster`);
    }
    const picked = memberOf(state, command.value);
    if (!picked) return reject('unknown-peer', `${command.value} is not in the room`);
    if (!isAssemblyMember(state, picked)) {
      return reject('invalid', 'a person cell picks a deciding member, not a watcher');
    }
    if (isGuestMember(picked))
      return reject('invalid', 'a person cell picks a member, not a guest');
    value = command.value;
  } else {
    if (typeof command.value !== 'number' || !Number.isInteger(command.value)) {
      return reject('invalid', `${column.id} holds a whole-number score`);
    }
    const scale = grid.scale ?? { min: 1, max: 5 };
    if (command.value < scale.min || command.value > scale.max) {
      return reject('invalid', `a score on ${declared.id} runs from ${scale.min} to ${scale.max}`);
    }
    value = command.value;
  }
  const owner = ownerOf(state, from, declared.scope === 'group');
  if (owner === undefined) {
    return reject('no-core-group', `${from} is not in a group this step writes to`);
  }
  const current = state.artifacts.find(
    (artifact) =>
      artifact.stepId === step.id &&
      artifact.artifactId === declared.id &&
      artifact.owner === owner,
  );
  const cells: Record<string, Record<string, GridCellValue>> = {};
  for (const [row, columns] of Object.entries(cellsOf(current))) {
    cells[row] = { ...columns };
  }
  if (value === null) {
    const rowCells = cells[command.row];
    if (rowCells !== undefined) {
      delete rowCells[command.column];
      if (Object.keys(rowCells).length === 0) delete cells[command.row];
    }
  } else {
    cells[command.row] = { ...(cells[command.row] ?? {}), [command.column]: value };
  }
  const artifact: Artifact = {
    stepId: step.id,
    artifactId: declared.id,
    owner,
    scope: declared.scope,
    text: JSON.stringify(cells),
    ...heldFlag(state, step.id, declared, owner),
    updatedAt: context.now,
  };
  return { ok: true, events: [{ type: 'cellSet', artifact }] };
}

/** The command that writes each kind another command is likely to be tried on. */
const WRITTEN_WITH: Partial<Record<ArtifactPlan['kind'], string>> = {
  notes: 'postNote',
  list: 'postNote',
  commitment: 'postNote',
  votes: 'vote',
  choice: 'choose',
  placement: 'placeCard',
  score: 'score',
  grid: 'setCell',
};

/**
 * Why an artifact id does not take what was sent, naming the artifact of this step that does: a
 * map's cards and the placements made on them are two artifacts, and the cards' id is the one a
 * member has just read.
 */
function collectsNo(
  step: StepPlan,
  noun: string,
  kind: ArtifactPlan['kind'],
  artifactId: string,
): string {
  const takers = step.artifacts.filter((artifact) => artifact.kind === kind);
  const named = step.artifacts.find((artifact) => artifact.id === artifactId);
  const how = named === undefined ? undefined : WRITTEN_WITH[named.kind];
  const where =
    takers.length === 0
      ? how === undefined
        ? ''
        : `: ${artifactId} is written with ${how}`
      : `; give ${takers.map((artifact) => artifact.id).join(' or ')} as the artifact id`;
  return `this step collects no ${noun} under ${artifactId}${where}`;
}

/**
 * Why a vote's target was not found, naming the field that does not match when the card itself
 * is on the step (another artifact or another owner), so the caller can correct the one field.
 */
function voteTargetMiss(
  state: SessionState,
  stepId: string,
  command: Extract<Command, { type: 'vote' }>,
): string {
  if (command.noteFor === undefined) return `${command.forId} is not written yet`;
  const card = state.artifacts.find(
    (artifact) =>
      artifact.stepId === stepId &&
      artifact.noteId === command.noteFor &&
      artifact.deleted !== true,
  );
  if (card === undefined) {
    return foldedInto(state, stepId, command.forId, command.noteFor) === undefined
      ? `no card ${command.noteFor} on ${command.forId} in this step`
      : noLiveCard(state, stepId, command.forId, command.noteFor);
  }
  if (card.artifactId !== command.forId) {
    return `${command.noteFor} is a card of ${card.artifactId}, not ${command.forId}`;
  }
  return `${command.noteFor} belongs to ${card.owner}, not ${command.forOwner}`;
}

/**
 * Dot voting. A voter's dots live in one `votes` artifact they own (step-scoped, so it is
 * never carried): the artifact's text is a JSON array with one entry per dot.
 *
 * - A dot on an entry the voter already voted for, on the same side, takes the dot back — the
 *   same command, so a click and its undo are one rule.
 * - The step's `allocation` is an amount of points; each dot is worth the declaration's
 *   `step`, so the dots a voter may have out at once are `allocation / step` (ADR 0035 §12).
 * - `maxPerEntry` caps the points on one target in the same units. When the artifact declares
 *   `perSlot`, the allocation applies to each slot of a slotted notes target separately.
 * - The command's own `allocation` is the points this one call spends on the card (a multiple
 *   of `step`; default one dot). It never changes the budget: every dot it places meets the
 *   same caps, and the call places all of them or none. Without chips (`step` 1 and no
 *   `maxPerEntry`), a card takes one dot from a voter.
 * - When the artifact declares `othersOnly`, a dot may not go to a card the voter owns: their own
 *   card, or a group card whose group includes them (`own-card`).
 * - A dot goes on a card, never on a link record. With `of`, only cards of that notes artifact
 *   take dots; with `ofZone`, only those of its cards sitting in that zone.
 * - A vote names what it is for by artifact id and owner, and the target must exist in the
 *   current step: nobody votes for a note that is not there.
 */
export function vote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'vote' }>,
  context: CommandContext,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const closed = gateClosedRefusal(state, step.id, from);
  if (closed) return closed;
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared || declared.kind !== 'votes') {
    return reject('unknown-artifact', collectsNo(step, 'votes', 'votes', command.artifactId));
  }
  const target = state.artifacts.find(
    (artifact) =>
      artifact.artifactId === command.forId &&
      artifact.owner === command.forOwner &&
      artifact.stepId === step.id &&
      (command.noteFor === undefined || artifact.noteId === command.noteFor),
  );
  if (!target) return reject('unknown-artifact', voteTargetMiss(state, step.id, command));
  if (command.forId === command.artifactId) {
    return reject('invalid', 'a vote cannot be cast for a vote');
  }
  const targetKind = step.artifacts.find((artifact) => artifact.id === command.forId)?.kind;
  if (targetKind === 'links') {
    return reject('invalid', 'a dot goes on a card, not on a link between cards');
  }
  if (declared.of !== undefined && command.forId !== declared.of) {
    return reject('invalid', `this vote is for cards of ${declared.of}`);
  }
  if (declared.ofZone !== undefined && target.zone !== declared.ofZone) {
    return reject('invalid', `this vote is for cards in the ${declared.ofZone} zone`);
  }
  if (command.side !== 'yes' && command.side !== 'no') return reject('invalid', 'unknown side');
  const voter = memberOf(state, from) as SessionMember;
  // Safety boundary (ADR 0073 §2): agents-excluded stays keyed on the agent flag.
  if (voter.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  if (
    declared.othersOnly === true &&
    (target.owner === voter.peer || target.owner === ownerOf(state, voter.peer, true))
  ) {
    return reject('own-card', 'this vote is for other people’s cards');
  }
  const owner = ownerOf(state, voter.peer, declared.scope === 'group') ?? voter.peer;
  const current = state.artifacts.find(
    (artifact) =>
      artifact.stepId === step.id &&
      artifact.artifactId === declared.id &&
      artifact.owner === owner,
  );
  const dots = current ? votesOf(current) : [];
  const existing = dots.findIndex(
    (dot) =>
      dot.for === command.forOwner &&
      dot.entry === command.forId &&
      dot.note === command.noteFor &&
      dot.side === command.side,
  );
  const pointsPerDot = declared.step ?? 1;
  const budget = pointsPerDot > 1;
  const maxDots = Math.floor((declared.jar ?? 3) / pointsPerDot);
  /** So many dots in the unit the voter spends: points on a budget, dots otherwise. */
  const amount = (count: number): string =>
    budget ? `${count * pointsPerDot} points` : `${count} ${count === 1 ? 'dot' : 'dots'}`;
  // The dots this call places: `allocation` points at `step` each (one dot by default).
  const spend = command.allocation ?? pointsPerDot;
  if (!Number.isInteger(spend / pointsPerDot) || spend < pointsPerDot) {
    const left = (maxDots - dots.length) * pointsPerDot;
    return reject(
      'invalid',
      `allocation is a whole number of ${pointsPerDot}-point chips (${pointsPerDot}, ${pointsPerDot * 2}, …); you have ${left} of ${maxDots * pointsPerDot} points left`,
    );
  }
  const placing = spend / pointsPerDot;
  if (placing > 1 && !budget && declared.maxPerEntry === undefined) {
    return reject(
      'invalid',
      'this vote takes at most one dot on a card: leave allocation out, and place your other dots on other cards, one call each',
    );
  }
  let next: VoteDot[];
  if (budget && command.remove === true) {
    const index = dots.findLastIndex(
      (dot) =>
        dot.for === command.forOwner &&
        dot.entry === command.forId &&
        dot.note === command.noteFor &&
        dot.side === 'yes',
    );
    if (index < 0) return reject('invalid', 'no chip is placed on that card to take back');
    next = dots.filter((_, at) => at !== index);
  } else if (!budget && existing >= 0 && placing === 1) {
    next = dots.filter((_, index) => index !== existing);
  } else {
    next = [...dots];
    for (let placed = 0; placed < placing; placed += 1) {
      if (declared.perSlot !== true && next.length >= maxDots) {
        return reject(
          'invalid',
          budget
            ? `you have ${(maxDots - dots.length) * pointsPerDot} of ${maxDots * pointsPerDot} points left`
            : `all ${maxDots} dots are already placed`,
        );
      }
      if (declared.maxPerEntry !== undefined) {
        const maxOnEntry = Math.floor(declared.maxPerEntry / pointsPerDot);
        const onEntry = next.filter(
          (dot) =>
            dot.for === command.forOwner &&
            dot.entry === command.forId &&
            dot.note === command.noteFor,
        ).length;
        if (onEntry >= maxOnEntry) {
          return reject('invalid', `at most ${amount(maxOnEntry)} on one entry`);
        }
      }
      if (declared.perSlot === true) {
        if (command.noteFor === undefined || target.slot === undefined) {
          return reject('invalid', `a vote on ${declared.id} must target a card in a slot`);
        }
        const slot = target.slot;
        const used = next.filter((dot) => {
          if (dot.note === undefined) return false;
          const card = state.artifacts.find(
            (value) =>
              value.stepId === step.id &&
              value.artifactId === dot.entry &&
              value.owner === dot.for &&
              value.noteId === dot.note &&
              value.deleted !== true,
          );
          return card?.slot === slot;
        }).length;
        if (used >= maxDots) {
          return reject('invalid', `all ${amount(maxDots)} for slot ${slot} are already placed`);
        }
      }
      next.push({
        for: command.forOwner,
        entry: command.forId,
        ...(command.noteFor !== undefined ? { note: command.noteFor } : {}),
        side: command.side,
      });
    }
  }
  const artifact: Artifact = {
    stepId: step.id,
    artifactId: declared.id,
    owner,
    scope: declared.scope,
    text: JSON.stringify(next),
    ...heldFlag(state, step.id, declared, owner),
    updatedAt: context.now,
  };
  // Taking the last dot back leaves an empty jar: that is a posted artifact, not a vote.
  if (next.length === 0) {
    return { ok: true, events: [{ type: 'artifactPosted', artifact }] };
  }
  return {
    ok: true,
    events: [
      {
        type: 'voted',
        artifact,
        voter: owner,
        forId: command.forId,
        forOwner: command.forOwner,
        side: command.side,
      },
    ],
  };
}

/**
 * A card-mill score. The rater may score only the card the step's routing hands them this
 * round: never their own (unless they are the only author), and a repeat only once every other
 * card has been seen. The score is from 1 to 5. The rating is one value they own in this step,
 * so a second `rate` replaces the first.
 */
export function rate(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'rate' }>,
  context: CommandContext,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const closed = gateClosedRefusal(state, step.id, from);
  if (closed) return closed;
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  const routing = step.routing;
  if (!declared || declared.kind !== 'rating' || routing === undefined) {
    return reject('unknown-artifact', collectsNo(step, 'ratings', 'rating', command.artifactId));
  }
  if (routing.action === 'build') {
    return reject('invalid', 'this step routes cards to build, not to rate');
  }
  if (!Number.isInteger(command.score) || command.score < 1 || command.score > 5) {
    return reject('invalid', 'a rating is a whole number from 1 to 5');
  }
  const rater = memberOf(state, from) as SessionMember;
  // Safety boundary (ADR 0073 §2): agents-excluded stays keyed on the agent flag.
  if (rater.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const assigned = routedFor(state, step, rater.peer);
  if (assigned === null) return reject('invalid', 'no card is routed to you in this round');
  if (assigned.noteId !== command.noteId) {
    return reject(
      'invalid',
      `that card is not routed to you in this round (routed to you: ${assigned.noteId})`,
    );
  }
  const artifact: Artifact = {
    stepId: step.id,
    artifactId: declared.id,
    owner: rater.peer,
    scope: declared.scope,
    text: JSON.stringify({ noteId: command.noteId, score: command.score }),
    updatedAt: context.now,
    ...heldFlag(state, step.id, declared, rater.peer),
  };
  return { ok: true, events: [{ type: 'rated', artifact }] };
}
