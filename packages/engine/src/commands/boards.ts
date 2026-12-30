/**
 * String-level side boards: writing, editing, deleting, marking, reviewing, moving and keeping board notes.
 */
import { type CommandContext, reject } from './shared.js';
import { watcherFlag } from './organize.js';
import { holds } from '../capabilities.js';
import { isAgentAssembly } from '../assembly.js';
import { readFollowUp } from '../follow-up.js';
import { contentRuleVerdict } from '../room-rules.js';
import {
  keptEntryCount,
  LEDGER_MAX_ENTRIES_PER_BOARD,
  LEDGER_TEXT_MAX,
  reviewDateIssue,
} from '../ledger.js';
import type {
  Artifact,
  BoardPlan,
  Command,
  CommandResult,
  Event,
  SessionMember,
  SessionState,
} from '../model.js';
import { BOARD_STEP_ID, memberOf } from '../state/index.js';

/** Look one declared string-level board up by id (ADR 0035 §5). */
function boardOf(state: SessionState, boardId: string): BoardPlan | undefined {
  return (state.string.boards ?? []).find((board) => board.id === boardId);
}

/** A live note card of one board, or undefined. */
function boardNoteOf(state: SessionState, boardId: string, noteId: string): Artifact | undefined {
  return state.artifacts.find(
    (value) =>
      value.stepId === BOARD_STEP_ID &&
      value.artifactId === boardId &&
      value.noteId === noteId &&
      value.deleted !== true,
  );
}

/** A carried rule or charter card is retired only by consent, not by its owner. */
function isCarriedConsentCard(card: Artifact): boolean {
  return (
    card.provenance === undefined &&
    (card.rule !== undefined || card.roomRule !== undefined || card.charter !== undefined)
  );
}

/** Write a note on a string-level side board (ADR 0035 §5), any time the room carries it. */
export function postBoardNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'postBoardNote' }>,
  context: CommandContext,
): CommandResult {
  const board = boardOf(state, command.boardId);
  if (!board) return reject('unknown-artifact', `this string declares no board ${command.boardId}`);
  const text = command.text.trim();
  if (text === '') return reject('empty-note', 'a note needs some text');
  if (text.length > LEDGER_TEXT_MAX) {
    return reject('invalid', `a note is at most ${LEDGER_TEXT_MAX} characters`);
  }
  if (command.review !== undefined) {
    const issue = reviewDateIssue(command.review, context.now);
    if (issue !== undefined) return reject('invalid', issue);
  }
  if (command.rule !== undefined) {
    return reject('invalid', 'a rule is recorded only by a consent decision');
  }
  if (command.roomRule !== undefined) {
    return reject('invalid', 'a room rule is recorded only by a consent decision');
  }
  if (command.charter !== undefined) {
    return reject('invalid', 'a charter field is recorded only by a consent decision');
  }
  const verdict = contentRuleVerdict(state, { text, author: from });
  if (verdict.verdict === 'refuse') return reject('room-rule', verdict.rule.text);
  const artifact: Artifact = {
    stepId: BOARD_STEP_ID,
    artifactId: board.id,
    owner: from,
    scope: 'participant',
    text,
    noteId: `n${state.seq + 1}`,
    ...(command.review !== undefined ? { review: command.review, reviewBy: from } : {}),
    ...watcherFlag(state, from),
    updatedAt: context.now,
  };
  return {
    ok: true,
    events: [
      { type: 'artifactPosted', artifact },
      ...(verdict.verdict === 'withhold' && artifact.noteId !== undefined
        ? [
            {
              type: 'noteWithheld' as const,
              artifactId: board.id,
              noteId: artifact.noteId,
              withheld: { rule: verdict.rule.id, at: context.now },
            },
          ]
        : []),
    ],
  };
}

/** Edit one of the sender's own board notes; another author's card is unknown to them. */
export function editBoardNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'editBoardNote' }>,
  context: CommandContext,
): CommandResult {
  const board = boardOf(state, command.boardId);
  if (!board) return reject('unknown-artifact', `this string declares no board ${command.boardId}`);
  const card = boardNoteOf(state, board.id, command.noteId);
  if (card?.decision !== undefined) {
    return reject('invalid', 'a recorded decision cannot be edited');
  }
  if (card?.ledger !== undefined) {
    return reject('invalid', 'an entry brought in from a ledger cannot be edited');
  }
  if (!card || card.owner !== from) {
    return reject('unknown-note', `${command.noteId} is not your note on ${board.id}`);
  }
  const text = command.text.trim();
  if (text === '') return reject('empty-note', 'a note needs some text');
  if (text.length > LEDGER_TEXT_MAX) {
    return reject('invalid', `a note is at most ${LEDGER_TEXT_MAX} characters`);
  }
  const verdict = contentRuleVerdict(state, {
    text,
    author: card.owner,
    exclude: {
      stepId: card.stepId,
      artifactId: card.artifactId,
      owner: card.owner,
      noteId: card.noteId,
    },
  });
  if (verdict.verdict === 'refuse') return reject('room-rule', verdict.rule.text);
  const events: Event[] = [
    { type: 'noteEdited', artifact: { ...card, text, updatedAt: context.now } },
  ];
  if (verdict.verdict === 'withhold') {
    if (
      card.withheld === undefined ||
      card.withheld.rule !== verdict.rule.id ||
      card.withheld.need !== undefined
    ) {
      events.push({
        type: 'noteWithheld',
        artifactId: board.id,
        noteId: command.noteId,
        withheld: { rule: verdict.rule.id, at: context.now },
      });
    }
  } else if (card.withheld !== undefined) {
    events.push({
      type: 'noteReturned',
      artifactId: board.id,
      noteId: command.noteId,
      by: from,
    });
  }
  return { ok: true, events };
}

/** Tear off one of the sender's own board notes. */
export function deleteBoardNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'deleteBoardNote' }>,
): CommandResult {
  const board = boardOf(state, command.boardId);
  if (!board) return reject('unknown-artifact', `this string declares no board ${command.boardId}`);
  const card = boardNoteOf(state, board.id, command.noteId);
  if (!card) return reject('unknown-note', `${command.noteId} is not a live note on ${board.id}`);
  if (isCarriedConsentCard(card)) {
    return reject('invalid', 'a consented rule is changed only by a consent decision');
  }
  if (card.decision !== undefined) {
    return reject('invalid', 'a recorded decision cannot be deleted');
  }
  if (card.ledger !== undefined) {
    const sender = memberOf(state, from) as SessionMember;
    if (card.owner !== from && !holds(sender, 'facilitate')) {
      return reject(
        'not-owner',
        'only its original author or a facilitator may delete a ledger entry',
      );
    }
  } else if (card.owner !== from) {
    return reject('unknown-note', `${command.noteId} is not your note on ${board.id}`);
  }
  return { ok: true, events: [{ type: 'noteDeleted', artifact: card }] };
}

/** Mark a board note `addressed`, or clear it: the group closes its own loops (ADR 0035 §5). */
export function markBoardNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'markBoardNote' }>,
  context: CommandContext,
): CommandResult {
  const board = boardOf(state, command.boardId);
  if (!board) return reject('unknown-artifact', `this string declares no board ${command.boardId}`);
  if (command.status !== null && command.status !== 'addressed' && command.status !== 'retired') {
    return reject('invalid', 'a board note is addressed, retired or open');
  }
  const card = boardNoteOf(state, board.id, command.noteId);
  if (!card) return reject('unknown-note', `${command.noteId} is not a live note on ${board.id}`);
  if (card.rule !== undefined || card.roomRule !== undefined || card.charter !== undefined) {
    return reject('invalid', 'a consented rule is changed only by a consent decision');
  }
  const sender = memberOf(state, from);
  // Safety boundary (ADR 0073 §2): an agent may retire/restore a board note only for a named
  // person, in any room kind (the record's accountability is keyed on the agent flag).
  if (sender?.agent === true && (command.status === 'retired' || card.status === 'retired')) {
    return reject(
      'not-owner',
      'an agent may retire or restore a board note only for a named person',
    );
  }
  if (card.status === 'retired' && command.status !== 'retired' && card.zone !== undefined) {
    const zone = board.zones?.find((candidate) => candidate.id === card.zone);
    if (zone?.capacity !== undefined) {
      const occupants = state.artifacts.filter(
        (value) =>
          value.stepId === BOARD_STEP_ID &&
          value.artifactId === board.id &&
          value.zone === zone.id &&
          value.deleted !== true &&
          value.status !== 'retired' &&
          value.noteId !== card.noteId,
      ).length;
      if (occupants >= zone.capacity) {
        return reject(
          'zone-full',
          `the ${zone.label} zone is full (${occupants} of ${zone.capacity} cards)`,
        );
      }
    }
  }
  const { status: _status, statusBy: _statusBy, reason: _reason, ...plain } = card;
  const artifact: Artifact =
    command.status === null
      ? { ...plain, updatedAt: context.now }
      : { ...plain, status: command.status, statusBy: from, updatedAt: context.now };
  return { ok: true, events: [{ type: 'noteMarked', artifact }] };
}

/** Set or clear a board note's review date (`YYYY-MM-DD`, ADR 0051). */
export function setBoardReview(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'setBoardReview' }>,
  context: CommandContext,
): CommandResult {
  const board = boardOf(state, command.boardId);
  if (!board) return reject('unknown-artifact', `this string declares no board ${command.boardId}`);
  if (command.review !== null) {
    const issue = reviewDateIssue(command.review, context.now);
    if (issue !== undefined) return reject('invalid', issue);
  }
  const card = boardNoteOf(state, board.id, command.noteId);
  if (!card) return reject('unknown-note', `${command.noteId} is not a live note on ${board.id}`);
  const sender = memberOf(state, from);
  // Safety boundary (ADR 0073 §2): in a people room an agent sets a board review date only for
  // a named person. In an agent assembly the agents are the members and relay is refused, so
  // an agent may correct the review date of an entry it owns (its own agreed decision).
  if (sender?.agent === true && !(isAgentAssembly(state) && card.owner === from)) {
    return reject(
      'not-owner',
      isAgentAssembly(state)
        ? `an agent may set the review date only on its own entry; ${card.noteId} is not yours`
        : 'an agent may set a board review date only for a named person',
    );
  }
  const { review: _review, reviewBy: _reviewBy, ...plain } = card;
  const artifact: Artifact =
    command.review === null
      ? { ...plain, updatedAt: context.now }
      : { ...plain, review: command.review, reviewBy: from, updatedAt: context.now };
  return { ok: true, events: [{ type: 'noteReviewed', artifact }] };
}

/**
 * Set or clear who follows a recorded decision or kept entry up (ADR 0079 §2): how someone takes on a
 * `none yet` decision. Any contributor may, like a review date; the record changes who carries
 * the decision, never what was decided. The same agent boundary as `setBoardReview`.
 */
export function setBoardFollowUp(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'setBoardFollowUp' }>,
  context: CommandContext,
): CommandResult {
  const board = boardOf(state, command.boardId);
  if (!board) return reject('unknown-artifact', `this string declares no board ${command.boardId}`);
  let followUp: string | undefined;
  if (command.followUp !== null) {
    const read = readFollowUp(command.followUp);
    if (!read.ok) return reject('invalid', read.detail);
    followUp = read.value;
  }
  const card = boardNoteOf(state, board.id, command.noteId);
  if (!card) return reject('unknown-note', `${command.noteId} is not a live note on ${board.id}`);
  if (card.decision === undefined && card.kept !== true) {
    return reject(
      'invalid',
      `${card.noteId} is neither a recorded decision nor a kept entry, so it has no follow-up`,
    );
  }
  const sender = memberOf(state, from);
  if (sender?.agent === true && !(isAgentAssembly(state) && card.owner === from)) {
    return reject(
      'not-owner',
      isAgentAssembly(state)
        ? `an agent may set the follow-up only on its own entry; ${card.noteId} is not yours`
        : 'an agent may set a board follow-up only for a named person',
    );
  }
  const { followUp: _followUp, followUpBy: _followUpBy, ...plain } = card;
  const artifact: Artifact =
    followUp === undefined
      ? { ...plain, updatedAt: context.now }
      : { ...plain, followUp, followUpBy: from, updatedAt: context.now };
  return { ok: true, events: [{ type: 'noteReviewed', artifact }] };
}

/**
 * Place a side-board note in one of the board's zones, or clear its zone (ADR 0051). Like
 * `markBoardNote`, any contributor may move a shared board entry along its pipeline; a full
 * zone refuses with `zone-full`. Retired notes do not occupy a zone's capacity.
 */
export function moveBoardNote(
  state: SessionState,
  command: Extract<Command, { type: 'moveBoardNote' }>,
  context: CommandContext,
): CommandResult {
  const board = boardOf(state, command.boardId);
  if (!board) return reject('unknown-artifact', `this string declares no board ${command.boardId}`);
  const card = boardNoteOf(state, board.id, command.noteId);
  if (!card) return reject('unknown-note', `${command.noteId} is not a live note on ${board.id}`);
  if (command.zone !== null) {
    const zone = board.zones?.find((candidate) => candidate.id === command.zone);
    if (zone === undefined) {
      return reject('invalid', `${command.zone} is not a zone of board ${board.id}`);
    }
    if (zone.capacity !== undefined && card.zone !== zone.id) {
      const occupants = state.artifacts.filter(
        (value) =>
          value.stepId === BOARD_STEP_ID &&
          value.artifactId === board.id &&
          value.zone === zone.id &&
          value.deleted !== true &&
          value.status !== 'retired' &&
          value.noteId !== card.noteId,
      ).length;
      if (occupants >= zone.capacity) {
        return reject(
          'zone-full',
          `the ${zone.label ?? zone.id} zone is full (${occupants} of ${zone.capacity} cards)`,
        );
      }
    }
  }
  const { zone: _zone, ...plain } = card;
  const artifact: Artifact =
    command.zone === null
      ? { ...plain, updatedAt: context.now }
      : { ...plain, zone: command.zone, updatedAt: context.now };
  return { ok: true, events: [{ type: 'noteMoved', artifact }] };
}

/**
 * Keep or unkeep one of the sender's own entries on a ledger board (ADR 0046). Only the
 * entry's author chooses whether their words outlive the run; a facilitator has no say.
 */
export function keepBoardNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'keepBoardNote' }>,
  context: CommandContext,
): CommandResult {
  const board = boardOf(state, command.boardId);
  if (!board) return reject('unknown-artifact', `this string declares no board ${command.boardId}`);
  if (board.keep !== true) {
    return reject('invalid', `board ${board.id} is not a ledger board`);
  }
  if (typeof command.keep !== 'boolean') return reject('invalid', 'keep is true or false');
  const card = boardNoteOf(state, board.id, command.noteId);
  if (!card) return reject('unknown-note', `${command.noteId} is not a live note on ${board.id}`);
  if (isCarriedConsentCard(card)) {
    return reject('invalid', 'a consented rule is changed only by a consent decision');
  }
  if (card.decision !== undefined && !command.keep) {
    return reject('invalid', 'an agreed decision is the group’s record and stays kept');
  }
  if (card.owner !== from) {
    return reject('not-owner', 'only the entry’s author keeps it for next time');
  }
  if (command.keep && card.kept !== true) {
    if (keptEntryCount(state, board.id) >= LEDGER_MAX_ENTRIES_PER_BOARD) {
      return reject(
        'ledger-board-full',
        `board ${board.id} already holds ${LEDGER_MAX_ENTRIES_PER_BOARD} kept entries for the ledger`,
      );
    }
  }
  const { kept: _kept, ...plain } = card;
  const artifact: Artifact = command.keep
    ? { ...plain, kept: true, updatedAt: context.now }
    : { ...plain, updatedAt: context.now };
  return { ok: true, events: [{ type: 'noteKept', artifact }] };
}
