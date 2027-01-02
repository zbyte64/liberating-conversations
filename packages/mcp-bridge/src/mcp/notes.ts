/**
 * MCP tools for notes, side boards, commitments, voting, prompts, scoring and placements.
 */
import { z } from 'zod';

import {
  dateNamedIn,
  foldedInto,
  listOf,
  placementsOf,
  votesOf,
  type Artifact,
  type SessionState,
} from '@libcon/engine';
import { commandFields } from '@libcon/protocol';

import { RELAY_RULE, refusal, twoNames, type McpContext, type ToolError } from './shared.js';

/** The cards `text` names by id. People see no ids, so a card naming one says nothing to them. */
function idsNamed(state: SessionState, text: string): string[] {
  const ids = new Set(text.match(/\bn\d+\b/g) ?? []);
  return [...ids].filter((id) =>
    [...state.outputs, ...state.artifacts].some((card) => card.noteId === id),
  );
}

/** What the tool tells an author whose card names other cards by id. */
function idsNote(ids: readonly string[]): string {
  return `Your text names ${ids.join(', ')}. People see no card ids, and your words may be kept as a record: say what ${ids.length === 1 ? 'that card says' : 'those cards say'} instead (edit_note).`;
}

/**
 * The sentence start an artifact gives its cards (“We propose that …”), put before words that
 * leave it out, as the room's own composer does. Words that already open that way stay as they are.
 */
function withSentenceStart(prefix: string | undefined, text: string): string {
  if (prefix === undefined || text.trim() === '') return text;
  const opening = prefix.trim().split(/\s+/).slice(0, 2).join(' ').toLowerCase();
  return text.trim().toLowerCase().startsWith(opening) ? text : `${prefix}${text.trim()}`;
}

export function registerNotesTools(ctx: McpContext): void {
  const { peer, server, run, ok, servedState } = ctx;

  /** `text` as the artifact keeps it: an agent's own free card gets the sentence start it lacks. */
  const asKept = (artifactId: string, text: string, own: boolean): string => {
    const declared = peer.view.artifacts.find(
      (entry) => entry.artifactId === artifactId && entry.kind === 'notes',
    );
    return !own || declared === undefined || (declared.slots?.length ?? 0) > 0
      ? text
      : withSentenceStart(declared.prefix, text);
  };

  /** The card `noteId` of `artifactId` on the running step, while it is on the board. */
  const live = (artifactId: string, noteId: string): Artifact | undefined =>
    servedState().artifacts.find(
      (value) =>
        value.artifactId === artifactId &&
        value.noteId === noteId &&
        value.stepId === peer.view.stepId &&
        value.deleted !== true,
    );

  /** The card on the running step that took the words of `noteId`, when that card was folded. */
  const tookWordsOf = (artifactId: string, noteId: string): Artifact | undefined =>
    foldedInto(servedState(), peer.view.stepId, artifactId, noteId);

  // Agents never take open seats in a people room; in an agent assembly they are the deciding
  // members who may sit (ADR 0073 §2), so only an assembly bridge exposes the seat tools.
  if (peer.state.assembly === 'agents') {
    server.registerTool(
      'take_seat',
      {
        title: 'Take an open seat',
        description:
          'Take one free seat in an open-seat step (contribute; ADR 0035 §13). In an agent assembly the agents are the deciding members who may sit (ADR 0073 §2); a seat makes you one of the step’s role holders (for example a tuner who may write the draft).',
        inputSchema: {},
      },
      async () => {
        const result = await run({ type: 'takeSeat' });
        return result.ok
          ? ok({
              seated: peer.view.openSeats?.seated ?? [],
              mine: peer.view.openSeats?.mine ?? false,
            })
          : result.result;
      },
    );

    server.registerTool(
      'leave_seat',
      {
        title: 'Leave an open seat',
        description:
          'Leave your open seat in an open-seat step, or free another member’s seat with `peer` (facilitate; ADR 0035 §13).',
        inputSchema: { peer: commandFields.peer.optional() },
      },
      async ({ peer: target }) => {
        const result = await run({
          type: 'leaveSeat',
          ...(target !== undefined ? { peer: target } : {}),
        });
        return result.ok
          ? ok({
              seated: peer.view.openSeats?.seated ?? [],
              mine: peer.view.openSeats?.mine ?? false,
            })
          : result.result;
      },
    );

    // Joining a commitment is promising to help with it: an agent never commits in a people
    // room, so only an assembly bridge exposes it.
    server.registerTool(
      'join_commitment',
      {
        title: 'Join someone’s commitment',
        description:
          'Join (join: true) or leave (join: false) another member’s joinable commitment (contribute), as the member who will help with it: `owner` is its owner’s peer id, `artifactId` the commitment artifact (as `libcon://artifacts` lists them). Join only what you will help with yourself; you cannot join your own. When joining, `part` (1–200 characters) says in a line which part you will carry; joining again with a new `part` replaces it, and the room sees it beside your name (`helperParts`).',
        inputSchema: {
          artifactId: commandFields.artifactId,
          owner: commandFields.owner,
          join: commandFields.join,
          part: commandFields.text.optional(),
          stepId: commandFields.stepId.optional(),
        },
      },
      async ({ artifactId, owner, join, part, stepId }) => {
        const result = await run({
          type: 'joinCommitment',
          artifactId,
          owner,
          join,
          ...(part !== undefined ? { part } : {}),
          ...(stepId !== undefined ? { stepId } : {}),
        });
        return result.ok ? ok({ joined: join, artifactId, owner }) : result.result;
      },
    );
  }

  server.registerTool(
    'post_note',
    {
      title: 'Post a note',
      description:
        'Write into the current step’s artifact (contribute). With onBehalfOf (a member peer id) this relays that member’s own note (`relay`), stored owned by them with relayedBy. ' +
        RELAY_RULE +
        ' The result carries the `noteId` of the card this call wrote (the new card, or the one an edit in place rewrote); a list has no note ids, so its result carries the `entries` the list now holds. `zone` lands the card in a zone the artifact declares (libcon://board lists them).' +
        ' Mutually exclusive with forOwner; refused on agents-excluded steps for an agent. Notes may take an `ink` (0–5) and answer another live card on the same notes artifact with `replyTo` (ADR 0041). A proposal card may also take a `review` date (YYYY-MM-DD), a `driver` line, a `followUp` (who carries the decision forward: a name, or `none yet`; one line of 1–120 characters; required where the artifact declares `followUp: required`, ADR 0079), a `rule` tag (`lazy-consent`) and an early-board `retires` list (`[{ boardId?, noteId }]`, versioned with the card) when its artifact declares them (ADR 0049, ADR 0051). A notes artifact declaring `sources` takes a `source` naming where the claim comes from (ADR 0074): an `https` link only (no credentials, at most 500 characters), a one-line plain-text citation (at most 120 characters), or both; a `sources: required` board refuses a card without one. A source belongs to the card’s author: an agent never adds or changes a source on someone else’s card — use onBehalfOf only to relay the author’s own words and their own source verbatim.',
      inputSchema: {
        artifactId: commandFields.artifactId,
        text: commandFields.text
          .optional()
          .describe(
            'the card’s text; on a list artifact, one entry to add. People see no note ids on their screen: to point at a card, quote its words',
          ),
        list: commandFields.list
          .optional()
          .describe(
            'only for a list artifact: several entries to add at once. They join the entries already there, yours and other people’s; nothing is replaced',
          ),
        forOwner: commandFields.forOwner.optional(),
        attachedTo: commandFields.attachedTo
          .optional()
          .describe(
            'the note id of the card this one hangs on, where the contract gives the artifact an `attachTo`: one of the cards in `attachOver` (in a build round, `routedToYou`)',
          ),
        attachTo: commandFields.attachedTo.optional().describe('the same as `attachedTo`'),
        slot: commandFields.slot
          .optional()
          .describe(
            'the slot of a slotted artifact (libcon://contract lists them) the card fills: a slot is not a `zone`',
          ),
        due: commandFields.due.optional(),
        review: commandFields.review.optional(),
        driver: commandFields.driver.optional(),
        followUp: commandFields.followUp.optional(),
        source: commandFields.source.optional(),
        rule: commandFields.rule.optional(),
        retires: commandFields.retires.optional(),
        ink: commandFields.ink.optional(),
        replyTo: commandFields.replyTo
          .optional()
          .describe(
            'the note id of the card this one answers. Stacks are one level deep: an answer to a reply joins the stack of the card the thread started from (the result’s `replyTo`), and the card keeps whom it answers in `answers`',
          ),
        zone: commandFields.zone
          .optional()
          .describe(
            'a zone id the artifact declares (libcon://board lists them); the card lands in it',
          ),
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({
      artifactId,
      text,
      list,
      forOwner,
      attachedTo: hungOn,
      attachTo,
      slot,
      due,
      review,
      driver,
      followUp,
      source,
      rule,
      retires,
      ink,
      replyTo,
      zone,
      onBehalfOf,
    }) => {
      const twice = twoNames('post_note', { attachedTo: hungOn, attachTo });
      if (twice) return twice;
      const attachedTo = hungOn ?? attachTo;
      const kept =
        text === undefined ? undefined : asKept(artifactId, text, onBehalfOf === undefined);
      // A value without a note id (a commitment) is one per person: posting again replaces it.
      const held = new Set(
        peer.state.artifacts.flatMap((value) =>
          value.artifactId === artifactId &&
          value.stepId === peer.view.stepId &&
          value.noteId === undefined &&
          value.text !== ''
            ? [value.owner]
            : [],
        ),
      );
      const result = await run({
        type: 'postNote',
        artifactId,
        ...(kept !== undefined ? { text: kept } : {}),
        ...(list !== undefined ? { list } : {}),
        ...(forOwner !== undefined ? { forOwner } : {}),
        ...(attachedTo !== undefined ? { attachedTo } : {}),
        ...(slot !== undefined ? { slot } : {}),
        ...(due !== undefined ? { due } : {}),
        ...(review !== undefined ? { review } : {}),
        ...(driver !== undefined ? { driver } : {}),
        ...(followUp !== undefined ? { followUp } : {}),
        ...(source !== undefined ? { source } : {}),
        ...(rule !== undefined ? { rule } : {}),
        ...(retires !== undefined ? { retires } : {}),
        ...(ink !== undefined ? { ink } : {}),
        ...(replyTo !== undefined ? { replyTo } : {}),
        ...(zone !== undefined ? { zone } : {}),
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
      });
      if (!result.ok) return result.result;
      // The card this very command wrote: its own event, never a card someone posted meanwhile.
      let written: Artifact | undefined;
      for (const { event } of result.events) {
        if (event.type === 'artifactPosted' && event.artifact.artifactId === artifactId) {
          written = event.artifact;
        }
      }
      const noteId = written?.noteId;
      const isList = peer.view.artifacts.some(
        (entry) => entry.artifactId === artifactId && entry.kind === 'list',
      );
      const named = onBehalfOf === undefined ? idsNamed(peer.state, kept ?? '') : [];
      // A date in the words is not the card's date: nothing reminds anyone of it.
      const undated =
        due === undefined &&
        written?.noteId === undefined &&
        peer.view.artifacts.some(
          (entry) =>
            entry.artifactId === artifactId && entry.kind === 'commitment' && entry.due === true,
        )
          ? dateNamedIn(kept ?? '', Date.now())
          : undefined;
      return ok({
        posted: artifactId,
        ...(noteId !== undefined ? { noteId } : {}),
        // The room keeps the whole sentence: say so when it put the start before the words.
        ...(kept !== undefined && kept !== text ? { text: kept } : {}),
        ...(named.length > 0 ? { note: idsNote(named) } : {}),
        ...(undated !== undefined
          ? {
              due: null,
              note: `Your words name ${undated}, but the card has no due date: if that is when it is due, post the same text again with due: "${undated}" (it replaces this one).`,
            }
          : {}),
        ...(written !== undefined && isList ? { entries: listOf(written) } : {}),
        ...(written !== undefined && !isList && noteId === undefined && held.has(written.owner)
          ? { replaced: true }
          : {}),
        // The card it was hung on was folded meanwhile: say which card it hangs on now.
        ...(written?.attachedFrom !== undefined
          ? {
              attachedTo: written.attachedTo,
              note: `${written.attachedFrom} was folded into ${written.attachedTo}, so your card hangs there.`,
            }
          : {}),
        // Stacks are one level deep (ADR 0041): say where an answer to an answer landed.
        ...(written?.replyTo !== undefined ? { replyTo: written.replyTo } : {}),
        ...(written?.replyTo !== undefined && written.replyTo !== replyTo
          ? {
              ...(written.answers !== undefined ? { answers: written.answers } : {}),
              note: `${replyTo} is itself a reply, so this card stands in the same stack, under the card the thread started from (${written.replyTo}). It shows that it answers ${replyTo} and its author: you need not say so in the text.`,
            }
          : {}),
      });
    },
  );

  server.registerTool(
    'flag_note',
    {
      title: 'Relay a need flag on a card',
      description:
        'Relay a named person’s need flag on another author’s card (contribute; `relay`; ADR 0064 §2). onBehalfOf is required: an agent never flags for itself, only a person’s own flag, verbatim. `need` names what the flagger needs (`safety`, `respect`, `on-topic`, `privacy`); `null` withdraws their flag. When enough people name the same need the card is withheld by the engine; no flag count is shown on a card before then, and views never name flaggers.',
      inputSchema: {
        artifactId: commandFields.artifactId,
        noteId: commandFields.noteId,
        need: commandFields.flagNeed.nullable(),
        onBehalfOf: commandFields.relayFor,
      },
    },
    async ({ artifactId, noteId, need, onBehalfOf }) => {
      const result = await run({
        type: 'flagNote',
        artifactId,
        noteId,
        need,
        relayFor: onBehalfOf,
      });
      return result.ok ? ok({ flagged: noteId, need }) : result.result;
    },
  );

  server.registerTool(
    'edit_note',
    {
      title: 'Edit a note',
      description:
        'Edit one of the author’s own note cards in place: the card keeps its id, place and provenance (contribute; with onBehalfOf the relayed author’s own edit, `relay`). Editing a versioned proposal’s text, `followUp`, `rule` or `retires` list creates a new version and old verdicts stop counting; a proposer confirms the amended text separately with `confirm_proposal`. When the notes artifact declares `sources`, `source` replaces the card’s source and `null` clears it (an `https` link at most 500 characters with no credentials, a plain-text citation at most 120 characters, or both; ADR 0074). A source belongs to the card’s author: an agent never adds or changes a source on someone else’s card — use onBehalfOf only to relay the author’s own edit and source verbatim. ' +
        RELAY_RULE,
      inputSchema: {
        artifactId: commandFields.artifactId,
        noteId: commandFields.noteId,
        text: commandFields.text,
        review: commandFields.review.nullable().optional(),
        driver: commandFields.driver.nullable().optional(),
        followUp: commandFields.followUp.nullable().optional(),
        source: commandFields.source.nullable().optional(),
        rule: commandFields.rule.nullable().optional(),
        retires: commandFields.retires.optional(),
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({
      artifactId,
      noteId,
      text,
      review,
      driver,
      followUp,
      source,
      rule,
      retires,
      onBehalfOf,
    }) => {
      const kept = asKept(artifactId, text, onBehalfOf === undefined);
      const before = live(artifactId, noteId);
      const result = await run({
        type: 'editNote',
        artifactId,
        noteId,
        text: kept,
        ...(review !== undefined ? { review } : {}),
        ...(driver !== undefined ? { driver } : {}),
        ...(followUp !== undefined ? { followUp } : {}),
        ...(source !== undefined ? { source } : {}),
        ...(rule !== undefined ? { rule } : {}),
        ...(retires !== undefined ? { retires } : {}),
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
      });
      if (!result.ok) return result.result;
      const named = onBehalfOf === undefined ? idsNamed(peer.state, kept) : [];
      // What stands beside the words was written for the old ones. It goes into the decision as
      // it is, so the author sees it again and says whether it still holds.
      const after = live(artifactId, noteId);
      const beside =
        before === undefined || after === undefined || before.text === after.text
          ? {}
          : {
              ...(driver === undefined && after.driver !== undefined
                ? { driver: after.driver }
                : {}),
              ...(followUp === undefined && after.followUp !== undefined
                ? { followUp: after.followUp }
                : {}),
              ...(review === undefined && after.review !== undefined
                ? { review: after.review }
                : {}),
            };
      const notes = [
        ...(named.length > 0 ? [idsNote(named)] : []),
        ...(Object.keys(beside).length > 0
          ? [
              'The text changed and `stillSays` did not. Check that each line still fits the new words; if one does not, call edit_note again with it.',
            ]
          : []),
      ];
      return ok({
        edited: noteId,
        ...(kept !== text ? { text: kept } : {}),
        ...(Object.keys(beside).length > 0 ? { stillSays: beside } : {}),
        ...(notes.length > 0 ? { note: notes.join(' ') } : {}),
      });
    },
  );

  server.registerTool(
    'post_board_note',
    {
      title: 'Post a side-board note',
      description:
        'Write on one of the string’s side boards (contribute): the parking lot, agreements, decisions or governance backlog. Board notes stay visible through every step; an optional `review` date (YYYY-MM-DD, UTC) marks when a kept entry comes up for review. `rule` is refused here: a group-consented rule is recorded only by a consent decision (ADR 0051, ADR 0049).',
      inputSchema: {
        boardId: commandFields.boardId,
        text: commandFields.text,
        review: commandFields.review.optional(),
        rule: commandFields.rule.optional(),
      },
    },
    async ({ boardId, text, review, rule }) => {
      const known = new Set(
        (peer.view.boards.find((board) => board.id === boardId)?.notes ?? []).map(
          (note) => note.noteId,
        ),
      );
      const result = await run({
        type: 'postBoardNote',
        boardId,
        text,
        ...(review !== undefined ? { review } : {}),
        ...(rule !== undefined ? { rule } : {}),
      });
      if (!result.ok) return result.result;
      const created = peer.view.boards
        .find((board) => board.id === boardId)
        ?.notes.find((note) => !known.has(note.noteId));
      return ok({ posted: boardId, ...(created !== undefined ? { noteId: created.noteId } : {}) });
    },
  );

  server.registerTool(
    'edit_board_note',
    {
      title: 'Edit a side-board note',
      description: 'Edit one of this agent’s own notes on a side board (contribute).',
      inputSchema: {
        boardId: commandFields.boardId,
        noteId: commandFields.noteId,
        text: commandFields.text,
      },
    },
    async ({ boardId, noteId, text }) => {
      const result = await run({ type: 'editBoardNote', boardId, noteId, text });
      return result.ok ? ok({ edited: boardId, noteId }) : result.result;
    },
  );

  server.registerTool(
    'delete_board_note',
    {
      title: 'Delete a side-board note',
      description: 'Tear one of this agent’s own notes off a side board (contribute).',
      inputSchema: { boardId: commandFields.boardId, noteId: commandFields.noteId },
    },
    async ({ boardId, noteId }) => {
      const result = await run({ type: 'deleteBoardNote', boardId, noteId });
      return result.ok ? ok({ deleted: boardId, noteId }) : result.result;
    },
  );

  server.registerTool(
    'mark_board_note',
    {
      title: 'Mark a side-board note addressed or retired',
      description:
        'Mark a board note “addressed” or “retired”, or clear the mark with null (contribute; ADR 0035 §5, ADR 0051). Retiring means a policy is no longer active; it stays in the ledger as record. The group closes its own loops and retires only by consent; a consent rule card can be retired only by a consent decision. An agent may retire or restore only by relaying a named person with onBehalfOf (`relay`).',
      inputSchema: {
        boardId: commandFields.boardId,
        noteId: commandFields.noteId,
        status: commandFields.boardNoteStatus.nullable(),
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({ boardId, noteId, status, onBehalfOf }) => {
      const result = await run({
        type: 'markBoardNote',
        boardId,
        noteId,
        status,
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
      });
      return result.ok ? ok({ marked: boardId, noteId, status }) : result.result;
    },
  );

  server.registerTool(
    'set_board_review',
    {
      title: 'Set a side-board note’s review date',
      description:
        'Set a board note’s next review date (a real calendar date YYYY-MM-DD, compared in UTC) or clear it with null (contribute, ADR 0051). Use it to schedule a review the group agreed to; never invent a date for the group. An agent may set a date only by relaying a named person with onBehalfOf (`relay`).',
      inputSchema: {
        boardId: commandFields.boardId,
        noteId: commandFields.noteId,
        review: commandFields.review.nullable(),
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({ boardId, noteId, review, onBehalfOf }) => {
      const result = await run({
        type: 'setBoardReview',
        boardId,
        noteId,
        review,
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
      });
      return result.ok ? ok({ reviewed: boardId, noteId, review }) : result.result;
    },
  );

  server.registerTool(
    'set_board_follow_up',
    {
      title: 'Set who follows a kept decision up',
      description:
        'Set who follows a recorded decision (or kept board entry) up (a name, or `none yet`; one line of 1–120 characters) or clear it with null (contribute, ADR 0079). This is how someone takes on a decision recorded with `none yet`: write the name the person gave, never volunteer someone. In a people room an agent sets it only by relaying a named person with onBehalfOf (`relay`); in an agent assembly an agent may set it on its own entry.',
      inputSchema: {
        boardId: commandFields.boardId,
        noteId: commandFields.noteId,
        followUp: commandFields.followUp.nullable(),
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({ boardId, noteId, followUp, onBehalfOf }) => {
      const result = await run({
        type: 'setBoardFollowUp',
        boardId,
        noteId,
        followUp,
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
      });
      return result.ok ? ok({ followUp: boardId, noteId, value: followUp }) : result.result;
    },
  );

  server.registerTool(
    'move_board_note',
    {
      title: 'Move a side-board note to a zone',
      description:
        'Place a side-board note in a zone its board declares, or clear its zone with null (contribute, ADR 0051). A zone may cap how many active notes it holds; a full zone is refused with zone-full.',
      inputSchema: {
        boardId: commandFields.boardId,
        noteId: commandFields.noteId,
        zone: commandFields.zone.nullable(),
      },
    },
    async ({ boardId, noteId, zone }) => {
      const result = await run({ type: 'moveBoardNote', boardId, noteId, zone });
      return result.ok ? ok({ moved: boardId, noteId, zone }) : result.result;
    },
  );

  server.registerTool(
    'keep_board_note',
    {
      title: 'Keep a side-board note for next time',
      description:
        'Keep or unkeep one of this agent’s own entries on a ledger board (contribute, ADR 0046). Only the entry’s author marks Keep: never mark Keep for somebody else.',
      inputSchema: {
        boardId: commandFields.boardId,
        noteId: commandFields.noteId,
        keep: commandFields.keep,
      },
    },
    async ({ boardId, noteId, keep }) => {
      const result = await run({ type: 'keepBoardNote', boardId, noteId, keep });
      return result.ok ? ok({ kept: boardId, noteId, keep }) : result.result;
    },
  );

  server.registerTool(
    'mark_commitment',
    {
      title: 'Mark a commitment done or dropped',
      description:
        'Mark this agent’s own commitment done or dropped, or clear it back to open with null (contribute, ADR 0046). A carried ledger commitment may also be marked by a facilitator; never mark somebody else’s promise.',
      inputSchema: {
        stepId: commandFields.stepId,
        artifactId: commandFields.artifactId,
        status: commandFields.commitmentStatus.nullable(),
      },
    },
    async ({ stepId, artifactId, status }) => {
      const result = await run({ type: 'markCommitment', stepId, artifactId, status });
      return result.ok ? ok({ marked: artifactId, status }) : result.result;
    },
  );

  server.registerTool(
    'cluster_artifacts',
    {
      title: 'Cluster artifacts',
      description: 'Gather this step’s values into labelled clusters (organize).',
      inputSchema: {
        artifactId: commandFields.artifactId,
        stepId: commandFields.stepId.optional(),
        clusters: z.array(commandFields.cluster),
      },
    },
    async ({ artifactId, stepId, clusters }) => {
      const result = await run({
        type: 'cluster',
        artifactId,
        ...(stepId !== undefined ? { stepId } : {}),
        clusters,
      });
      return result.ok ? ok({ clustered: artifactId, clusters: clusters.length }) : result.result;
    },
  );

  server.registerTool(
    'tag_artifact',
    {
      title: 'Tag an artifact value',
      description: 'Tag one value of this step (organize); an empty list clears its tags.',
      inputSchema: {
        artifactId: commandFields.artifactId,
        owner: commandFields.owner,
        stepId: commandFields.stepId.optional(),
        tags: commandFields.tags,
      },
    },
    async ({ artifactId, owner, stepId, tags }) => {
      const result = await run({
        type: 'tag',
        artifactId,
        owner,
        ...(stepId !== undefined ? { stepId } : {}),
        tags,
      });
      return result.ok ? ok({ tagged: artifactId, owner, tags }) : result.result;
    },
  );

  server.registerTool(
    'release',
    {
      title: 'Release a held artifact',
      description:
        'Reveal every held value of an artifact to the room (facilitate). Releasing twice is accepted and changes nothing.',
      inputSchema: {
        artifactId: commandFields.artifactId,
        stepId: commandFields.stepId.optional(),
      },
    },
    async ({ artifactId, stepId }) => {
      const result = await run({
        type: 'release',
        artifactId,
        ...(stepId !== undefined ? { stepId } : {}),
      });
      return result.ok ? ok({ released: artifactId }) : result.result;
    },
  );

  /**
   * A ballot without onBehalfOf is the agent's own (ADR 0073 §2): allowed only where agents are
   * the deciding members. In a people room an agent relays a member's own ballot or nothing.
   */
  const ownBallotRefusal = (tool: string, onBehalfOf: string | undefined) =>
    onBehalfOf === undefined && peer.state.assembly !== 'agents'
      ? {
          isError: true as const,
          content: [
            {
              type: 'text' as const,
              text: `${tool} refused: relay a member’s own answer with onBehalfOf`,
            },
          ],
        }
      : undefined;

  server.registerTool(
    'vote',
    {
      title: 'Cast or relay a dot',
      description:
        'Spend a dot in the current step’s vote artifact (`artifactId`). The dot goes on one card: `noteFor` is its note id; `forId` (the card’s notes artifact id, not the note id) and `forOwner` (its owner) are read from the card when `noteFor` names one on this step, so you may leave them out; a value without a note id needs both; `allocation` spends that many points on the card in one call on a chip budget (a multiple of the chip value; default one dot); it never changes your budget. A vote without chips takes at most one dot on a card: leave `allocation` out, and a second call on the same card takes your dot back. The result says how many of your dots stand on the card (`yourDotsOnCard`), in the whole vote (`yourDotsPlaced`) and, where each slot has its own allowance, in that slot (`yourDotsInSlot`); on a chip budget it counts points as well (`yourPointsOnCard`, `yourPointsPlaced`, `yourPointsLeft`). In a people room, relay one member’s own dot (`relay`): onBehalfOf is that member’s peer id, and the dot is stored owned by them with relayedBy; agents never vote for themselves there. In an agent assembly (ADR 0073), an agent member casts its own dot with no onBehalfOf; relay is refused. ' +
        RELAY_RULE,
      inputSchema: {
        artifactId: commandFields.artifactId,
        forOwner: commandFields.forOwner.optional(),
        forId: commandFields.forId.optional(),
        noteFor: commandFields.noteFor.optional(),
        noteId: commandFields.noteId.optional().describe('the same as `noteFor`'),
        side: commandFields.side.optional(),
        allocation: commandFields.allocation.int().positive().optional(),
        remove: commandFields.remove.optional(),
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({
      artifactId,
      forOwner,
      forId,
      noteFor: dotted,
      noteId,
      side,
      allocation,
      remove,
      onBehalfOf,
    }) => {
      const refused =
        ownBallotRefusal('vote', onBehalfOf) ?? twoNames('vote', { noteFor: dotted, noteId });
      if (refused) return refused;
      const noteFor = dotted ?? noteId;
      // A note id names exactly one card: its artifact and owner come from the card itself, so
      // a misread owner or artifact cannot misdirect the dot.
      // Carried copies of a card keep its note id, artifact and owner, so any live copy will do.
      const card =
        noteFor === undefined
          ? undefined
          : peer.state.artifacts.find(
              (value) => value.noteId === noteFor && value.deleted !== true,
            );
      const target =
        card !== undefined
          ? { forId: card.artifactId, forOwner: card.owner }
          : forId !== undefined && forOwner !== undefined
            ? { forId, forOwner }
            : undefined;
      if (target === undefined) {
        return {
          isError: true as const,
          content: [
            {
              type: 'text' as const,
              text:
                noteFor === undefined
                  ? 'vote refused: name the card with noteFor, or give forId and forOwner'
                  : `vote refused: unknown-note — no live card ${noteFor}; the vote input’s \`over\` in libcon://step lists the cards this vote takes`,
            },
          ],
        };
      }
      const result = await run({
        type: 'vote',
        artifactId,
        forOwner: target.forOwner,
        forId: target.forId,
        side: side ?? 'yes',
        ...(noteFor !== undefined ? { noteFor } : {}),
        ...(allocation !== undefined ? { allocation } : {}),
        ...(remove !== undefined ? { remove } : {}),
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
      });
      if (!result.ok) return result.result;
      // The ballot this command wrote: what stands on the card now, so a second call that took
      // a dot back never reads as another dot placed.
      let ballot: Artifact | undefined;
      for (const { event } of result.events) {
        if ('artifact' in event && event.artifact.artifactId === artifactId)
          ballot = event.artifact;
      }
      const dots = ballot === undefined ? [] : votesOf(ballot);
      // Where the allowance starts again in every slot, the count that matters is the slot's.
      const perSlot = peer.view.artifacts.some(
        (entry) => entry.artifactId === artifactId && entry.perSlot === true,
      );
      const slotOf = (note: string | undefined): string | undefined =>
        note === undefined
          ? undefined
          : peer.state.artifacts.find((value) => value.noteId === note)?.slot;
      const slot = slotOf(noteFor);
      const onCard = dots.filter(
        (dot) => dot.entry === target.forId && dot.for === target.forOwner && dot.note === noteFor,
      ).length;
      const inSlot = dots.filter((dot) => slotOf(dot.note) === slot).length;
      // On a budget the amount spent is what the member chose, so the answer counts points too.
      const plan = peer.view.artifacts.find((entry) => entry.artifactId === artifactId);
      const chip = plan?.step ?? 1;
      const budget = plan?.jar ?? 3;
      return ok({
        voted: artifactId,
        forId: target.forId,
        forOwner: target.forOwner,
        ...(noteFor !== undefined ? { noteFor } : {}),
        yourDotsOnCard: onCard,
        yourDotsPlaced: dots.length,
        ...(perSlot && slot !== undefined ? { slot, yourDotsInSlot: inSlot } : {}),
        ...(chip > 1
          ? {
              yourPointsOnCard: onCard * chip,
              yourPointsPlaced: dots.length * chip,
              yourPointsLeft: budget - (perSlot ? inSlot : dots.length) * chip,
            }
          : {}),
      });
    },
  );

  server.registerTool(
    'answer_prompt',
    {
      title: 'Answer a prompt card or react to a note',
      description:
        'Give, change or withdraw this agent’s own one-tap answer (contribute, ADR 0056). `target` is `step` for the running step’s prompt card, or `note:<noteId>` for one note card (`note:<artifactId>@<owner>` for a value without a note id); `answer` is `agree`, `unsure`, `disagree`, `heart`, or `null` to withdraw. One answer per agent per card; the room sees counts, never names. A note’s reactions follow the note across steps and into the summary (`libcon://step` `promptAnswers`). Refused on an agents-excluded step or for a card the session does not hold (`unknown-note`). With onBehalfOf (a member peer id) this relays that member’s own answer instead (`relay`, ADR 0062): verbatim from their own channel, never inferred; the room still sees counts only.',
      inputSchema: {
        target: commandFields.target,
        answer: commandFields.promptAnswer.nullable(),
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({ target, answer, onBehalfOf }) => {
      const result = await run({
        type: 'answerPrompt',
        target,
        answer,
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
      });
      return result.ok ? ok({ answered: target, answer }) : result.result;
    },
  );

  server.registerTool(
    'choose',
    {
      title: 'Choose or relay a choice',
      description:
        'Choose an option for one card of a choice artifact (consent included), or clear it with null. In a people room, relay one member’s own option (`relay`): onBehalfOf is that member’s peer id, stored owned by them with relayedBy, and agents never choose or consent for themselves. In an agent assembly (ADR 0073), an agent member chooses its own option with no onBehalfOf; relay is refused. ' +
        RELAY_RULE +
        ' Never consent, object or choose for someone who gave no answer. With a consent `not-yet` or `object`, give `reason`: one or two sentences on what would let you agree. It opens with the tally so the proposer can act on it.',
      inputSchema: {
        artifactId: commandFields.artifactId,
        noteId: commandFields.noteId.optional().describe('the card you answer'),
        noteFor: commandFields.noteFor.optional().describe('the same as `noteId`'),
        option: commandFields.option.nullable(),
        reason: commandFields.text.optional(),
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({ artifactId, noteId: named, noteFor, option, reason, onBehalfOf }) => {
      const twice = twoNames('choose', { noteId: named, noteFor });
      if (twice) return twice;
      const noteId = named ?? noteFor;
      if (noteId === undefined) return refusal('choose refused: name the card with noteId');
      if (onBehalfOf === undefined && peer.state.assembly !== 'agents') {
        return {
          isError: true,
          content: [
            { type: 'text', text: 'choose refused: relay a member’s own answer with onBehalfOf' },
          ],
        };
      }
      const result = await run({
        type: 'choose',
        artifactId,
        noteId,
        option,
        ...(reason !== undefined ? { reason } : {}),
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
      });
      return result.ok
        ? ok({ chosen: noteId, option, ...(onBehalfOf !== undefined ? { onBehalfOf } : {}) })
        : result.result;
    },
  );

  server.registerTool(
    'choose_many',
    {
      title: 'Choose several cards at once',
      description:
        'Choose an option for several cards of one choice artifact in one call (consent included): the same as `choose` once per entry, run in order. `option: null` clears that card; a consent `not-yet` or `object` entry takes a `reason`. As with `choose`, an agent chooses for itself only in an agent assembly (ADR 0073); this tool takes no onBehalfOf, so it is refused in a people room (use `choose` to relay one member’s answer). Each refused entry reports its reason; the call is an error only when every entry was refused.',
      inputSchema: {
        artifactId: commandFields.artifactId,
        choices: z
          .array(
            z.object({
              noteId: commandFields.noteId,
              option: commandFields.option.nullable(),
              reason: commandFields.text.optional(),
            }),
          )
          .min(1)
          .max(200),
      },
    },
    async ({ artifactId, choices }) => {
      if (peer.state.assembly !== 'agents') {
        return {
          isError: true as const,
          content: [
            {
              type: 'text' as const,
              text: 'choose_many refused: in a people room an agent chooses for members only one at a time, with choose and onBehalfOf',
            },
          ],
        };
      }
      let chosen = 0;
      const refused: Array<{ noteId: string; reason: string }> = [];
      for (const { noteId, option, reason } of choices) {
        const result = await run({
          type: 'choose',
          artifactId,
          noteId,
          option,
          ...(reason !== undefined ? { reason } : {}),
        });
        if (result.ok) chosen += 1;
        else {
          const reason = result.result.content.map((part) => part.text).join('\n');
          refused.push({ noteId, reason });
        }
      }
      const body = ok({ chosen, refused });
      return refused.length === choices.length ? { ...body, isError: true as const } : body;
    },
  );

  server.registerTool(
    'confirm_proposal',
    {
      title: 'Confirm or relay a proposer’s confirmation',
      description:
        'Confirm the proposal author’s own amended proposal’s current text (consent round). In a people room, relay the author’s confirmation (`relay`): onBehalfOf is the author’s peer id. In an agent assembly (ADR 0073), the author confirms its own card with no onBehalfOf; relay is refused. An amendment is resolved only when the objector clears their objection and the proposer confirms the current version. ' +
        RELAY_RULE +
        ' Never confirm amended text the proposer did not confirm in their own words.',
      inputSchema: {
        artifactId: commandFields.artifactId,
        noteId: commandFields.noteId,
        version: commandFields.version.optional(),
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({ artifactId, noteId, version, onBehalfOf }) => {
      if (onBehalfOf === undefined && peer.state.assembly !== 'agents') {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: 'confirm_proposal refused: relay the author’s own confirmation with onBehalfOf',
            },
          ],
        };
      }
      const result = await run({
        type: 'confirmProposal',
        artifactId,
        noteId,
        ...(version !== undefined ? { version } : {}),
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
      });
      return result.ok
        ? ok({ confirmed: noteId, ...(onBehalfOf !== undefined ? { onBehalfOf } : {}) })
        : result.result;
    },
  );

  server.registerTool(
    'record_decisions',
    {
      title: 'Record agreed decisions',
      description:
        'Record the consent round’s agreed proposals as decisions (facilitate): onto the room’s Decisions board when it has one, else the current step’s decisions list. Idempotent; only proposals that reached consent are recorded. The Consent Round does this automatically when its Record decisions step opens. A proposal card’s own `retires` list (where its notes artifact enables `retires`) supersedes earlier board entries through the consent-decision path; that is the only way to retire a consent rule card (ADR 0051).',
      inputSchema: {
        proposals: commandFields.proposals,
        boardId: commandFields.boardId.optional(),
      },
    },
    async ({ proposals, boardId }) => {
      const result = await run({
        type: 'recordDecisions',
        proposals,
        ...(boardId !== undefined ? { boardId } : {}),
      });
      return result.ok ? ok({ recorded: proposals }) : result.result;
    },
  );

  server.registerTool(
    'score',
    {
      title: 'Score a card or answer a survey',
      description:
        'Score one card on one criterion of a `score` artifact (`noteId` and `criterion`), or answer one survey question on its scale (`question` alone; ADR 0042). The score input in libcon://contract says which form it takes and lists the ids. One call per object/criterion (or per question); a second call replaces the earlier value. With onBehalfOf (a member peer id) this relays that member’s own score (`relay`). ' +
        RELAY_RULE,
      inputSchema: {
        artifactId: commandFields.artifactId,
        noteId: commandFields.noteId.optional(),
        criterion: commandFields.text
          .optional()
          .describe(
            'with noteId, when the contract input’s form is `cards`: the id of one of its criteria',
          ),
        question: commandFields.text
          .optional()
          .describe(
            'without noteId, when the contract input’s form is `questions`: the id of one of its questions',
          ),
        value: z
          .union([commandFields.scoreValue, z.string()])
          .describe(
            'a number on a number scale, or `red`, `amber` or `green` on a rag scale (the contract input’s scale)',
          ),
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({ artifactId, noteId, criterion, question, value, onBehalfOf }) => {
      const refused = ownBallotRefusal('score', onBehalfOf);
      if (refused) return refused;
      const result = await run({
        type: 'score',
        artifactId,
        ...(noteId !== undefined ? { noteId } : {}),
        ...(criterion !== undefined ? { criterion } : {}),
        ...(question !== undefined ? { question } : {}),
        value: value as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 'red' | 'amber' | 'green',
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
      });
      return result.ok ? ok({ scored: noteId ?? question ?? artifactId, value }) : result.result;
    },
  );

  /**
   * Where one member's placement of `noteId` goes. A card folded a moment ago is gone from the
   * board, and the card that took its words is the one to place: the placement follows, and the
   * reply shows that card's words so the member can move it. A placement they already made
   * there, or make in this same call, stands.
   */
  const placeFollowing = async (
    artifactId: string,
    noteId: string,
    values: Readonly<Record<string, number>> | null,
    onBehalfOf: string | undefined,
    spoken: ReadonlySet<string>,
  ): Promise<
    | { readonly ok: true; readonly followed?: { into: string; text: string; placed: boolean } }
    | { readonly ok: false; readonly result: ToolError }
  > => {
    const of = peer.view.placements.find((entry) => entry.artifactId === artifactId)?.of;
    const took =
      values === null || of === undefined || live(of, noteId) !== undefined
        ? undefined
        : tookWordsOf(of, noteId);
    const into = took?.noteId;
    if (took !== undefined && into !== undefined) {
      const mine = peer.state.artifacts.find(
        (value) =>
          value.artifactId === artifactId &&
          value.stepId === peer.view.stepId &&
          value.owner === (onBehalfOf ?? peer.peerId),
      );
      if (spoken.has(into) || (mine !== undefined && placementsOf(mine)[into] !== undefined)) {
        return { ok: true, followed: { into, text: took.text, placed: false } };
      }
    }
    const result = await run({
      type: 'placeCard',
      artifactId,
      noteId: into ?? noteId,
      values: values === null ? null : { ...values },
      ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
    });
    if (!result.ok) return { ok: false, result: result.result };
    return took !== undefined && into !== undefined
      ? { ok: true, followed: { into, text: took.text, placed: true } }
      : { ok: true };
  };

  /** What a placement that followed a fold says: the card it stands on, and its words. */
  const followedRow = (
    noteId: string,
    followed: { into: string; text: string; placed: boolean },
  ) => ({
    noteId,
    foldedInto: followed.into,
    text: followed.text,
    note: followed.placed
      ? `placed on ${followed.into}, which took this card’s words; place ${followed.into} again if it belongs elsewhere`
      : `nothing to do: your placement of ${followed.into}, which took this card’s words, stands`,
  });

  server.registerTool(
    'place_card',
    {
      title: 'Place or relay a placement',
      description:
        'Place a card on a placement artifact’s axes, or lift it with null. Each axis value is a fraction 0–1 of the axis. For many cards at once, use place_cards. In a people room, relay one member’s own placement (`relay`): onBehalfOf is that member’s peer id, stored owned by them with relayedBy; agents never place for themselves there. In an agent assembly (ADR 0073), an agent member places for itself with no onBehalfOf; relay is refused. ' +
        RELAY_RULE,
      inputSchema: {
        artifactId: commandFields.artifactId,
        noteId: commandFields.noteId,
        values: commandFields.placementValues.nullable(),
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({ artifactId, noteId, values, onBehalfOf }) => {
      const refused = ownBallotRefusal('place_card', onBehalfOf);
      if (refused) return refused;
      const result = await placeFollowing(artifactId, noteId, values, onBehalfOf, new Set());
      if (!result.ok) return result.result;
      return ok(
        result.followed === undefined
          ? { placed: noteId }
          : { placed: result.followed.into, followed: followedRow(noteId, result.followed) },
      );
    },
  );

  server.registerTool(
    'place_cards',
    {
      title: 'Place or relay several placements at once',
      description:
        'Place several cards of one placement artifact in one call (the same as `place_card` once per entry, run in order). `values: null` lifts that card. Each axis value is a fraction 0–1 of the axis. The same rules as `place_card` apply to the whole call: with onBehalfOf this relays one member’s own placements (`relay`); in an agent assembly (ADR 0073) an agent places for itself with no onBehalfOf. A card folded into another meanwhile is not refused: its placement goes to the card that took its words, unless you placed that one yourself, and `followed` shows those words. Each refused entry reports its reason in `refused`; the call is an error only when every entry was refused. ' +
        RELAY_RULE,
      inputSchema: {
        artifactId: commandFields.artifactId,
        placements: z
          .array(
            z.object({
              noteId: commandFields.noteId,
              values: commandFields.placementValues.nullable(),
            }),
          )
          .min(1)
          .max(60),
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({ artifactId, placements, onBehalfOf }) => {
      const refused = ownBallotRefusal('place_cards', onBehalfOf);
      if (refused) return refused;
      const placed: string[] = [];
      const failed: Array<{ noteId: string; reason: string }> = [];
      const followed: ReturnType<typeof followedRow>[] = [];
      const spoken = new Set(placements.map((entry) => entry.noteId));
      for (const { noteId, values } of placements) {
        const result = await placeFollowing(artifactId, noteId, values, onBehalfOf, spoken);
        if (result.ok && result.followed !== undefined) {
          followed.push(followedRow(noteId, result.followed));
        } else if (result.ok) placed.push(noteId);
        else {
          const reason = result.result.content.map((part) => part.text).join('\n');
          failed.push({ noteId, reason });
        }
      }
      const body = ok({ placed, ...(followed.length > 0 ? { followed } : {}), refused: failed });
      return failed.length === placements.length ? { ...body, isError: true as const } : body;
    },
  );

  server.registerTool(
    'mark_note',
    {
      title: 'Mark a card with a status',
      description:
        'Set or clear (`status: null`) the status of one card on a notes artifact that declares `statuses` in the current step (for example `shared`, `kept`, `struck`, or a string’s own `shortlisted`); `libcon://contract` and `libcon://artifacts` list the statuses and note ids. A `marker: author` step lets you mark only your own cards; a `marker: group` step lets anyone in the card’s group mark it. `reason` (1–140 characters) says why, where a status carries one. In a people room an agent marks only its own cards, never on the group’s behalf (D4); in an agent assembly (ADR 0073) a member marks as the step allows.',
      inputSchema: {
        artifactId: commandFields.artifactId,
        noteId: commandFields.noteId,
        status: commandFields.option.nullable(),
        reason: commandFields.text.optional(),
      },
    },
    async ({ artifactId, noteId, status, reason }) => {
      const card = peer.state.artifacts.find(
        (value) => value.artifactId === artifactId && value.noteId === noteId,
      );
      if (card !== undefined && card.owner !== peer.peerId && peer.state.assembly !== 'agents') {
        return {
          isError: true as const,
          content: [
            {
              type: 'text' as const,
              text: 'mark_note refused: in a people room an agent marks only its own cards',
            },
          ],
        };
      }
      const result = await run({
        type: 'markNote',
        artifactId,
        noteId,
        status,
        ...(reason !== undefined ? { reason } : {}),
      });
      return result.ok ? ok({ marked: noteId, status }) : result.result;
    },
  );

  server.registerTool(
    'set_cell',
    {
      title: 'Fill or relay a grid cell',
      description:
        'Fill a cell in a grid artifact (ADR 0043), or clear it with null. `row` is a peer id (people rows), a declared label id or a note card id; `column` is a declared column; `value` is a tick (boolean), a short text, a score, or a member’s peer id for a `person` column (a person in a people room, an agent in an assembly, never a guest), matched to the column’s cell type. In a people room, relay one member’s own cell (`relay`): onBehalfOf is that member’s peer id, stored owned by them with relayedBy; agents never fill cells for themselves there. In an agent assembly (ADR 0073), an agent member fills its own cells with no onBehalfOf; relay is refused. ' +
        RELAY_RULE,
      inputSchema: {
        artifactId: commandFields.artifactId,
        row: commandFields.row,
        column: commandFields.column,
        value: commandFields.cellValue,
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({ artifactId, row, column, value, onBehalfOf }) => {
      const refused = ownBallotRefusal('set_cell', onBehalfOf);
      if (refused) return refused;
      const result = await run({
        type: 'setCell',
        artifactId,
        row,
        column,
        value,
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
      });
      return result.ok ? ok({ cell: `${row}:${column}`, value }) : result.result;
    },
  );

  server.registerTool(
    'link',
    {
      title: 'Link two cards',
      description:
        'Join two live cards of a `links` artifact with a declared relation (contribute): `from` and `to` are live cards of its `between` notes artifact; `relation` must be one the artifact declares (ADR 0035 §14). For `part-of` (ADR 0074 §2), `from` is the part and `to` is the whole: when the artifact declares a `wholes` zone, the whole must sit in that zone and the part must not, and a whole holds at most 12 parts (a part may belong to any number of bundles). Bundling is the group’s act (D4): link only from the group’s decision or instruction, never as your own reading of the cards. Each link is its own card; remove it with `unlink { artifactId, noteId }` using the `noteId` this tool returns.',
      inputSchema: {
        artifactId: commandFields.artifactId,
        from: commandFields.from,
        to: commandFields.to,
        relation: commandFields.relation,
      },
    },
    async ({ artifactId, from, to, relation }) => {
      const result = await run({ type: 'link', artifactId, from, to, relation });
      if (!result.ok) return result.result;
      const created = peer.view.artifacts.find(
        (entry) =>
          entry.artifactId === artifactId &&
          entry.ends?.[0] === from &&
          entry.ends?.[1] === to &&
          entry.relation === relation,
      );
      return ok({
        linked: artifactId,
        from,
        to,
        relation,
        ...(created?.noteId !== undefined ? { noteId: created.noteId } : {}),
      });
    },
  );

  server.registerTool(
    'unlink',
    {
      title: 'Unlink two cards',
      description:
        'Remove one link card from a `links` artifact of the current step (contribute; ADR 0035 §14, ADR 0074 §2). `noteId` is the link card’s own noteId — the `noteId` returned by `link` (or listed in `libcon://artifacts`). Refused unless `artifactId` is a links artifact of the current step; the engine checks ownership like any note deletion.',
      inputSchema: {
        artifactId: commandFields.artifactId,
        noteId: commandFields.noteId,
      },
    },
    async ({ artifactId, noteId }) => {
      const isLinks = peer.view.artifacts.some(
        (artifact) => artifact.artifactId === artifactId && artifact.kind === 'links',
      );
      if (!isLinks) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `unlink refused: ${artifactId} is not a links artifact of the current step`,
            },
          ],
        };
      }
      const result = await run({ type: 'deleteNote', artifactId, noteId });
      return result.ok ? ok({ unlinked: artifactId, noteId }) : result.result;
    },
  );

  server.registerTool(
    'delete_note',
    {
      title: 'Tear off a card',
      description:
        'Tear one of your own cards off an artifact of the current step (contribute; ADR 0035 §14). The engine checks ownership like any note deletion; in a people room an agent tears off only its own cards, never the group’s.',
      inputSchema: {
        artifactId: commandFields.artifactId,
        noteId: commandFields.noteId,
      },
    },
    async ({ artifactId, noteId }) => {
      const card = peer.state.artifacts.find(
        (value) => value.artifactId === artifactId && value.noteId === noteId,
      );
      if (card !== undefined && card.owner !== peer.peerId && peer.state.assembly !== 'agents') {
        return {
          isError: true as const,
          content: [
            {
              type: 'text' as const,
              text: 'delete_note refused: in a people room an agent tears off only its own cards',
            },
          ],
        };
      }
      const result = await run({ type: 'deleteNote', artifactId, noteId });
      return result.ok ? ok({ deleted: noteId }) : result.result;
    },
  );

  server.registerTool(
    'fold_note',
    {
      title: 'Fold your card into the card it repeats',
      description:
        'Fold one of your own cards into another card of the same artifact that says the same thing (contribute; ADR 0080). Your card leaves the board like a torn card, so it takes no more dots, placements or consent answers, and your words stay on the target as "also written by". Only between cards everyone can already read, never on a dealt card, and before counting: dots already on your card are not moved, while questions and answers on it are. When others already folded their cards into yours, their words go along, so the first call is refused and quotes them: fold again with `withFolded: true` only if they too say the same as the target. Fold only your own card; with onBehalfOf, only the named author’s own fold (`relay`).',
      inputSchema: {
        artifactId: commandFields.artifactId
          .optional()
          .describe('read from your card when you leave it out'),
        noteId: commandFields.noteId.describe('your card'),
        into: commandFields.noteId.describe('the card yours repeats'),
        withFolded: z
          .boolean()
          .optional()
          .describe('true once you have read the words already folded into your card'),
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({ artifactId: named, noteId, into, withFolded, onBehalfOf }) => {
      const onBoard = (id: string): Artifact | undefined =>
        servedState().artifacts.find((value) => value.noteId === id && value.deleted !== true);
      const card = onBoard(noteId);
      const artifactId = named ?? card?.artifactId;
      if (artifactId === undefined) {
        return refusal(`fold_note refused: unknown-note — no live card ${noteId} on this step`);
      }
      const target = onBoard(into);
      // Both authors folded at once: the other card is already inside this one.
      if (card?.folded?.some((entry) => entry.noteId === into) === true) {
        return ok({
          folded: into,
          into: noteId,
          note: `${into} was folded into your card first, so the two are already one: your card stays, and there is nothing left to do.`,
        });
      }
      if (withFolded !== true && target !== undefined && (card?.folded ?? []).length > 0) {
        const quoted = (card?.folded ?? []).map((entry) => `"${entry.text}"`).join('; ');
        return refusal(
          `fold_note refused: others folded their cards into yours, and their words would go along: ${quoted}. Do they say the same as "${target.text}"? If so, fold again with withFolded: true; if not, leave your card where it is`,
        );
      }
      const result = await run({
        type: 'foldNote',
        artifactId,
        noteId,
        into,
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
      });
      return result.ok ? ok({ folded: noteId, into }) : result.result;
    },
  );

  server.registerTool(
    'place_in_zone',
    {
      title: 'Place a card in a zone',
      description:
        'Move one of this peer’s own note cards into a zone its notes artifact declares (contribute; ADR 0040 §7). Sends moveNote with only the zone, so the card’s drawn position stays; the engine refuses a zone the artifact does not declare, an agents-excluded step and cards you do not own. Agents never move another member’s card: use place_card with onBehalfOf to relay a member’s own axis placement.',
      inputSchema: {
        artifactId: commandFields.artifactId,
        noteId: commandFields.noteId,
        zone: commandFields.zone,
      },
    },
    async ({ artifactId, noteId, zone }) => {
      const result = await run({ type: 'moveNote', artifactId, noteId, zone });
      return result.ok ? ok({ placed: noteId, artifactId, zone }) : result.result;
    },
  );

  server.registerTool(
    'markDone',
    {
      title: 'Mark done',
      description:
        'Mark yourself done with the current async step’s gate, or clear the mark with false (any admitted participant). Async steps only: a sync step has no gate, so there the call changes nothing and answers `{ markedDone: false, gate: null }` with a note instead of an error. With onBehalfOf (a member peer id) this relays that member’s own done mark (`relay`). ' +
        RELAY_RULE,
      inputSchema: { done: commandFields.done, onBehalfOf: commandFields.relayFor.optional() },
    },
    async ({ done, onBehalfOf }) => {
      // A sync step has no gate to mark: say so plainly rather than as a refusal, since
      // calling it there is harmless and the room moves on when the facilitator advances.
      if (peer.view.tempo === 'sync' && peer.view.gate === null) {
        return ok({
          markedDone: false,
          gate: null,
          note: 'This is a sync step: it has no gate, so there is nothing to mark done. The room moves on when the facilitator advances.',
        });
      }
      const result = await run({
        type: 'markDone',
        done,
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
      });
      return result.ok ? ok({ markedDone: done }) : result.result;
    },
  );
}
