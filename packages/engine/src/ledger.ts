/**
 * Room ledgers (ADR 0046): the kept entries on a string's ledger boards and the commitments
 * still open, carried as a plain JSON file into a later run.
 *
 * Everything here is pure: `ledgerOf` reads a session's record, `seedLedger` validates a
 * ledger and turns it into the plan and artifacts a `start` seeds with. The engine keeps no
 * server storage of its own; a ledger travels as an interchange file.
 */
import type {
  Artifact,
  ArtifactPlan,
  BoardPlan,
  Ledger,
  LedgerBoard,
  LedgerCommitment,
  LedgerEntry,
  LedgerPerson,
  LsStringPlan,
  RejectionReason,
  SessionState,
} from './model.js';
import { BOARD_STEP_ID } from './model.js';
import { isVisibleTo } from './privacy.js';

/** The pseudo-owner imported entries get when their original peer is not on this room's roster. */
export const LEDGER_IMPORTED_OWNER = 'earlier';

/** The prefix of the artifact ids carried commitments live under on the `@board` step. */
export const LEDGER_COMMITMENT_PREFIX = '@ledger-commitment-';

/** The side-board limit a ledger seed may not push a string past. */
export const LEDGER_MAX_BOARDS = 3;
/** Kept entries one ledger board may carry; the room refuses Keep past it. */
export const LEDGER_MAX_ENTRIES_PER_BOARD = 200;
/** Commitments a ledger may carry; a seed refuses to exceed it. */
export const LEDGER_MAX_COMMITMENTS = 200;
/** The longest board-note or commitment text a ledger may carry. */
export const LEDGER_TEXT_MAX = 2000;
/** The largest timestamp `Date` can format (and the ledger schema accepts) for `exportedAt`. */
export const LEDGER_MAX_TIME = 8_640_000_000_000_000;
export const LEDGER_MAX_SIDE_BOARDS = LEDGER_MAX_BOARDS;
const LEDGER_MAX_HELPERS = 20;
const LEDGER_MAX_NAME = 80;
const LEDGER_MAX_PEER = 120;
const LEDGER_MAX_TITLE = 80;
const LEDGER_MAX_PROMPT = 200;
const LEDGER_MAX_LABEL = 48;

/** Whether a value is a plain object (not an array). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= max;
}

function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function personIssue(value: unknown, where: string): string | undefined {
  if (!isRecord(value)) return `${where} needs a person object`;
  if (!isText(value['name'], LEDGER_MAX_NAME)) {
    return `${where}.name is 1 to ${LEDGER_MAX_NAME} characters`;
  }
  const peer = value['peer'];
  if (peer !== undefined && !isText(peer, LEDGER_MAX_PEER)) {
    return `${where}.peer is 1 to ${LEDGER_MAX_PEER} characters`;
  }
  return undefined;
}

/**
 * Validate an untrusted ledger value against the interchange contract (the same shape
 * `ledgerSchema` in `@libcon/structures` publishes). Returns the first problem, or undefined.
 */
export function ledgerSeedIssue(value: unknown): string | undefined {
  if (!isRecord(value)) return 'a ledger is a JSON object';
  if (value['format'] !== 'libcon.ledger') return 'format must be libcon.ledger';
  if (value['version'] !== '0.1') return 'version must be 0.1';
  if (!isText(value['roomId'], LEDGER_MAX_PEER)) return 'roomId is required';
  const title = value['title'];
  if (title !== undefined && !isText(title, LEDGER_MAX_TITLE)) {
    return `title is 1 to ${LEDGER_MAX_TITLE} characters`;
  }
  if (!isTime(value['exportedAt']) || value['exportedAt'] > LEDGER_MAX_TIME) {
    return `exportedAt must be a non-negative number no later than ${LEDGER_MAX_TIME}`;
  }
  const boards = value['boards'];
  if (!Array.isArray(boards)) return 'boards must be an array';
  if (boards.length > LEDGER_MAX_SIDE_BOARDS) {
    return `a ledger carries at most ${LEDGER_MAX_SIDE_BOARDS} boards`;
  }
  const boardIds = new Set<string>();
  for (const [index, board] of boards.entries()) {
    const where = `boards[${index}]`;
    if (!isRecord(board)) return `${where} is not an object`;
    const id = board['id'];
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(id)) {
      return `${where}.id is lower-case kebab-case`;
    }
    if (boardIds.has(id)) return `board id ${id} appears twice in the ledger`;
    boardIds.add(id);
    if (!isText(board['label'], LEDGER_MAX_LABEL)) {
      return `${where}.label is 1 to ${LEDGER_MAX_LABEL} characters`;
    }
    const prompt = board['prompt'];
    if (prompt !== undefined && !isText(prompt, LEDGER_MAX_PROMPT)) {
      return `${where}.prompt is 1 to ${LEDGER_MAX_PROMPT} characters`;
    }
    const entries = board['entries'];
    if (!Array.isArray(entries)) return `${where}.entries must be an array`;
    if (entries.length > LEDGER_MAX_ENTRIES_PER_BOARD) {
      return `${where} carries more than ${LEDGER_MAX_ENTRIES_PER_BOARD} entries`;
    }
    for (const [entryIndex, entry] of entries.entries()) {
      const entryWhere = `${where}.entries[${entryIndex}]`;
      if (!isRecord(entry)) return `${entryWhere} is not an object`;
      if (!isText(entry['text'], LEDGER_TEXT_MAX)) {
        return `${entryWhere}.text is 1 to ${LEDGER_TEXT_MAX} characters`;
      }
      const personIssue = personIssueOf(entry['by'], `${entryWhere}.by`);
      if (personIssue !== undefined) return personIssue;
      if (!isTime(entry['at'])) return `${entryWhere}.at must be a non-negative number`;
      const status = entry['status'];
      if (status !== undefined && status !== 'addressed') {
        return `${entryWhere}.status is addressed or absent`;
      }
    }
  }
  const commitments = value['commitments'];
  if (!Array.isArray(commitments)) return 'commitments must be an array';
  if (commitments.length > LEDGER_MAX_COMMITMENTS) {
    return `a ledger carries at most ${LEDGER_MAX_COMMITMENTS} commitments`;
  }
  for (const [index, commitment] of commitments.entries()) {
    const where = `commitments[${index}]`;
    if (!isRecord(commitment)) return `${where} is not an object`;
    if (!isText(commitment['text'], LEDGER_TEXT_MAX)) {
      return `${where}.text is 1 to ${LEDGER_TEXT_MAX} characters`;
    }
    const personIssue = personIssueOf(commitment['by'], `${where}.by`);
    if (personIssue !== undefined) return personIssue;
    const due = commitment['due'];
    if (due !== undefined && (typeof due !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(due))) {
      return `${where}.due is a date in YYYY-MM-DD`;
    }
    const helpers = commitment['helpers'];
    if (!Array.isArray(helpers)) return `${where}.helpers must be an array of names`;
    if (helpers.length > LEDGER_MAX_HELPERS) {
      return `${where} names more than ${LEDGER_MAX_HELPERS} helpers`;
    }
    for (const helper of helpers) {
      if (!isText(helper, LEDGER_MAX_NAME)) {
        return `${where}.helpers are names of 1 to ${LEDGER_MAX_NAME} characters`;
      }
    }
    if (!isTime(commitment['at'])) return `${where}.at must be a non-negative number`;
  }
  return undefined;
}

/** A local alias so validation does not collide with the exported `personIssue` helper below. */
function personIssueOf(value: unknown, where: string): string | undefined {
  return personIssue(value, where);
}

function clonePerson(by: LedgerPerson): LedgerPerson {
  return { name: by.name, ...(by.peer !== undefined ? { peer: by.peer } : {}) };
}

function rosterName(state: SessionState, peer: string): string | undefined {
  return state.roster.find((member) => member.peer === peer)?.name;
}

/** The person an entry written in this session is credited to. */
function personOf(state: SessionState, owner: string): LedgerPerson {
  const name = rosterName(state, owner);
  if (name !== undefined) return { name, peer: owner };
  return { name: 'Someone (removed)' };
}

/**
 * A carried entry's credit: a same-room owner still on the roster wins over a stale
 * provenance peer (e.g. the original peer before a rekey), so ownership survives later runs.
 */
function carriedBy(state: SessionState, card: Artifact, by: LedgerPerson): LedgerPerson {
  if (card.owner !== LEDGER_IMPORTED_OWNER && rosterName(state, card.owner) !== undefined) {
    return { name: by.name, peer: card.owner };
  }
  return clonePerson(by);
}

function byOf(state: SessionState, card: Artifact): LedgerPerson {
  if (card.ledger !== undefined) return carriedBy(state, card, card.ledger.by);
  return personOf(state, card.owner);
}

function atOf(card: Artifact): number {
  return card.ledger !== undefined ? card.ledger.at : card.updatedAt;
}

/** The declaration of an output's artifact, if its structure instance is in the string. */
function declaredOf(state: SessionState, artifact: Artifact): ArtifactPlan | undefined {
  let structure;
  if (artifact.entry !== undefined) {
    const entry = state.string.steps[artifact.entry];
    structure = state.string.structures.find((plan) => plan.id === entry?.structureId);
  } else {
    structure = state.string.structures.find((plan) =>
      plan.steps.some((step) => step.id === artifact.stepId),
    );
  }
  return structure?.steps
    .find((step) => step.id === artifact.stepId)
    ?.artifacts.find((declared) => declared.id === artifact.artifactId);
}

function helperNames(
  state: SessionState,
  stepId: string,
  artifactId: string,
  owner: string,
): string[] {
  const join = state.joins.find(
    (entry) => entry.stepId === stepId && entry.artifactId === artifactId && entry.owner === owner,
  );
  if (join === undefined) return [];
  return join.helpers.map((helper) => rosterName(state, helper) ?? 'Someone (removed)');
}

/** Whether a commitment carries a closed mark (done or dropped). */
export function commitmentIsOpen(card: Pick<Artifact, 'status'>): boolean {
  return card.status !== 'done' && card.status !== 'dropped';
}

/**
 * The room's ledger right now: every declared keep board with its live kept entries, and every
 * open commitment (the promises a group has already heard). Deterministic apart from the
 * caller-supplied `exportedAt`, which defaults to the state's own last update.
 */
export function ledgerOf(
  state: SessionState,
  options: { readonly exportedAt?: number; readonly title?: string } = {},
): Ledger {
  const boards: LedgerBoard[] = [];
  for (const board of (state.string.boards ?? []).slice(0, LEDGER_MAX_BOARDS)) {
    if (board.keep !== true) continue;
    const entries: LedgerEntry[] = [];
    const seen = new Set<string>();
    for (const card of state.outputs) {
      if (entries.length >= LEDGER_MAX_ENTRIES_PER_BOARD) break;
      if (card.stepId !== BOARD_STEP_ID || card.artifactId !== board.id) continue;
      if (card.ledger?.kind === 'commitment') continue;
      if (card.deleted === true || card.kept !== true) continue;
      // A ledger is shared material: a held or author-only value never enters it (ADR 0046).
      if (!isVisibleTo(state, card, null)) continue;
      const key = `${card.owner}\u0000${card.noteId ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({
        text: card.text,
        by: byOf(state, card),
        at: atOf(card),
        ...(card.status === 'addressed' ? { status: 'addressed' as const } : {}),
      });
    }
    boards.push({
      id: board.id,
      label: board.label,
      ...(board.prompt !== undefined ? { prompt: board.prompt } : {}),
      entries,
    });
  }

  const commitments: LedgerCommitment[] = [];
  const carriedSeen = new Set<string>();
  for (const card of state.outputs) {
    if (commitments.length >= LEDGER_MAX_COMMITMENTS) break;
    if (card.deleted === true) continue;
    if (!isVisibleTo(state, card, null)) continue;
    if (card.ledger?.kind === 'commitment') {
      if (!commitmentIsOpen(card)) continue;
      const key = `${card.artifactId}\u0000${card.owner}`;
      if (carriedSeen.has(key)) continue;
      carriedSeen.add(key);
      commitments.push({
        text: card.text,
        by: carriedBy(state, card, card.ledger.by),
        ...(card.due !== undefined ? { due: card.due } : {}),
        helpers: [...(card.ledger.helpers ?? [])],
        at: card.ledger.at,
      });
    }
  }

  // A promise carried into a later step of the same run is one promise: keep the newest live
  // copy per owner and born step, then the still-open ones (ADR 0046).
  const live = new Map<string, Artifact>();
  const order: string[] = [];
  for (const card of state.outputs) {
    if (card.deleted === true || card.ledger !== undefined) continue;
    if (!isVisibleTo(state, card, null)) continue;
    if (declaredOf(state, card)?.kind !== 'commitment') continue;
    const key = `${card.owner}\u0000${card.bornStepId ?? card.stepId}`;
    const previous = live.get(key);
    if (previous === undefined) order.push(key);
    if (previous === undefined || card.updatedAt >= previous.updatedAt) live.set(key, card);
  }
  for (const key of order) {
    if (commitments.length >= LEDGER_MAX_COMMITMENTS) break;
    const card = live.get(key);
    if (card === undefined || !commitmentIsOpen(card)) continue;
    commitments.push({
      text: card.text,
      by: personOf(state, card.owner),
      ...(card.due !== undefined ? { due: card.due } : {}),
      helpers: helperNames(state, card.stepId, card.artifactId, card.owner),
      at: atOf(card),
    });
  }

  const title = (options.title ?? state.string.title).slice(0, LEDGER_MAX_TITLE);
  const exportedAt = Math.max(0, Math.min(options.exportedAt ?? state.updatedAt, LEDGER_MAX_TIME));
  return {
    format: 'libcon.ledger',
    version: '0.1',
    roomId: state.sessionId,
    ...(title !== '' ? { title } : {}),
    exportedAt,
    boards,
    commitments,
  };
}

/** The outcome of seeding a ledger into a string plan. */
export type LedgerSeedOutcome =
  | {
      readonly ok: true;
      /** The plan, with any ledger boards absent from the string added (and marked keep). */
      readonly plan: LsStringPlan;
      /** The board notes and carried commitments, owned as the ledger allows. */
      readonly artifacts: readonly Artifact[];
    }
  | { readonly ok: false; readonly reason: RejectionReason; readonly detail: string };

/** How many live kept board entries one board currently holds for the ledger. */
export function keptEntryCount(state: SessionState, boardId: string): number {
  return state.outputs.filter(
    (card) =>
      card.stepId === BOARD_STEP_ID &&
      card.artifactId === boardId &&
      card.ledger?.kind !== 'commitment' &&
      card.deleted !== true &&
      card.kept === true,
  ).length;
}

/**
 * Turn a ledger into the boards, board notes and carried commitments a session starts with
 * (ADR 0046). Same-room entries whose peer is still on the roster keep their owner; every
 * other entry gets the `earlier` pseudo-owner and carries the original `by` name. A ledger
 * board absent from the string is added while the three-board limit holds.
 */
export function seedLedger(
  state: SessionState,
  plan: LsStringPlan,
  ledger: Ledger,
  now: number,
): LedgerSeedOutcome {
  const issue = ledgerSeedIssue(ledger);
  if (issue !== undefined) return { ok: false, reason: 'invalid', detail: issue };
  // A finished run's startNextRun resets outputs and carries the ledger alone; a fresh start
  // keeps any pre-start board notes, so only those count toward the ceiling.
  const resets = state.stopped === true;
  const existingOpen = resets ? 0 : ledgerOf(state).commitments.length;
  if (existingOpen + ledger.commitments.length > LEDGER_MAX_COMMITMENTS) {
    return {
      ok: false,
      reason: 'ledger-full',
      detail: `the ledger adds ${ledger.commitments.length} commitment(s), past the ${LEDGER_MAX_COMMITMENTS}-commitment limit`,
    };
  }
  for (const board of ledger.boards) {
    const existingEntries = resets ? 0 : keptEntryCount(state, board.id);
    if (existingEntries + board.entries.length > LEDGER_MAX_ENTRIES_PER_BOARD) {
      return {
        ok: false,
        reason: 'ledger-full',
        detail: `board ${board.id} would hold more than ${LEDGER_MAX_ENTRIES_PER_BOARD} kept entries`,
      };
    }
  }
  const existing = plan.boards ?? [];
  const ledgerBoards = ledger.boards;
  const present = new Set(existing.map((board) => board.id));
  const added: BoardPlan[] = [];
  for (const board of ledgerBoards) {
    if (present.has(board.id)) continue;
    present.add(board.id);
    added.push({
      id: board.id,
      label: board.label,
      ...(board.prompt !== undefined ? { prompt: board.prompt } : {}),
      keep: true,
    });
  }
  if (existing.length + added.length > LEDGER_MAX_SIDE_BOARDS) {
    return {
      ok: false,
      reason: 'ledger-full',
      detail: `the ledger adds ${added.length} board(s), past the ${LEDGER_MAX_SIDE_BOARDS}-board limit`,
    };
  }
  const ledgerIds = new Set(ledgerBoards.map((board) => board.id));
  const boards: BoardPlan[] = [
    ...existing.map((board) => {
      if (!ledgerIds.has(board.id) || board.keep === true) return { ...board };
      return { ...board, keep: true };
    }),
    ...added,
  ];
  const seededPlan: LsStringPlan = boards.length > 0 ? { ...plan, boards } : plan;

  const ownerFor = (by: LedgerPerson): string => {
    if (ledger.roomId !== state.sessionId) return LEDGER_IMPORTED_OWNER;
    if (by.peer === undefined) return LEDGER_IMPORTED_OWNER;
    return state.roster.some((member) => member.peer === by.peer) ? by.peer : LEDGER_IMPORTED_OWNER;
  };

  const artifacts: Artifact[] = [];
  let note = 0;
  for (const board of ledgerBoards) {
    for (const entry of board.entries) {
      artifacts.push({
        stepId: BOARD_STEP_ID,
        artifactId: board.id,
        owner: ownerFor(entry.by),
        scope: 'participant',
        text: entry.text,
        noteId: `ledger-${note}`,
        kept: true,
        ...(entry.status === 'addressed' ? { status: 'addressed' as const } : {}),
        ledger: { kind: 'board', by: clonePerson(entry.by), at: entry.at },
        updatedAt: now,
      });
      note += 1;
    }
  }
  for (const [index, commitment] of ledger.commitments.entries()) {
    artifacts.push({
      stepId: BOARD_STEP_ID,
      artifactId: `${LEDGER_COMMITMENT_PREFIX}${index + 1}`,
      owner: ownerFor(commitment.by),
      scope: 'participant',
      text: commitment.text,
      ...(commitment.due !== undefined ? { due: commitment.due } : {}),
      ledger: {
        kind: 'commitment',
        by: clonePerson(commitment.by),
        at: commitment.at,
        helpers: [...commitment.helpers],
      },
      updatedAt: now,
    });
  }
  return { ok: true, plan: seededPlan, artifacts };
}
