/**
 * Room ledgers (ADR 0046): the kept entries on a string's ledger boards and the commitments
 * still open, carried as a plain JSON file into a later run.
 *
 * Everything here is pure: `ledgerOf` reads a session's record, `seedLedger` validates a
 * ledger and turns it into the plan and artifacts a `start` seeds with. The engine keeps no
 * server storage of its own; a ledger travels as an interchange file.
 */
import { recordedHelpersOf } from './state/index.js';
import { charterSchema, roomRuleSchema } from '@libcon/protocol';

import {
  CARD_FIELDS,
  commitmentFieldsOf,
  decisionFieldsOf,
  type CommitmentField,
  type DecisionField,
  type LedgerField,
  type LedgerRule,
} from './card-fields.js';
import { charterCardActive } from './charter.js';
import { DRIVER_MAX, FOLLOW_UP_MAX, readFollowUp } from './follow-up.js';
import { isProtectedRecordCard } from './commands/flags.js';
import type { CatalogueKeypair } from '@libcon/protocol';
import type {
  Artifact,
  ArtifactPlan,
  BoardPlan,
  Charter,
  DecisionPresence,
  DecisionRaised,
  DueReview,
  Event,
  Ledger,
  LedgerBoard,
  LedgerCommitment,
  LedgerEntry,
  LedgerPerson,
  LsStringPlan,
  RejectionReason,
  RemovalRecord,
  SessionState,
  ZonePlan,
} from './model.js';
import { BOARD_STEP_ID } from './model.js';
import { isVisibleTo } from './privacy.js';
import { ledgerRemovalsAt, removalsDueForNoticeAt } from './removal.js';

/** The pseudo-owner imported entries get when their original peer is not on this room's roster. */
export const LEDGER_IMPORTED_OWNER = 'earlier';

/** The prefix of the artifact ids carried commitments live under on the `@board` step. */
export const LEDGER_COMMITMENT_PREFIX = '@ledger-commitment-';

/** The side board an agreed decision is recorded on when the string declares it (ADR 0051). */
export const DECISIONS_BOARD_ID = 'decisions';

/** True for a real calendar date written `YYYY-MM-DD` (ADR 0035 §11, ADR 0051). */
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (month < 1 || month > 12 || day < 1) return false;
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= days;
}

/**
 * The one calendar date `text` names, today or later, or undefined when it names none or
 * several: a writer who put the date in the words is offered it as the card's own date, and two
 * dates leave nothing to offer.
 */
export function dateNamedIn(text: string, now: number): string | undefined {
  const named = new Set(
    (text.match(/(?<![\d-])\d{4}-\d{2}-\d{2}(?![\d-])/g) ?? []).filter(isCalendarDate),
  );
  const [only] = named;
  return named.size === 1 && only !== undefined && only >= utcDateOf(now) ? only : undefined;
}

/**
 * Why a review date cannot be set at `now`, or undefined when it can: a review date is a real
 * calendar date, today or later (a date already past would be due the moment it is recorded).
 */
export function reviewDateIssue(review: string, now: number): string | undefined {
  if (!isCalendarDate(review)) return 'a review date is a calendar date in YYYY-MM-DD';
  const today = utcDateOf(now);
  if (review < today) return `the review date ${review} has passed; today is ${today}`;
  return undefined;
}

const ZONE_ID = /^[a-z][a-z0-9-]{0,31}$/;

/** The side-board limit a ledger seed may not push a string past. */
export const LEDGER_MAX_BOARDS = 3;
/** Kept entries one ledger board may carry; the room refuses Keep past it. */
export const LEDGER_MAX_ENTRIES_PER_BOARD = 200;
/** Commitments a ledger may carry; a seed refuses to exceed it. */
export const LEDGER_MAX_COMMITMENTS = 200;
/** Active removals a ledger may carry (ADR 0065). */
export const LEDGER_MAX_REMOVALS = 200;
/** The longest board-note or commitment text a ledger may carry. */
export const LEDGER_TEXT_MAX = 2000;
/** The largest timestamp `Date` can format (and the ledger schema accepts) for `exportedAt`. */
export const LEDGER_MAX_TIME = 8_640_000_000_000_000;
export const LEDGER_MAX_SIDE_BOARDS = LEDGER_MAX_BOARDS;
const LEDGER_MAX_HELPERS = 20;
/** Names one presence list may carry (ADR 0081). */
const LEDGER_MAX_PRESENCE = 200;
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
  if (value['assembly'] !== undefined && value['assembly'] !== 'agents') {
    return 'assembly is agents or absent';
  }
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
    const zones = board['zones'];
    const zoneIds = new Set<string>();
    if (zones !== undefined) {
      if (!Array.isArray(zones) || zones.length < 1 || zones.length > 12) {
        return `${where}.zones is 1 to 12 zones`;
      }
      for (const [zoneIndex, zone] of zones.entries()) {
        const zoneWhere = `${where}.zones[${zoneIndex}]`;
        if (!isRecord(zone)) return `${zoneWhere} is not an object`;
        const zoneId = zone['id'];
        if (typeof zoneId !== 'string' || !ZONE_ID.test(zoneId)) {
          return `${zoneWhere}.id is lower-case kebab-case`;
        }
        if (zoneIds.has(zoneId)) return `${where}.zones has duplicate id ${zoneId}`;
        zoneIds.add(zoneId);
        if (!isText(zone['label'], LEDGER_MAX_LABEL)) {
          return `${zoneWhere}.label is 1 to ${LEDGER_MAX_LABEL} characters`;
        }
        const zonePrompt = zone['prompt'];
        if (zonePrompt !== undefined && !isText(zonePrompt, 160)) {
          return `${zoneWhere}.prompt is 1 to 160 characters`;
        }
        const capacity = zone['capacity'];
        if (
          capacity !== undefined &&
          (typeof capacity !== 'number' ||
            !Number.isInteger(capacity) ||
            capacity < 1 ||
            capacity > 50)
        ) {
          return `${zoneWhere}.capacity is an integer from 1 to 50`;
        }
      }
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
      for (const [field, issueOf] of Object.entries(ENTRY_FIELD_ISSUES) as [
        LedgerField,
        EntryFieldIssue,
      ][]) {
        const fieldValue = entry[field];
        if (fieldValue === undefined) continue;
        const fieldIssue = issueOf(fieldValue, `${entryWhere}.${field}`, zoneIds, id);
        if (fieldIssue !== undefined) return fieldIssue;
      }
    }
  }
  const removals = value['removals'];
  if (removals !== undefined) {
    if (!Array.isArray(removals)) return 'removals must be an array';
    if (removals.length > LEDGER_MAX_REMOVALS) {
      return `a ledger carries at most ${LEDGER_MAX_REMOVALS} removals`;
    }
    for (const [index, removal] of removals.entries()) {
      const where = `removals[${index}]`;
      if (!isRecord(removal)) return `${where} is not an object`;
      if (!isText(removal['name'], LEDGER_MAX_NAME)) {
        return `${where}.name is 1 to ${LEDGER_MAX_NAME} characters`;
      }
      const seat = removal['seat'];
      if (seat !== undefined && (typeof seat !== 'string' || !/^[0-9a-f]{64}$/.test(seat))) {
        return `${where}.seat is 64 lowercase hex digits`;
      }
      const key = removal['key'];
      if (key !== undefined && !isText(key, 200)) return `${where}.key is 1 to 200 characters`;
      const review = removal['review'];
      if (typeof review !== 'string' || !isCalendarDate(review)) {
        return `${where}.review is a date in YYYY-MM-DD`;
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
    for (const [field, issueOf] of Object.entries(COMMITMENT_FIELD_ISSUES) as [
      CommitmentField,
      (value: unknown, where: string) => string | undefined,
    ][]) {
      const fieldValue = commitment[field];
      if (fieldValue === undefined) continue;
      const fieldIssue = issueOf(fieldValue, `${where}.${field}`);
      if (fieldIssue !== undefined) return fieldIssue;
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

/** Why one kept-entry field is malformed, or undefined; `zones` are its board's zone ids. */
type EntryFieldIssue = (
  value: unknown,
  where: string,
  zones: ReadonlySet<string>,
  boardId: string,
) => string | undefined;

const personFieldIssue: EntryFieldIssue = (value, where) => personIssueOf(value, where);

/**
 * How each kept-entry field is checked when a ledger is read, in the order the checks run: one
 * check for every field CARD_FIELDS gives a ledger rule (ADR 0085), so a new ledger field
 * can't be read unchecked.
 */
const ENTRY_FIELD_ISSUES = {
  status: (value, where) =>
    value === 'addressed' || value === 'retired'
      ? undefined
      : `${where} is addressed, retired or absent`,
  statusBy: personFieldIssue,
  review: (value, where) =>
    typeof value === 'string' && isCalendarDate(value)
      ? undefined
      : `${where} is a date in YYYY-MM-DD`,
  reviewBy: personFieldIssue,
  followUp: (value, where) =>
    typeof value === 'string' && readFollowUp(value).ok && value === value.trim()
      ? undefined
      : `${where} is one line of 1 to ${FOLLOW_UP_MAX} characters`,
  followUpBy: personFieldIssue,
  driver: (value, where) =>
    typeof value === 'string' && value.trim() !== '' && value.length <= DRIVER_MAX
      ? undefined
      : `${where} is 1 to ${DRIVER_MAX} characters`,
  presence: (value, where) => presenceIssueOf(value, where),
  zone: (value, where, zones, boardId) => {
    if (typeof value !== 'string' || !ZONE_ID.test(value))
      return `${where} is lower-case kebab-case`;
    return zones.has(value) ? undefined : `${where} is not a zone of board ${boardId}`;
  },
  rule: (value, where) =>
    value === 'lazy-consent' ? undefined : `${where} is lazy-consent or absent`,
  roomRule: (value, where) =>
    roomRuleSchema.safeParse(value).success ? undefined : `${where} is not a valid room rule`,
  charter: (value, where) =>
    charterSchema.safeParse(value).success ? undefined : `${where} is not a valid charter field`,
  provenance: (value, where) =>
    value === 'agreed by an agent assembly' || value === 'agreed by people'
      ? undefined
      : `${where} is an agent assembly or people`,
} satisfies { readonly [K in LedgerField]: EntryFieldIssue };

/** The ledger fields in the order entries are checked, written and read (files pin it). */
const LEDGER_FIELDS = Object.keys(ENTRY_FIELD_ISSUES) as readonly LedgerField[];

/**
 * How each open-commitment field is checked when a ledger is read, in the order the checks
 * run: one check for every field CARD_FIELDS marks `commitment: 'copy'` (ADR 0085).
 */
const COMMITMENT_FIELD_ISSUES = {
  provenance: (value: unknown, where: string) => ENTRY_FIELD_ISSUES.provenance(value, where),
  due: (value: unknown, where: string) => ENTRY_FIELD_ISSUES.review(value, where),
} satisfies {
  readonly [K in CommitmentField]: (value: unknown, where: string) => string | undefined;
};

type Assert<T extends true> = T;
type SameKeys<A, B> = [Exclude<keyof A, keyof B> | Exclude<keyof B, keyof A>] extends [never]
  ? true
  : false;

/**
 * A kept entry is its text, author and time plus exactly the fields CARD_FIELDS gives a ledger
 * rule (ADR 0085). The published schema's keys are checked against it in `ledger.test.ts`.
 */
export type LedgerEntryFieldsDeclared = Assert<
  SameKeys<LedgerEntry, Record<'text' | 'by' | 'at' | LedgerField, unknown>>
>;

/** An open commitment is its text, author, helpers and time plus its `commitment` fields. */
export type LedgerCommitmentFieldsDeclared = Assert<
  SameKeys<LedgerCommitment, Record<'text' | 'by' | 'helpers' | 'at' | CommitmentField, unknown>>
>;

/** A local alias so validation does not collide with the exported `personIssue` helper below. */
function personIssueOf(value: unknown, where: string): string | undefined {
  return personIssue(value, where);
}

function copyZones(zones: readonly ZonePlan[]): ZonePlan[] {
  return zones.map((zone) => ({
    id: zone.id,
    label: zone.label,
    ...(zone.prompt !== undefined ? { prompt: zone.prompt } : {}),
    ...(zone.capacity !== undefined ? { capacity: zone.capacity } : {}),
  }));
}

function cloneBoard(board: BoardPlan): BoardPlan {
  return {
    id: board.id,
    label: board.label,
    ...(board.prompt !== undefined ? { prompt: board.prompt } : {}),
    ...(board.keep !== undefined ? { keep: board.keep } : {}),
    ...(board.zones !== undefined ? { zones: copyZones(board.zones) } : {}),
  };
}

/** The UTC calendar date at `now`, written `YYYY-MM-DD`. */
function utcDateOf(now: number): string {
  return new Date(Math.max(0, now)).toISOString().slice(0, 10);
}

/**
 * Kept, visible, non-retired side-board notes whose review date is today or already past
 * (ADR 0051), in board declaration order then write order. Pure: the caller supplies the time.
 */
export function dueForReviewOf(state: SessionState, now: number): DueReview[] {
  const today = utcDateOf(now);
  const due: DueReview[] = [];
  for (const board of (state.string.boards ?? []).slice(0, LEDGER_MAX_BOARDS)) {
    if (board.keep !== true) continue;
    for (const card of state.artifacts) {
      if (card.stepId !== BOARD_STEP_ID || card.artifactId !== board.id) continue;
      if (card.deleted === true || card.kept !== true) continue;
      if (card.status === 'retired') continue;
      if (card.noteId === undefined || card.review === undefined) continue;
      if (card.review > today) continue;
      if (!isVisibleTo(state, card, null)) continue;
      due.push({ boardId: board.id, noteId: card.noteId, review: card.review });
    }
  }
  // Removals appear seven days before their review date so the group notices them in time
  // (ADR 0065 §4). Their board fields are empty and `removal` names the person.
  for (const removal of removalsDueForNoticeAt(state, now)) {
    due.push({
      boardId: '',
      noteId: '',
      review: removal.review,
      removal: { member: removal.member, name: removal.name },
    });
  }
  return due;
}

/** True when two due-review lists name the same entries and dates in the same order. */
function sameDueReviews(first: readonly DueReview[], second: readonly DueReview[]): boolean {
  return (
    first.length === second.length &&
    first.every(
      (entry, index) =>
        entry.boardId === second[index]?.boardId &&
        entry.noteId === second[index]?.noteId &&
        entry.review === second[index]?.review &&
        entry.removal?.member === second[index]?.removal?.member &&
        entry.removal?.name === second[index]?.removal?.name,
    )
  );
}

/**
 * The host tick's review half (ADR 0051): record which kept entries have come due, or clear
 * the record when none are. Nothing is numbered when the answer has not changed.
 */
export function tickDueReviews(
  state: SessionState,
  context: { readonly now: number },
): readonly Event[] {
  const due = dueForReviewOf(state, context.now);
  const current = state.dueReviews ?? [];
  if (sameDueReviews(current, due)) return [];
  return [{ type: 'reviewsDue', entries: due }];
}

/**
 * Input for recording an agreed decision on a side board (ADR 0051). Besides the fields below
 * it takes every field an agreed proposal hands
 * its decision (`decision: 'copy'` in CARD_FIELDS, ADR 0085): review date, follow-up, rule,
 * room rule and charter field.
 */
export interface AgreedDecisionInput extends Pick<Artifact, DecisionField> {
  /** The agreed words, as the group settled them. */
  readonly text: string;
  /** The admitted member the entry is credited to. */
  readonly by: string;
  /** Host-clock timestamp of the recording. */
  readonly at: number;
  /** The board to record on; the `decisions` board by default. */
  readonly boardId?: string;
  /** The card id; defaults to the room's next note id. */
  readonly noteId?: string;
  /** Who was there when the decision was recorded (ADR 0081). */
  readonly presence?: DecisionPresence;
  /** What was raised before it was agreed (ADR 0081 §4). */
  readonly raised?: DecisionRaised;
  /** The catalogue keypair a `visibility: 'listed'` decision carries (ADR 0072 §2). */
  readonly catalogueKey?: CatalogueKeypair;
  /** Earlier entries this agreed decision retires, kept in the ledger as record. */
  readonly retires?: readonly RetireTarget[];
  /** The deciding members whose agreement recorded this decision (ADR 0073 §6). */
  readonly agreedBy?: readonly string[];
}

/** One earlier entry a consent decision retires (ADR 0051). */
export type RetireTarget = { readonly boardId?: string; readonly noteId: string };

/**
 * The events that retire earlier active charter cards on the same field (ADR 0071 §1): a
 * charter decision on a field automatically retires the earlier active decision on it.
 */
export function charterRetirementEvents(
  state: SessionState,
  field: Charter['field'],
  by: string,
  at: number,
): Event[] {
  const seen = new Set<string>();
  const events: Event[] = [];
  for (const card of [...state.outputs, ...state.artifacts]) {
    if (!charterCardActive(card) || card.charter?.field !== field) continue;
    if (card.status === 'retired' || card.deleted === true) continue;
    const key = `${card.artifactId}\u0000${card.noteId ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (card.noteId === undefined) continue;
    const { reason: _reason, ...plain } = card;
    events.push({
      type: 'noteMarked',
      artifact: { ...plain, status: 'retired', statusBy: by, updatedAt: at },
    });
  }
  return events;
}

/** The events that retire earlier board entries for an agreed decision, or a refusal. */
export function retireBoardNoteEvents(
  state: SessionState,
  retires: readonly RetireTarget[] | undefined,
  defaultBoardId: string,
  by: string,
  at: number,
):
  | { readonly ok: true; readonly events: readonly Event[] }
  | { readonly ok: false; readonly reason: RejectionReason; readonly detail: string } {
  const events: Event[] = [];
  const seen = new Set<string>();
  for (const target of retires ?? []) {
    const targetBoard = target.boardId ?? defaultBoardId;
    const key = `${targetBoard}\u0000${target.noteId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const card = state.artifacts.find(
      (candidate) =>
        candidate.stepId === BOARD_STEP_ID &&
        candidate.artifactId === targetBoard &&
        candidate.noteId === target.noteId &&
        candidate.deleted !== true,
    );
    if (card === undefined) {
      return {
        ok: false,
        reason: 'unknown-note',
        detail: `${target.noteId} is not a live note on ${targetBoard}`,
      };
    }
    if (card.status === 'retired') continue;
    const { reason: _reason, ...plain } = card;
    events.push({
      type: 'noteMarked',
      artifact: { ...plain, status: 'retired', statusBy: by, updatedAt: at },
    });
  }
  return { ok: true, events };
}

/** The outcome of recording an agreed decision (ADR 0051). */
export type AgreedDecisionOutcome =
  | {
      readonly ok: true;
      readonly events: readonly Event[];
      readonly artifact: Artifact;
      readonly boardId: string;
      readonly noteId: string;
    }
  | { readonly ok: false; readonly reason: RejectionReason; readonly detail: string };

/**
 * Turn an agreed decision into board events (ADR 0051): a kept entry on the room's Decisions
 * (ledger) board carrying its review date, plus a `retired` mark on any earlier entries it
 * supersedes. Consent decision-making calls this when the group agrees, so the decision enters
 * the room ledger through the same path as any kept board entry. The caller emits the events
 * through its own command; the entry is credited to `input.by`.
 */
export function recordAgreedDecision(
  state: SessionState,
  input: AgreedDecisionInput,
): AgreedDecisionOutcome {
  const text = input.text.trim();
  if (text === '' || text.length > LEDGER_TEXT_MAX) {
    return {
      ok: false,
      reason: 'invalid',
      detail: `a decision is 1 to ${LEDGER_TEXT_MAX} characters`,
    };
  }
  const admitted = state.roster.some((member) => member.peer === input.by);
  const ownsCard = [...state.outputs, ...state.artifacts].some(
    (card) => card.owner === input.by && card.deleted !== true,
  );
  if (!admitted && !ownsCard) {
    return {
      ok: false,
      reason: 'not-member',
      detail: `${input.by} is not admitted to this session`,
    };
  }
  if (input.review !== undefined && !isCalendarDate(input.review)) {
    return {
      ok: false,
      reason: 'invalid',
      detail: 'a review date is a calendar date in YYYY-MM-DD',
    };
  }
  if (input.rule !== undefined && input.rule !== 'lazy-consent') {
    return { ok: false, reason: 'invalid', detail: 'a board note rule is lazy-consent or absent' };
  }
  if (input.roomRule !== undefined && !roomRuleSchema.safeParse(input.roomRule).success) {
    return { ok: false, reason: 'invalid', detail: 'a decision carries a valid room rule or none' };
  }
  if (input.charter !== undefined) {
    const parsed = charterSchema.safeParse(input.charter);
    if (!parsed.success) {
      return {
        ok: false,
        reason: 'invalid',
        detail: 'a decision carries a valid charter field or none',
      };
    }
    if (parsed.data.field === 'oneSeatPerModel' && state.assembly !== 'agents') {
      return {
        ok: false,
        reason: 'invalid',
        detail: 'oneSeatPerModel is a charter field only in an agent assembly',
      };
    }
  }
  const boardId = input.boardId ?? DECISIONS_BOARD_ID;
  const board = (state.string.boards ?? []).find((candidate) => candidate.id === boardId);
  if (board === undefined) {
    return {
      ok: false,
      reason: 'unknown-artifact',
      detail: `this string declares no ${boardId} board`,
    };
  }
  const noteId = input.noteId ?? `n${state.seq + 1}`;
  if (state.artifacts.some((card) => card.stepId === BOARD_STEP_ID && card.noteId === noteId)) {
    return { ok: false, reason: 'invalid', detail: `note id ${noteId} is already in use` };
  }
  if (board.keep === true && keptEntryCount(state, board.id) >= LEDGER_MAX_ENTRIES_PER_BOARD) {
    return {
      ok: false,
      reason: 'ledger-board-full',
      detail: `board ${board.id} already holds ${LEDGER_MAX_ENTRIES_PER_BOARD} kept entries for the ledger`,
    };
  }
  const retirement = retireBoardNoteEvents(state, input.retires, board.id, input.by, input.at);
  if (!retirement.ok) return retirement;
  const charterRetirements =
    input.charter === undefined
      ? []
      : charterRetirementEvents(state, input.charter.field, input.by, input.at);
  const events: Event[] = [...retirement.events, ...charterRetirements];
  const artifact: Artifact = {
    stepId: BOARD_STEP_ID,
    artifactId: board.id,
    owner: input.by,
    scope: 'participant',
    text,
    noteId,
    ...(board.keep === true ? { kept: true } : {}),
    ...decisionFieldsOf(input),
    ...(input.review !== undefined ? { reviewBy: input.by } : {}),
    ...(input.presence !== undefined ? { presence: clonePresence(input.presence) } : {}),
    ...(input.raised !== undefined ? { raised: input.raised } : {}),
    ...(input.agreedBy !== undefined ? { agreedBy: [...input.agreedBy] } : {}),
    updatedAt: input.at,
  };
  events.push({
    type: 'artifactPosted',
    artifact,
    ...(input.catalogueKey !== undefined ? { catalogueKey: input.catalogueKey } : {}),
  });
  return { ok: true, events, artifact, boardId: board.id, noteId };
}

function clonePresence(presence: DecisionPresence): DecisionPresence {
  return {
    agreed: [...presence.agreed],
    ...(presence.silent !== undefined ? { silent: [...presence.silent] } : {}),
    ...(presence.left !== undefined ? { left: [...presence.left] } : {}),
    ...(presence.notDeciding !== undefined ? { notDeciding: [...presence.notDeciding] } : {}),
  };
}

/** Why an untrusted presence snapshot is malformed (ADR 0081), or undefined. */
function presenceIssueOf(value: unknown, where: string): string | undefined {
  if (!isRecord(value)) return `${where} is an object`;
  for (const key of ['agreed', 'silent', 'left', 'notDeciding'] as const) {
    const list = value[key];
    if (list === undefined && key !== 'agreed') continue;
    if (
      !Array.isArray(list) ||
      list.length > LEDGER_MAX_PRESENCE ||
      !list.every((name) => isText(name, LEDGER_MAX_NAME))
    ) {
      return `${where}.${key} is a list of names`;
    }
  }
  return undefined;
}

function clonePerson(by: LedgerPerson): LedgerPerson {
  return {
    name: by.name,
    ...(by.peer !== undefined ? { peer: by.peer } : {}),
    ...(by.key !== undefined ? { key: by.key } : {}),
  };
}

function rosterName(state: SessionState, peer: string): string | undefined {
  return state.roster.find((member) => member.peer === peer)?.name;
}

/** The person an entry written in this session is credited to. */
function personOf(state: SessionState, owner: string): LedgerPerson {
  const member = state.roster.find((candidate) => candidate.peer === owner);
  if (member !== undefined) {
    return {
      name: member.name,
      peer: owner,
      ...(member.key !== undefined ? { key: member.key } : {}),
    };
  }
  return { name: 'Someone (removed)' };
}

/**
 * A carried entry's credit: a same-room owner still on the roster wins over a stale
 * provenance peer (e.g. the original peer before a rekey), so ownership survives later runs.
 */
function carriedBy(state: SessionState, card: Artifact, by: LedgerPerson): LedgerPerson {
  const member =
    card.owner !== LEDGER_IMPORTED_OWNER
      ? state.roster.find((candidate) => candidate.peer === card.owner)
      : undefined;
  if (member !== undefined) {
    return {
      name: by.name,
      peer: card.owner,
      ...(member.key !== undefined ? { key: member.key } : {}),
    };
  }
  return clonePerson(by);
}

function byOf(state: SessionState, card: Artifact): LedgerPerson {
  if (card.ledger !== undefined) return carriedBy(state, card, card.ledger.by);
  return personOf(state, card.owner);
}

/** Who set a board mark (`statusBy`/`reviewBy`): roster name and peer, else the stored name. */
function attributionOf(state: SessionState, value: string | undefined): LedgerPerson | undefined {
  if (value === undefined) return undefined;
  const member = state.roster.find((candidate) => candidate.peer === value);
  return member === undefined
    ? { name: value }
    : {
        name: member.name,
        peer: member.peer,
        ...(member.key !== undefined ? { key: member.key } : {}),
      };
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
  card: Pick<Artifact, 'stepId' | 'artifactId' | 'owner' | 'entry'>,
): string[] {
  return recordedHelpersOf(state, card).map(
    (helper) => rosterName(state, helper) ?? 'Someone (removed)',
  );
}

/** Whether a commitment carries a closed mark (done or dropped). */
export function commitmentIsOpen(card: Pick<Artifact, 'status'>): boolean {
  return card.status !== 'done' && card.status !== 'dropped';
}

/** A board mark a ledger keeps: other statuses stay in the run (ADR 0051). */
function isKeptMark(value: unknown): boolean {
  return value === 'addressed' || value === 'retired';
}

/**
 * A kept card as a ledger entry: its text, author and time, then every field by its `ledger`
 * rule in CARD_FIELDS (ADR 0085).
 */
function ledgerEntryOf(state: SessionState, card: Artifact): LedgerEntry {
  const entry: Record<string, unknown> = { text: card.text, by: byOf(state, card), at: atOf(card) };
  // A rule, room rule or charter field is exported only from a consent decision or a
  // ledger-carried record (ADR 0063 §2, ADR 0071 §1).
  const record = card.decision !== undefined || card.ledger?.kind === 'board';
  for (const field of LEDGER_FIELDS) {
    const value: unknown = card[field];
    if (value === undefined) continue;
    switch (CARD_FIELDS[field].ledger as LedgerRule) {
      case 'person':
        entry[field] = attributionOf(state, value as string);
        break;
      case 'record':
        if (record) entry[field] = value;
        break;
      case 'presence':
        entry[field] = clonePresence(value as DecisionPresence);
        break;
      case 'mark':
        if (isKeptMark(value)) entry[field] = value;
        break;
      default:
        entry[field] = value;
    }
  }
  return entry as unknown as LedgerEntry;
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
      // A recorded decision or carried rule/charter card survives even if an older state
      // withheld it: dropping it would retire the room's record without consent (ADR 0064 §2).
      if (
        !isVisibleTo(state, card, null) &&
        !(card.withheld !== undefined && card.held !== true && isProtectedRecordCard(card))
      ) {
        continue;
      }
      const key = `${card.owner}\u0000${card.noteId ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push(ledgerEntryOf(state, card));
    }
    boards.push({
      id: board.id,
      label: board.label,
      ...(board.prompt !== undefined ? { prompt: board.prompt } : {}),
      ...(board.zones !== undefined ? { zones: copyZones(board.zones) } : {}),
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
        ...commitmentFieldsOf(card),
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
      ...commitmentFieldsOf(card),
      helpers: helperNames(state, card),
      at: atOf(card),
    });
  }

  const title = (options.title ?? state.string.title).slice(0, LEDGER_MAX_TITLE);
  const exportedAt = Math.max(0, Math.min(options.exportedAt ?? state.updatedAt, LEDGER_MAX_TIME));
  const removals = ledgerRemovalsAt(state, exportedAt);
  return {
    format: 'libcon.ledger',
    version: '0.1',
    roomId: state.sessionId,
    ...(title !== '' ? { title } : {}),
    ...(state.assembly === 'agents' ? { assembly: 'agents' as const } : {}),
    exportedAt,
    boards,
    commitments,
    ...(removals.length > 0 ? { removals } : {}),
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
      /** Active removals carried into this room (same room id only; ADR 0065 §2). */
      readonly removals: readonly RemovalRecord[];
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
      ...(board.zones !== undefined ? { zones: copyZones(board.zones) } : {}),
    });
  }
  if (existing.length + added.length > LEDGER_MAX_SIDE_BOARDS) {
    return {
      ok: false,
      reason: 'ledger-full',
      detail: `the ledger adds ${added.length} board(s), past the ${LEDGER_MAX_SIDE_BOARDS}-board limit`,
    };
  }
  const ledgerIds = new Map(ledgerBoards.map((board) => [board.id, board]));
  const boards: BoardPlan[] = [
    ...existing.map((board) => {
      const incoming = ledgerIds.get(board.id);
      if (incoming === undefined && board.keep !== true) return cloneBoard(board);
      return {
        ...cloneBoard(board),
        ...(board.keep === true ? {} : { keep: true }),
        ...(board.zones === undefined && incoming?.zones !== undefined
          ? { zones: copyZones(incoming.zones) }
          : {}),
      };
    }),
    ...added,
  ];
  const seededPlan: LsStringPlan = boards.length > 0 ? { ...plan, boards } : plan;

  const ownerFor = (by: LedgerPerson): string => {
    if (ledger.roomId !== state.sessionId) return LEDGER_IMPORTED_OWNER;
    // Same group: ownership by the group key first (ADR 0069 §3), then the seat (peer id or
    // seat hash carried in `peer`), then the `earlier` pseudo-owner.
    if (by.key !== undefined) {
      const keyed = state.roster.find((member) => member.key === by.key);
      if (keyed !== undefined) return keyed.peer;
    }
    if (by.peer === undefined) return LEDGER_IMPORTED_OWNER;
    const seated = state.roster.find(
      (member) => member.peer === by.peer || member.seat === by.peer,
    );
    return seated !== undefined ? seated.peer : LEDGER_IMPORTED_OWNER;
  };
  const attributionFor = (person: LedgerPerson | undefined): string | undefined => {
    if (person === undefined) return undefined;
    if (ledger.roomId === state.sessionId) {
      if (person.key !== undefined) {
        const keyed = state.roster.find((member) => member.key === person.key);
        if (keyed !== undefined) return keyed.peer;
      }
      if (person.peer !== undefined) {
        const seated = state.roster.find(
          (member) => member.peer === person.peer || member.seat === person.peer,
        );
        if (seated !== undefined) return seated.peer;
      }
    }
    return person.name;
  };

  // ADR 0073 §6: an entry imported across room kinds carries its provenance and its rules
  // never become active; the room's frame offers them and its own consent may adopt them.
  const crossKind = (ledger.assembly === 'agents' ? 'agents' : undefined) !== state.assembly;
  const crossKindProvenance = crossKind
    ? ledger.assembly === 'agents'
      ? ('agreed by an agent assembly' as const)
      : ('agreed by people' as const)
    : undefined;
  const artifacts: Artifact[] = [];
  let note = 0;
  for (const board of ledgerBoards) {
    for (const entry of board.entries) {
      const card: Record<string, unknown> = {
        stepId: BOARD_STEP_ID,
        artifactId: board.id,
        owner: ownerFor(entry.by),
        scope: 'participant',
        text: entry.text,
        noteId: `ledger-${note}`,
        kept: true,
      };
      // Every entry field comes back by its `ledger` rule in CARD_FIELDS (ADR 0085).
      for (const field of LEDGER_FIELDS) {
        const value: unknown = entry[field];
        if (value === undefined) continue;
        switch (CARD_FIELDS[field].ledger as LedgerRule) {
          case 'person':
            card[field] = attributionFor(value as LedgerPerson);
            break;
          case 'presence':
            card[field] = clonePresence(value as DecisionPresence);
            break;
          case 'mark':
            if (isKeptMark(value)) card[field] = value;
            break;
          default:
            card[field] = value;
        }
      }
      if (crossKindProvenance !== undefined) card['provenance'] = crossKindProvenance;
      card['ledger'] = { kind: 'board', by: clonePerson(entry.by), at: entry.at };
      card['updatedAt'] = now;
      artifacts.push(card as unknown as Artifact);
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
      ...commitmentFieldsOf(commitment),
      // A cross-kind import says where it was agreed (ADR 0073 §6).
      ...(crossKindProvenance !== undefined ? { provenance: crossKindProvenance } : {}),
      ledger: {
        kind: 'commitment',
        by: clonePerson(commitment.by),
        at: commitment.at,
        helpers: [...commitment.helpers],
      },
      updatedAt: now,
    });
  }
  const removals: RemovalRecord[] =
    ledger.roomId === state.sessionId
      ? (ledger.removals ?? []).map((removal) => ({
          member: '',
          name: removal.name,
          ...(removal.seat !== undefined ? { seat: removal.seat } : {}),
          ...(removal.key !== undefined ? { key: removal.key } : {}),
          review: removal.review,
          at: now,
          agreedBy: [],
        }))
      : [];
  return { ok: true, plan: seededPlan, artifacts, removals };
}
