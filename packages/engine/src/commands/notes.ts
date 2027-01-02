/**
 * Posting and editing note cards: the card lifecycle, colour and moves.
 */
import { foldedInto, noLiveCard } from './missing-card.js';
import { listOf, liveNotes, ownerOf, writerRefusal, writeStep } from './artifacts.js';
import { liveCard } from './links.js';
import { chainDepth, chainRootOf, isDescendant, subtreeHeight } from './note-status.js';
import { externalFlag, heldFlag, watcherFlag } from './organize.js';
import { routedFor } from './seating.js';
import { type CommandContext, currentStructure, reject } from './shared.js';
import { holds } from '../capabilities.js';
import { readCardSource, SOURCE_REQUIRED_DETAIL } from '../card-source.js';
import { openNodeOf } from '../cohort.js';
import { DRIVER_MAX, FOLLOW_UP_REQUIRED_DETAIL, readFollowUp } from '../follow-up.js';
import { proposalVersionOf } from '../consent.js';
import { isCalendarDate, reviewDateIssue } from '../ledger.js';
import type {
  Artifact,
  ArtifactPlan,
  CardSource,
  Command,
  CommandResult,
  Event,
  RejectionReason,
  SessionMember,
  SessionState,
  StepPlan,
} from '../model.js';
import { charterIssue } from '../charter.js';
import {
  activeRepliesMode,
  contentRuleVerdict,
  repliesOffActive,
  type ActiveRoomRule,
} from '../room-rules.js';
import { groupOf, memberOf } from '../state/index.js';

/** The entries a list already holds for `owner`, in the running step. */
function heldEntries(state: SessionState, artifactId: string, owner: string): readonly string[] {
  const current = state.artifacts.find(
    (artifact) => artifact.artifactId === artifactId && artifact.owner === owner,
  );
  return current ? listOf(current) : [];
}

/**
 * Write into the step's artifact. One rule per kind:
 *
 * - `notes` **appends a card**: every write is a new note with its own identity, never an
 *   overwrite of the last one (the board is many notes, catalog §2.1);
 * - `commitment` replaces the owner's value (the current promise);
 * - `list` adds its entries (one as `text`, several as `list`) and never removes what is there;
 *   with `entry`, `text` replaces that one entry;
 * - `votes` is never written by a note: the count changes only through `vote`.
 */
/** Validate a proposal card's declared retires list (`{ boardId?, noteId }[]`, ADR 0049/0051). */
function readRetires(raw: readonly { readonly boardId?: string; readonly noteId: string }[]):
  | {
      readonly ok: true;
      readonly value?: readonly { readonly boardId?: string; readonly noteId: string }[];
    }
  | { readonly ok: false; readonly detail: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, detail: 'retires must be a list of earlier board entries' };
  }
  if (raw.length > 20) {
    return { ok: false, detail: 'a proposal retires at most 20 entries' };
  }
  const targets: Array<{ readonly boardId?: string; readonly noteId: string }> = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) {
      return { ok: false, detail: 'each retired entry needs a noteId' };
    }
    const record = item as Record<string, unknown>;
    const rawNoteId = record['noteId'];
    if (typeof rawNoteId !== 'string' || rawNoteId.trim() === '' || rawNoteId.length > 64) {
      return { ok: false, detail: 'each retired entry needs a noteId of 1 to 64 characters' };
    }
    const rawBoardId = record['boardId'];
    if (
      rawBoardId !== undefined &&
      (typeof rawBoardId !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(rawBoardId))
    ) {
      return { ok: false, detail: 'a retired entry boardId is lower-case kebab-case' };
    }
    const noteId = rawNoteId.trim();
    const boardId = rawBoardId as string | undefined;
    const key = `${boardId ?? ''}\u0000${noteId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push({ ...(boardId !== undefined ? { boardId } : {}), noteId });
  }
  return { ok: true, ...(targets.length > 0 ? { value: targets } : {}) };
}

/**
 * True when cards of `artifactId` are amendments: the proposer answers each with a choice that can
 * defer it, and until then it bears on that proposal's own outcome.
 */
function amends(state: SessionState, artifactId: string): boolean {
  return (currentStructure(state)?.steps ?? []).some((step) =>
    step.artifacts.some(
      (artifact) =>
        artifact.kind === 'choice' &&
        artifact.of === artifactId &&
        (artifact.options ?? []).some((option) => option.id === 'defer'),
    ),
  );
}

export function postNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'postNote' }>,
  context: CommandContext,
): CommandResult {
  const receivingId = command.artifact ?? command.artifactId;
  const step = writeStep(state, from, receivingId);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === receivingId);
  if (!declared || declared.kind === 'none') {
    return reject('unknown-artifact', `this step collects no artifact ${receivingId}`);
  }
  if (declared.kind === 'votes') {
    return reject('invalid', 'votes are cast with the vote command');
  }
  if (declared.kind === 'choice') {
    return reject('invalid', `${declared.id} is written with choose`);
  }
  if (declared.kind === 'placement') {
    return reject('invalid', `${declared.id} is written with placeCard`);
  }
  if (declared.kind === 'score') {
    return reject('invalid', `${declared.id} is written with score`);
  }
  if (declared.kind === 'grid') {
    return reject('invalid', `${declared.id} is written with setCell`);
  }
  if (declared.kind === 'links' || declared.kind === 'drawing') {
    return reject(
      'invalid',
      `${declared.id} is written with ${declared.kind === 'links' ? 'link' : 'draw'}`,
    );
  }
  if (command.ink !== undefined) {
    if (declared.kind !== 'notes') {
      return reject('invalid', `only a note card takes an ink, not ${declared.id}`);
    }
    if (!Number.isInteger(command.ink) || command.ink < 0 || command.ink > 5) {
      return reject('invalid', 'an ink is a whole number from 0 to 5');
    }
  }
  if (command.replyTo !== undefined && declared.kind !== 'notes') {
    return reject('invalid', `only a note card can answer another, not ${declared.id}`);
  }
  const sender = memberOf(state, from) as SessionMember;
  // Safety boundary (ADR 0073 §2): `agents-excluded` stays keyed on the agent flag.
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const refused = writerRefusal(state, step, declared, sender, from);
  if (refused) return refused;
  const forOwner = command.forOwner ?? from;
  if (forOwner !== from && !holds(sender, 'facilitate')) {
    return reject('missing-capability', 'only a facilitator may write for somebody else');
  }
  const owner = ownerOf(state, forOwner, declared.scope === 'group');
  if (owner === undefined) {
    return reject('no-core-group', `${forOwner} is not in a group this step writes to`);
  }
  if (command.due !== undefined) {
    if (declared.kind !== 'commitment') {
      return reject('invalid', `only a commitment takes a due date, not ${declared.id}`);
    }
    if (declared.due !== true) {
      return reject('invalid', `the commitment ${declared.id} does not ask for a due date`);
    }
    if (!isCalendarDate(command.due)) {
      return reject('invalid', 'a due date is a calendar date in YYYY-MM-DD');
    }
  }
  if (command.review !== undefined) {
    if (declared.kind !== 'notes') {
      return reject('invalid', `only a note card takes a review date, not ${declared.id}`);
    }
    if (declared.review !== true) {
      return reject('invalid', `${declared.id} does not take a review date`);
    }
    const issue = reviewDateIssue(command.review, context.now);
    if (issue !== undefined) return reject('invalid', issue);
  }
  const driver = command.driver?.trim();
  if (command.driver !== undefined) {
    if (declared.kind !== 'notes') {
      return reject('invalid', `only a note card takes a driver line, not ${declared.id}`);
    }
    if (declared.driver !== true) {
      return reject('invalid', `${declared.id} does not take a driver line`);
    }
    if (driver === undefined || driver.length < 1 || driver.length > DRIVER_MAX) {
      return reject('invalid', `a driver line is 1 to ${DRIVER_MAX} characters`);
    }
  }
  let followUp: string | undefined;
  if (command.followUp !== undefined) {
    if (declared.kind !== 'notes' || declared.followUp === undefined) {
      return reject('invalid', `${declared.id} does not take a follow-up`);
    }
    const read = readFollowUp(command.followUp);
    if (!read.ok) return reject('invalid', read.detail);
    followUp = read.value;
  } else if (declared.kind === 'notes' && declared.followUp === 'required') {
    return reject('invalid', FOLLOW_UP_REQUIRED_DETAIL);
  }
  if (command.rule !== undefined) {
    if (declared.kind !== 'notes' || !(declared.rules ?? []).includes(command.rule)) {
      return reject('invalid', `${declared.id} does not take the ${command.rule} rule`);
    }
  }
  if (command.roomRule !== undefined) {
    if (declared.kind !== 'notes' || declared.roomRules !== true || declared.versioned !== true) {
      return reject('invalid', `${declared.id} does not take a room rule`);
    }
  }
  if (command.charter !== undefined) {
    if (declared.kind !== 'notes' || declared.charter !== true || declared.versioned !== true) {
      return reject('invalid', `${declared.id} does not take a charter field`);
    }
    const issue = charterIssue(state, command.charter);
    if (issue !== undefined) return reject('invalid', issue);
  }
  let retires: readonly { readonly boardId?: string; readonly noteId: string }[] | undefined;
  if (command.retires !== undefined) {
    if (declared.kind !== 'notes' || declared.retires !== true) {
      return reject('invalid', `${declared.id} does not take a retires list`);
    }
    const read = readRetires(command.retires);
    if (!read.ok) return reject('invalid', read.detail);
    retires = read.value;
  }
  let source: CardSource | undefined;
  if (command.source !== undefined) {
    if (declared.kind !== 'notes' || declared.sources === undefined) {
      return reject('invalid', `${declared.id} does not take a source`);
    }
    // A source is the author's (ADR 0074 §1, D4): an agent never names one for somebody else.
    if (sender.agent === true && forOwner !== from) {
      return reject('invalid', 'an agent never adds a source to somebody else’s card');
    }
    const read = readCardSource(command.source);
    if (!read.ok) return reject('invalid', read.detail);
    source = read.value;
  } else if (declared.kind === 'notes' && declared.sources === 'required') {
    return reject('invalid', SOURCE_REQUIRED_DETAIL);
  }
  const entries = command.list?.map((entry) => entry.trim()).filter((entry) => entry !== '');
  const text = command.text?.trim();
  if (text !== undefined && text.length > 2000) {
    return reject('invalid', 'a note is at most 2000 characters');
  }
  let value: string;
  // What this command itself wrote, for the room's content rules: never the entries already there.
  let written: readonly string[];
  if (entries !== undefined) {
    if (declared.kind !== 'list') {
      return reject('invalid', `the artifact ${declared.id} is not a list`);
    }
    if (entries.length === 0) return reject('empty-note', 'a list needs at least one entry');
    if (entries.some((entry) => entry.length > 2000)) {
      return reject('invalid', 'a list entry is at most 2000 characters');
    }
    // `list` adds: a group's list has several writers, and a member who sends their own entries
    // must not wipe everybody else's.
    value = JSON.stringify([...new Set([...heldEntries(state, declared.id, owner), ...entries])]);
    written = entries;
  } else {
    if (text === undefined || text === '') return reject('empty-note', 'a note needs some text');
    if (declared.kind === 'list') {
      const held = heldEntries(state, declared.id, owner);
      const replacing = command.entry === undefined ? -1 : held.indexOf(command.entry);
      value = JSON.stringify(
        replacing >= 0 ? held.with(replacing, text) : held.includes(text) ? held : [...held, text],
      );
    } else {
      value = text;
    }
    written = [text];
  }
  if (declared.slots !== undefined) {
    const slotIds = declared.slots.map((slot) => slot.id).join(', ');
    if (command.slot === undefined) {
      return reject('invalid', `a card on ${declared.id} must name its slot (slot: ${slotIds})`);
    }
    if (!declared.slots.some((slot) => slot.id === command.slot)) {
      return reject(
        'invalid',
        `${command.slot} is not a slot of ${declared.id} (slot: ${slotIds})`,
      );
    }
  } else if (command.slot !== undefined) {
    return reject('invalid', `the artifact ${declared.id} declares no slots`);
  }
  if (command.zone !== undefined) {
    if (declared.kind !== 'notes') {
      return reject('invalid', `only a note card takes a zone, not ${declared.id}`);
    }
    const zone = declared.zones?.find((candidate) => candidate.id === command.zone);
    if (zone === undefined) {
      const isSlot = declared.slots?.some((slot) => slot.id === command.zone) === true;
      return reject(
        'invalid',
        isSlot
          ? `${command.zone} is a slot of ${declared.id}, not a zone: name it as the card's slot`
          : `${command.zone} is not a zone of ${declared.id}`,
      );
    }
    if (zone.capacity !== undefined) {
      const occupants = state.artifacts.filter(
        (value) =>
          value.stepId === step.id &&
          value.artifactId === declared.id &&
          value.zone === zone.id &&
          value.deleted !== true &&
          shownOnMoverBoard(state, step, from, value),
      ).length;
      if (occupants >= zone.capacity) {
        return reject(
          'zone-full',
          `the ${zone.label ?? zone.id} zone is full (${occupants} of ${zone.capacity} cards on your board)`,
        );
      }
    }
  }
  if (declared.attachTo === undefined && command.attachedTo !== undefined) {
    const hanging = step.artifacts.find(
      (artifact) => artifact.kind === 'notes' && artifact.attachTo === declared.id,
    );
    return reject(
      'invalid',
      hanging === undefined
        ? `the artifact ${declared.id} does not hang on another artifact`
        : `the artifact ${declared.id} does not hang on another artifact; a card hung on ${declared.id} goes on ${hanging.id}`,
    );
  }
  if (command.broughtFrom !== undefined && declared.kind !== 'notes') {
    return reject('invalid', `only a note card can be brought up into ${declared.id}`);
  }
  const selfAttach = declared.kind === 'notes' && declared.attachTo === declared.id;
  // An answer hangs where the card it answers hangs: naming that card is enough.
  const answeredCard =
    command.replyTo === undefined || selfAttach
      ? undefined
      : liveNotes(state, step.id, declared.id).find((value) => value.noteId === command.replyTo);
  const hungOn = command.attachedTo ?? answeredCard?.attachedTo;
  // What is said about a card folded a moment ago goes to the card that took its words, as what
  // already hung on it did (ADR 0080). An amendment changes one proposal's own words, so it stays
  // refused and says where to look.
  const tookIt =
    declared.attachTo === undefined ||
    hungOn === undefined ||
    selfAttach ||
    amends(state, declared.id)
      ? undefined
      : foldedInto(state, step.id, declared.attachTo, hungOn);
  const attachedTo = tookIt?.noteId ?? hungOn;
  if (declared.attachTo !== undefined) {
    if (attachedTo === undefined) {
      // A self-attaching board takes roots too (ADR 0035 §4); another artifact's cards all hang.
      if (!selfAttach) {
        return reject(
          'invalid',
          `a note on ${declared.id} must name the card it hangs on: attachedTo is a card of ${declared.attachTo} (a reply also sets replyTo to the card it answers)`,
        );
      }
    } else {
      // Only a live card of this step can be hung on: a torn-off card is not a place to attach.
      const target = state.artifacts.some(
        (value) =>
          value.stepId === step.id &&
          value.artifactId === declared.attachTo &&
          value.noteId === attachedTo &&
          value.deleted !== true,
      );
      if (!target) {
        const sibling = state.artifacts.find(
          (value) =>
            value.stepId === step.id &&
            value.artifactId === declared.id &&
            value.noteId === attachedTo &&
            value.deleted !== true,
        );
        return reject(
          'unknown-note',
          sibling?.attachedTo !== undefined
            ? `${attachedTo} is a card of ${declared.id}, not ${declared.attachTo}: to answer it, set attachedTo ${sibling.attachedTo} and replyTo ${attachedTo}`
            : noLiveCard(state, step.id, declared.attachTo ?? '', attachedTo),
        );
      }
      // A participant-scoped chain is private to the person whose root it grows from: nobody
      // may attach into somebody else's chain (ADR 0035 D4/D6). Structure-agnostic: driven by
      // the declaration (`attachTo` itself, participant scope), never by a structure's id.
      if (selfAttach && declared.scope === 'participant') {
        const root = chainRootOf(liveNotes(state, step.id, declared.id), attachedTo);
        if (root !== undefined && root.owner !== from) {
          return reject('invalid', 'a card must hang on your own chain');
        }
      }
      if (selfAttach && declared.depth !== undefined) {
        const parentDepth = chainDepth(liveNotes(state, step.id, declared.id), attachedTo);
        if (parentDepth + 1 > declared.depth) {
          return reject('invalid', `this chain is already at its depth (${declared.depth})`);
        }
      }
    }
  }
  // The deal is fixed for the round: a new card on the routed artifact would reshuffle who
  // holds which card while members are already working on theirs.
  if (step.routing !== undefined && declared.id === step.routing.of) {
    return reject(
      'invalid',
      `the ${declared.id} cards are dealt for this round; no new ${declared.id} card until a step collects them`,
    );
  }
  if (
    step.routing?.action === 'build' &&
    declared.kind === 'notes' &&
    declared.attachTo === step.routing.of
  ) {
    const assigned = routedFor(state, step, from);
    if (assigned === null) return reject('invalid', 'no card is routed to you in this round');
    if (attachedTo !== assigned.noteId) {
      return reject(
        'invalid',
        `a note built in this round must hang on the card routed to you (${assigned.noteId})`,
      );
    }
  }
  let replyRoot: string | undefined;
  let answered: string | undefined;
  if (command.replyTo !== undefined) {
    const parent = liveNotes(state, step.id, declared.id).find(
      (value) => value.noteId === command.replyTo,
    );
    if (
      !parent ||
      ((parent.held === true || parent.withheld !== undefined) && parent.owner !== from)
    ) {
      return reject('unknown-note', noLiveCard(state, step.id, declared.id, command.replyTo));
    }
    // Stacks are one level deep: a reply to a reply stacks under the root card, and keeps the
    // card it answers, so a reader still sees whom it speaks to.
    replyRoot = parent.replyTo ?? parent.noteId;
    if (parent.replyTo !== undefined) answered = parent.noteId;
  }
  const reply = command.replyTo !== undefined;
  if (reply && repliesOffActive(state, step.id)) {
    return reject('room-rule', 'The room agreed to turn replies off for this step.');
  }
  let withheldBy: ActiveRoomRule | undefined;
  for (const ruleText of written) {
    const verdict = contentRuleVerdict(state, {
      text: ruleText,
      author: owner,
      ...(reply ? { reply: true } : {}),
    });
    if (verdict.verdict === 'refuse') return reject('room-rule', verdict.rule.text);
    if (verdict.verdict === 'withhold') {
      if (declared.kind !== 'notes') return reject('room-rule', verdict.rule.text);
      withheldBy = verdict.rule;
    }
  }
  const reflection = reply && activeRepliesMode(state) === 'reflect';
  const artifact: Artifact = {
    stepId: step.id,
    artifactId: declared.id,
    owner,
    scope: declared.scope,
    text: value,
    ...(attachedTo !== undefined ? { attachedTo } : {}),
    ...(tookIt !== undefined && hungOn !== undefined ? { attachedFrom: hungOn } : {}),
    ...(replyRoot !== undefined ? { replyTo: replyRoot } : {}),
    ...(answered !== undefined ? { answers: answered } : {}),
    ...(command.ink !== undefined ? { ink: command.ink } : {}),
    ...(command.due !== undefined ? { due: command.due } : {}),
    ...(command.review !== undefined ? { review: command.review } : {}),
    ...(driver !== undefined ? { driver } : {}),
    ...(followUp !== undefined ? { followUp } : {}),
    ...(command.rule !== undefined ? { rule: command.rule } : {}),
    ...(command.roomRule !== undefined ? { roomRule: command.roomRule } : {}),
    ...(command.charter !== undefined ? { charter: command.charter } : {}),
    ...(reflection ? { reflection: true as const } : {}),
    ...(retires !== undefined ? { retires } : {}),
    ...(source !== undefined ? { source } : {}),
    ...(declared.kind === 'notes' && declared.versioned === true ? { version: 1 } : {}),
    ...(command.slot !== undefined ? { slot: command.slot } : {}),
    ...(command.zone !== undefined ? { zone: command.zone } : {}),
    ...(command.broughtFrom !== undefined ? { broughtFrom: { ...command.broughtFrom } } : {}),
    // A note card is born with its identity; the id is deterministic (the host's next seq),
    // so every replica agrees on it without another round trip.
    ...(declared.kind === 'notes' ? { noteId: `n${state.seq + 1}` } : {}),
    // A card copied up from an earlier rung keeps the step it was born in.
    ...(command.broughtFrom !== undefined ? { bornStepId: command.broughtFrom.stepId } : {}),
    // A held artifact's value is written at once but stays private to its author until a
    // facilitator releases the artifact (see `release`). Omitted otherwise, so a value of an
    // ordinary artifact is exactly what it was before holding existed.
    ...heldFlag(state, step.id, declared, owner),
    ...externalFlag(state, owner),
    ...watcherFlag(state, owner),
    updatedAt: context.now,
  };
  return {
    ok: true,
    events: [
      { type: 'artifactPosted', artifact },
      ...(withheldBy !== undefined && artifact.noteId !== undefined
        ? [
            {
              type: 'noteWithheld' as const,
              artifactId: declared.id,
              noteId: artifact.noteId,
              withheld: { rule: withheldBy.id, at: context.now },
            },
          ]
        : []),
    ],
  };
}

/**
 * The sender's own card under (current step, artifact, noteId), or a refusal. Editing, moving
 * and tearing off are the author's gestures: there is no `forOwner`, so nobody can rewrite or
 * rearrange somebody else's card by naming it. `facilitator` widens the ownership check to a
 * sender who holds `facilitate`, for the one gesture a facilitator may apply to any card
 * (`colorNote`).
 */
export function ownCard(
  state: SessionState,
  from: string,
  artifactId: string,
  noteId: string,
  kinds: readonly ArtifactPlan['kind'][],
  facilitator = false,
):
  | { readonly ok: true; readonly artifact: Artifact; readonly step: StepPlan }
  | { readonly ok: false; readonly reason: RejectionReason; readonly detail: string } {
  const step = writeStep(state, from, artifactId);
  if (!step) return { ok: false, reason: 'no-session', detail: 'the session has not started' };
  const declared = step.artifacts.find((artifact) => artifact.id === artifactId);
  if (!declared || !kinds.includes(declared.kind)) {
    return {
      ok: false,
      reason: 'unknown-artifact',
      detail: `this step collects no ${kinds.join(' or ')} under ${artifactId}`,
    };
  }
  const sender = memberOf(state, from) as SessionMember;
  // Safety boundary (ADR 0073 §2): `agents-excluded` stays keyed on the agent flag.
  if (sender.agent && step.visibility === 'agents-excluded') {
    return {
      ok: false,
      reason: 'agents-excluded',
      detail: 'this step keeps its content away from agents',
    };
  }
  const refused = writerRefusal(state, step, declared, sender, from);
  if (refused) return refused;
  const artifact = state.artifacts.find(
    (value) =>
      value.stepId === step.id &&
      value.artifactId === artifactId &&
      value.noteId === noteId &&
      // A facilitator may edit or clear a statement they own as a role (`purpose`, `worst`),
      // even when the card reached this step carried from somebody else's earlier output; and
      // may recolour any note card (ADR 0041, amended).
      (value.owner === from ||
        declared.writer === 'facilitator' ||
        (facilitator && holds(sender, 'facilitate'))),
  );
  if (!artifact) {
    return {
      ok: false,
      reason: 'unknown-note',
      detail: state.artifacts.some(
        (value) =>
          value.stepId === step.id &&
          value.artifactId === artifactId &&
          value.noteId === noteId &&
          value.deleted !== true,
      )
        ? `${noteId} is not your card on ${artifactId}`
        : noLiveCard(state, step.id, artifactId, noteId),
    };
  }
  return { ok: true, artifact, step };
}

/** Edit one of the sender's own cards in place; identity, place and provenance stay. */
export function editNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'editNote' }>,
  context: CommandContext,
): CommandResult {
  const found = ownCard(state, from, command.artifactId, command.noteId, ['notes']);
  if (!found.ok) {
    const step = writeStep(state, from, command.artifactId);
    if (
      found.reason === 'unknown-artifact' &&
      step?.artifacts.some(
        (artifact) => artifact.id === command.artifactId && artifact.kind === 'commitment',
      ) === true
    ) {
      return reject(
        'invalid',
        `${command.artifactId} is a commitment: write it again with postNote on ${command.artifactId}, and the new text replaces yours`,
      );
    }
    return found;
  }
  const text = command.text.trim();
  if (text === '') return reject('empty-note', 'a note needs some text');
  if (text.length > 2000) return reject('invalid', 'a note is at most 2000 characters');
  const step = found.step;
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (command.review !== undefined) {
    if (declared?.review !== true) {
      return reject('invalid', `${command.artifactId} does not take a review date`);
    }
    if (command.review !== null) {
      const issue = reviewDateIssue(command.review, context.now);
      if (issue !== undefined) return reject('invalid', issue);
    }
  } else if (
    declared?.review === true &&
    found.artifact.review !== undefined &&
    reviewDateIssue(found.artifact.review, context.now) !== undefined
  ) {
    // An edit keeps the review date; one already past would be recorded as due, so the edit
    // names a new date (or clears it) in the same call.
    return reject(
      'invalid',
      `${reviewDateIssue(found.artifact.review, context.now)}; set a new review date (or null) with this edit`,
    );
  }
  if (command.driver !== undefined && command.driver !== null) {
    if (declared?.driver !== true) {
      return reject('invalid', `${command.artifactId} does not take a driver line`);
    }
    const driver = command.driver.trim();
    if (driver.length < 1 || driver.length > DRIVER_MAX) {
      return reject('invalid', `a driver line is 1 to ${DRIVER_MAX} characters`);
    }
  }
  let followUpEdit: string | undefined;
  if (command.followUp !== undefined) {
    if (declared?.kind !== 'notes' || declared.followUp === undefined) {
      return reject('invalid', `${command.artifactId} does not take a follow-up`);
    }
    if (command.followUp === null) {
      if (declared.followUp === 'required') return reject('invalid', FOLLOW_UP_REQUIRED_DETAIL);
    } else {
      const read = readFollowUp(command.followUp);
      if (!read.ok) return reject('invalid', read.detail);
      followUpEdit = read.value;
    }
  }
  if (command.rule !== undefined) {
    if (
      declared?.kind !== 'notes' ||
      (command.rule !== null && !(declared.rules ?? []).includes(command.rule))
    ) {
      return reject('invalid', `${command.artifactId} does not take the ${command.rule} rule`);
    }
  }
  if (command.roomRule !== undefined) {
    if (declared?.kind !== 'notes' || declared.roomRules !== true || declared.versioned !== true) {
      return reject('invalid', `${command.artifactId} does not take a room rule`);
    }
  }
  if (command.charter !== undefined) {
    if (declared?.kind !== 'notes' || declared.charter !== true || declared.versioned !== true) {
      return reject('invalid', `${command.artifactId} does not take a charter field`);
    }
    if (command.charter !== null) {
      const issue = charterIssue(state, command.charter);
      if (issue !== undefined) return reject('invalid', issue);
    }
  }
  let retires: readonly { readonly boardId?: string; readonly noteId: string }[] | undefined;
  if (command.retires !== undefined) {
    if (declared?.retires !== true) {
      return reject('invalid', `${command.artifactId} does not take a retires list`);
    }
    const read = readRetires(command.retires);
    if (!read.ok) return reject('invalid', read.detail);
    retires = read.value;
  }
  let source: CardSource | undefined;
  if (command.source !== undefined) {
    if (declared?.sources === undefined) {
      return reject('invalid', `${command.artifactId} does not take a source`);
    }
    // A source is the author's (ADR 0074 §1, D4): an agent never changes one on another's card.
    const sender = memberOf(state, from) as SessionMember;
    if (sender.agent === true && found.artifact.owner !== from) {
      return reject('invalid', 'an agent never changes the source of somebody else’s card');
    }
    if (command.source === null) {
      if (declared.sources === 'required') return reject('invalid', SOURCE_REQUIRED_DETAIL);
    } else {
      const read = readCardSource(command.source);
      if (!read.ok) return reject('invalid', read.detail);
      source = read.value;
    }
  }
  if (command.attachedTo !== undefined) {
    if (declared?.attachTo === undefined) {
      return reject(
        'invalid',
        `the artifact ${command.artifactId} does not hang on another artifact`,
      );
    }
    if (!liveCard(state, step.id, declared.attachTo, command.attachedTo)) {
      return reject('unknown-note', `no live card ${command.attachedTo} on ${declared.attachTo}`);
    }
    if (declared.attachTo === declared.id) {
      if (command.attachedTo === command.noteId) {
        return reject('invalid', 'a card cannot hang on itself');
      }
      const cards = liveNotes(state, step.id, declared.id);
      if (declared.scope === 'participant') {
        const root = chainRootOf(cards, command.attachedTo);
        if (root !== undefined && root.owner !== from) {
          return reject('invalid', 'a card must hang on your own chain');
        }
      }
      if (isDescendant(cards, command.noteId, command.attachedTo)) {
        return reject('invalid', 'a card cannot hang on one of its own descendants');
      }
      if (declared.depth !== undefined) {
        const newDepth = chainDepth(cards, command.attachedTo) + 1;
        const height = subtreeHeight(cards, command.noteId);
        if (newDepth + height - 1 > declared.depth) {
          return reject('invalid', `this chain is already at its depth (${declared.depth})`);
        }
      }
    }
    if (
      step.routing?.action === 'build' &&
      declared.kind === 'notes' &&
      declared.attachTo === step.routing.of
    ) {
      const assigned = routedFor(state, step, from);
      if (assigned === null) return reject('invalid', 'no card is routed to you in this round');
      if (command.attachedTo !== assigned.noteId) {
        return reject(
          'invalid',
          `a note built in this round must hang on the card routed to you (${assigned.noteId})`,
        );
      }
    }
  }
  const {
    review: previousReview,
    driver: previousDriver,
    followUp: previousFollowUp,
    rule: previousRule,
    roomRule: previousRoomRule,
    charter: previousCharter,
    retires: previousRetires,
    source: previousSource,
    ...base
  } = found.artifact;
  const nextSource = command.source === undefined ? previousSource : source;
  const review =
    command.review === undefined
      ? previousReview
      : command.review === null
        ? undefined
        : command.review;
  const driverRaw =
    command.driver === undefined
      ? previousDriver
      : command.driver === null
        ? undefined
        : command.driver.trim();
  const nextFollowUp = command.followUp === undefined ? previousFollowUp : followUpEdit;
  // People agree to who carries a proposal, so a new follow-up is a new version (ADR 0079 §1).
  const followUpChanged = nextFollowUp !== previousFollowUp;
  const nextRule =
    command.rule === undefined ? previousRule : command.rule === null ? undefined : command.rule;
  const nextRoomRule =
    command.roomRule === undefined
      ? previousRoomRule
      : command.roomRule === null
        ? undefined
        : command.roomRule;
  const nextCharter =
    command.charter === undefined
      ? previousCharter
      : command.charter === null
        ? undefined
        : command.charter;
  const nextRetires = command.retires === undefined ? previousRetires : retires;
  const retiresChanged =
    JSON.stringify(previousRetires ?? null) !== JSON.stringify(nextRetires ?? null);
  const ruleChanged = nextRule !== previousRule;
  const roomRuleChanged =
    JSON.stringify(previousRoomRule ?? null) !== JSON.stringify(nextRoomRule ?? null);
  const charterChanged =
    JSON.stringify(previousCharter ?? null) !== JSON.stringify(nextCharter ?? null);
  const verdict = contentRuleVerdict(state, {
    text,
    author: found.artifact.owner,
    exclude: {
      stepId: step.id,
      artifactId: command.artifactId,
      owner: found.artifact.owner,
      noteId: command.noteId,
    },
  });
  if (verdict.verdict === 'refuse') return reject('room-rule', verdict.rule.text);
  // An edit that changes the text, rule, follow-up or retires list of a versioned proposal
  // creates a new version (ADR 0049); its confirmation and every verdict on the old version
  // stop counting.
  const version =
    declared?.versioned === true
      ? proposalVersionOf(found.artifact) +
        (text === found.artifact.text &&
        !retiresChanged &&
        !followUpChanged &&
        !ruleChanged &&
        !roomRuleChanged &&
        !charterChanged
          ? 0
          : 1)
      : found.artifact.version;
  // A topic card's author edits their own topic: the edit is its own confirmation, so
  // only the room's votes on the new version are needed (ADR 0053).
  const topicConfirmed =
    declared?.topic === true && version !== undefined && version !== found.artifact.version
      ? { confirmedVersion: version }
      : {};
  const withheldNow = found.artifact.withheld;
  const events: Event[] = [
    {
      type: 'noteEdited',
      artifact: {
        ...base,
        text,
        ...(review !== undefined ? { review } : {}),
        ...(driverRaw !== undefined ? { driver: driverRaw } : {}),
        ...(nextFollowUp !== undefined ? { followUp: nextFollowUp } : {}),
        ...(nextRule !== undefined ? { rule: nextRule } : {}),
        ...(nextRoomRule !== undefined ? { roomRule: nextRoomRule } : {}),
        ...(nextCharter !== undefined ? { charter: nextCharter } : {}),
        ...(nextRetires !== undefined ? { retires: nextRetires } : {}),
        ...(nextSource !== undefined ? { source: nextSource } : {}),
        ...(version !== undefined ? { version } : {}),
        ...topicConfirmed,
        ...(command.attachedTo !== undefined ? { attachedTo: command.attachedTo } : {}),
        updatedAt: context.now,
      },
    },
  ];
  if (verdict.verdict === 'withhold') {
    const ruleId = verdict.rule.id;
    if (
      withheldNow === undefined ||
      withheldNow.rule !== ruleId ||
      withheldNow.need !== undefined
    ) {
      events.push({
        type: 'noteWithheld',
        artifactId: command.artifactId,
        noteId: command.noteId,
        withheld: { rule: ruleId, at: context.now },
      });
    }
  } else if (withheldNow !== undefined) {
    events.push({
      type: 'noteReturned',
      artifactId: command.artifactId,
      noteId: command.noteId,
      by: from,
    });
  }
  return { ok: true, events };
}

/**
 * Recolour a note card (`notes`, ADR 0041). Its author or any facilitator may recolour it. `ink`
 * is a palette index 0–5, or `null` to return the card to its author's own ink. Identity, text,
 * place and provenance stay; the event carries the whole card, so undo is another `colorNote`
 * with the previous ink.
 */
export function colorNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'colorNote' }>,
  context: CommandContext,
): CommandResult {
  const found = ownCard(state, from, command.artifactId, command.noteId, ['notes'], true);
  if (!found.ok) return found;
  if (
    command.ink !== null &&
    (!Number.isInteger(command.ink) || command.ink < 0 || command.ink > 5)
  ) {
    return reject('invalid', 'an ink is a whole number from 0 to 5');
  }
  if (command.ink === null) {
    const { ink: _ink, ...rest } = found.artifact;
    return {
      ok: true,
      events: [{ type: 'noteColored', artifact: { ...rest, updatedAt: context.now } }],
    };
  }
  return {
    ok: true,
    events: [
      {
        type: 'noteColored',
        artifact: { ...found.artifact, ink: command.ink, updatedAt: context.now },
      },
    ],
  };
}

/**
 * Whether `value` sits on `from`'s board for zone capacity (ADR 0044): a held card is visible
 * only to its author, and a step that is not shared with the whole room (`visibility` other
 * than `all`) shows the mover only their own and their group's cards. Inside a cohort span
 * the mover's group is their open node; otherwise it is the step's seated group.
 */
function shownOnMoverBoard(
  state: SessionState,
  step: StepPlan,
  from: string,
  value: Artifact,
): boolean {
  if (value.held === true && value.owner !== from) return false;
  if (step.visibility === 'all') return true;
  const sender = memberOf(state, from);
  // Safety boundary (ADR 0073 §2): an agent in a people room reads only its own group-visible
  // cards; in an agent assembly agents are the members and group visibility applies normally.
  if (state.assembly !== 'agents' && sender?.agent === true) return value.owner === from;
  if (value.owner === from) return true;
  const group =
    (state.cohorts !== null ? openNodeOf(state.cohorts, from) : undefined) ?? groupOf(state, from);
  if (group === undefined) return false;
  return value.owner === group.id || group.members.includes(value.owner);
}

/**
 * Why moving `card` into `zone` would turn a bundle into a fragment or the other way round
 * (ADR 0074 §2), or undefined. A links artifact of the step that names a `wholes` zone of the
 * card's artifact keeps a whole with parts in that zone, and a part of a whole out of it.
 */
function bundleMoveRefusal(
  state: SessionState,
  step: StepPlan,
  card: Artifact,
  zone: string,
): string | undefined {
  if (card.noteId === undefined || card.zone === zone) return undefined;
  for (const links of step.artifacts) {
    if (
      links.kind !== 'links' ||
      links.wholes === undefined ||
      links.between !== card.artifactId ||
      (card.zone !== links.wholes && zone !== links.wholes)
    ) {
      continue;
    }
    for (const value of state.artifacts) {
      if (value.stepId !== step.id || value.artifactId !== links.id || value.deleted === true) {
        continue;
      }
      const link = JSON.parse(value.text) as { from: string; to: string; relation: string };
      if (link.relation !== 'part-of') continue;
      if (card.zone === links.wholes && link.to === card.noteId) {
        return 'this bundle has parts: unlink its parts first';
      }
      if (zone === links.wholes && link.from === card.noteId) {
        return 'this card is part of a bundle: unlink it from its bundles first';
      }
    }
  }
  return undefined;
}

/**
 * Move one of the sender's own cards (ADR 0040 §7): a position (fractions of the board, 0–1),
 * a zone its artifact declares, or both. A position-only move keeps the stored zone; a
 * zone-only move leaves `pos` unchanged; a zone the artifact does not declare is refused.
 * Zone capacity counts the cards on the mover's board (ADR 0044).
 */
export function moveNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'moveNote' }>,
  context: CommandContext,
): CommandResult {
  const found = ownCard(state, from, command.artifactId, command.noteId, ['notes']);
  if (!found.ok) return found;
  const hasX = command.x !== undefined;
  const hasY = command.y !== undefined;
  if (hasX !== hasY) {
    return reject('invalid', 'a card position needs both x and y');
  }
  const hasPosition = hasX && hasY;
  const hasZone = command.zone !== undefined;
  if (!hasPosition && !hasZone) {
    return reject('invalid', 'a move needs a position or a zone');
  }
  if (hasPosition) {
    const { x, y } = command;
    if (
      x === undefined ||
      y === undefined ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      x < 0 ||
      x > 1 ||
      y < 0 ||
      y > 1
    ) {
      return reject('invalid', 'a card position is a fraction of the board, 0 to 1');
    }
  }
  if (hasZone) {
    const declared = found.step.artifacts.find((artifact) => artifact.id === command.artifactId);
    const zone = declared?.zones?.find((candidate) => candidate.id === command.zone);
    if (!zone) {
      return reject('invalid', `${command.zone} is not a zone of ${command.artifactId}`);
    }
    const bundled = bundleMoveRefusal(state, found.step, found.artifact, zone.id);
    if (bundled !== undefined) return reject('invalid', bundled);
    if (zone.capacity !== undefined && found.artifact.zone !== zone.id) {
      const occupants = state.artifacts.filter(
        (value) =>
          value.stepId === found.step.id &&
          value.artifactId === command.artifactId &&
          value.zone === zone.id &&
          value.noteId !== found.artifact.noteId &&
          shownOnMoverBoard(state, found.step, from, value),
      ).length;
      if (occupants >= zone.capacity) {
        return reject(
          'zone-full',
          `the ${zone.label ?? zone.id} zone is full (${occupants} of ${zone.capacity} cards on your board)`,
        );
      }
    }
  }
  return {
    ok: true,
    events: [
      {
        type: 'noteMoved',
        artifact: {
          ...found.artifact,
          ...(hasPosition && command.x !== undefined && command.y !== undefined
            ? { pos: { x: command.x, y: command.y } }
            : {}),
          ...(command.zone !== undefined ? { zone: command.zone } : {}),
          updatedAt: context.now,
        },
      },
    ],
  };
}
