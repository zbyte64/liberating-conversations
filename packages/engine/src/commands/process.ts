/**
 * Process changes (ADR 0054): proposing, answering, withdrawing and applying a change to the room's process.
 */
import { isDidKey } from '@libcon/protocol';
import { remapGroupOwners, stepIdsOf } from './artifacts.js';
import { closeAllCohortNodesEvents, spanLastStep } from './cohort.js';
import { frameRuleFrom } from './frame.js';
import { applyEvents, gateClosedEvents, gateOpenEvents } from './gates.js';
import { seatStep } from './groups.js';
import { rotationAtStart } from './rotation.js';
import { type CommandContext, currentStep, currentStructure, reject } from './shared.js';
import {
  boardNotes,
  changeNext,
  finishStructure,
  runningRound,
  sameAsSeatLeaveRefusal,
  transitionFromStep,
} from './string-flow.js';
import { entryStepDurationMs, runningTimer } from './timers.js';
import { isAssemblyMember } from '../assembly.js';
import { carryArtifacts } from '../carry.js';
import { consentEligiblePeers, isConsentEligible } from '../consent.js';
import { recordAgreedDecision } from '../ledger.js';
import type {
  Command,
  CommandResult,
  Event,
  ProcessChange,
  SessionState,
  SuspensionRecord,
} from '../model.js';
import {
  activeProcessChangesOf,
  processChangeNameOf,
  processChangeScopeMatches,
  processChangeTallyOf,
} from '../process.js';
import {
  activeRemovalOfMemberAt,
  activeSuspensionsOf,
  addYearToDate,
  isRemovalChangeKind,
  removalChangeNeedsHearing,
  removalHearingHoursOf,
  removalHearingSatisfied,
  removalReviewDateValid,
  removalTargetOf,
  utcDateAt,
} from '../removal.js';
import { isRoleCandidate, spotlightOfStep } from '../roles.js';
import { extendedRotation } from './rotation.js';
import { memberOf } from '../state/index.js';

// ------------------------------------------------------------------ process changes (ADR 0054)

/** Propose a process change for the room's consent; any member or agent may ask. */
export function proposeProcessChange(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'proposeProcessChange' }>,
  context: CommandContext,
): CommandResult {
  if (state.stopped) return reject('invalid', 'the session is over');
  const kind = command.kind;
  if (
    kind !== 'extend' &&
    kind !== 'skip' &&
    kind !== 'repeat' &&
    kind !== 'next-structure' &&
    kind !== 'other' &&
    kind !== 'frame-rule' &&
    kind !== 'replies-off' &&
    kind !== 'return-note' &&
    kind !== 'rebind-seat' &&
    !isRemovalChangeKind(kind)
  ) {
    return reject(
      'invalid',
      'a process change is extend, skip, repeat, next-structure, frame-rule, replies-off, return-note, other, remove-member, renew-removal, lift-removal or rebind-seat',
    );
  }
  // Removal changes (ADR 0065): only a human may propose one, directly or by relay, and they
  // are room-scoped questions about a member rather than the running step.
  if (isRemovalChangeKind(kind) || kind === 'rebind-seat') {
    const proposer = memberOf(state, from);
    // Participation (ADR 0073 §2): removal is a consent rule, so the proposer is an eligible
    // deciding member (agents in an assembly, people otherwise); a watcher cannot propose.
    if (proposer === undefined || !isConsentEligible(state, proposer)) {
      return reject('invalid', 'only an eligible member may propose a removal change');
    }
    const member = command.member;
    if (member === undefined || member.trim() === '') {
      return reject('invalid', 'a removal change needs a member');
    }
    const stringIndex = state.stringIndex ?? 0;
    const structureId = state.current?.structureId ?? state.summary?.structureId ?? '';
    const targetName =
      memberOf(state, member)?.name ??
      activeSuspensionsOf(state).find((record) => record.member === member)?.name ??
      [...(state.removals ?? [])].reverse().find((record) => record.member === member)?.name;
    const base = {
      id: `proc-${state.seq + 1}`,
      by: from,
      at: context.now,
      where: 'room' as const,
      stringIndex,
      structureId,
      member,
      ...(targetName !== undefined ? { memberName: targetName } : {}),
      status: 'open' as const,
      answers: [],
      ...(context.relayedBy !== undefined ? { relayedBy: context.relayedBy } : {}),
    };
    if (kind === 'rebind-seat') {
      const target = removalTargetOf(state, { member });
      if (target === undefined) {
        return reject('unknown-peer', `${member} is not a member of this room`);
      }
      if (!isDidKey(command.key)) {
        return reject('invalid', 'rebind-seat needs a new Ed25519 did:key');
      }
      if (target.key === command.key) {
        return reject('invalid', 'that is already the member’s key');
      }
      if (state.roster.some((entry) => entry.peer !== member && entry.key === command.key)) {
        return reject('invalid', 'that key already belongs to another member');
      }
      return {
        ok: true,
        events: [
          {
            type: 'processProposed',
            change: {
              ...base,
              kind: 'rebind-seat',
              key: command.key,
            },
          },
        ],
      };
    }
    if (kind === 'remove-member') {
      const onRoster = memberOf(state, member);
      const suspended = activeSuspensionsOf(state).find((record) => record.member === member);
      if (onRoster !== undefined) {
        // Participation (ADR 0073 §2): the member concerned is a deciding member of the room.
        if (!isRoleCandidate(state, member)) {
          return reject('invalid', 'the member concerned must be a deciding member in the room');
        }
      } else if (suspended === undefined) {
        return reject('unknown-peer', `${member} is not a human member or suspended`);
      }
      const text = command.text?.trim() ?? '';
      if (text === '' || text.length > 600) {
        return reject('invalid', 'a removal needs 1 to 600 characters of text');
      }
      if (
        command.repair !== 'declined' &&
        command.repair !== 'held' &&
        command.repair !== 'not-offered'
      ) {
        return reject('invalid', 'repair is declined, held or not-offered');
      }
      if (command.review === undefined || !removalReviewDateValid(command.review, context.now)) {
        return reject(
          'invalid',
          'review must be a UTC date after today and no more than a year away',
        );
      }
      return {
        ok: true,
        events: [
          {
            type: 'processProposed',
            change: {
              ...base,
              kind,
              text,
              repair: command.repair,
              review: command.review,
              hearingHours: removalHearingHoursOf(state),
            },
          },
        ],
      };
    }
    if (kind === 'renew-removal') {
      const active = activeRemovalOfMemberAt(state, member, context.now);
      if (active === undefined) {
        return reject('invalid', `there is no active removal of ${member}`);
      }
      if (command.review === undefined || !removalReviewDateValid(command.review, context.now)) {
        return reject(
          'invalid',
          'review must be a UTC date after today and no more than a year away',
        );
      }
      const text = command.text?.trim();
      return {
        ok: true,
        events: [
          {
            type: 'processProposed',
            change: {
              ...base,
              kind,
              review: command.review,
              hearingHours: removalHearingHoursOf(state),
              ...(text !== undefined && text !== '' ? { text } : {}),
            },
          },
        ],
      };
    }
    // `lift-removal`: same eligibility, no hearing window; it ends the removal early.
    const active = activeRemovalOfMemberAt(state, member, context.now);
    if (active === undefined) {
      return reject('invalid', `there is no active removal of ${member}`);
    }
    return {
      ok: true,
      events: [{ type: 'processProposed', change: { ...base, kind: 'lift-removal' } }],
    };
  }
  let where: 'step' | 'summary';
  if (kind === 'frame-rule') {
    if (!state.frame || state.frame.status !== 'agreed') {
      return reject('invalid', 'a frame-rule change is proposed after the frame is agreed');
    }
    if (state.current === null && state.summary === null) {
      return reject('invalid', 'no step or summary is running');
    }
    where = state.summary !== null ? 'summary' : 'step';
  } else if (kind === 'next-structure') {
    if (state.current !== null || state.summary === null) {
      return reject('invalid', 'a next-structure change is proposed on the summary screen');
    }
    if (state.summary.last) {
      return reject('invalid', 'the closing summary has no next structure to change');
    }
    if (command.entry === undefined) {
      return reject('invalid', 'a next-structure change needs an entry');
    }
    const checked = changeNext(state, {
      type: 'changeNext',
      entry: command.entry,
      ...(command.structure !== undefined ? { structure: command.structure } : {}),
      ...(command.following !== undefined ? { following: command.following } : {}),
    });
    if (!checked.ok) return checked;
    where = 'summary';
  } else if (kind === 'other') {
    if (state.current === null && state.summary === null) {
      return reject('no-session', 'the session has not started');
    }
    const text = command.text?.trim() ?? '';
    if (text === '' || text.length > 600) {
      return reject('invalid', 'other needs 1 to 600 characters of text');
    }
    where = state.summary !== null ? 'summary' : 'step';
  } else if (kind === 'return-note') {
    if (state.current === null && state.summary === null) {
      return reject('no-session', 'the session has not started');
    }
    if (state.summary?.last) {
      return reject('invalid', 'the closing summary has no step to change');
    }
    const noteId = command.noteId?.trim() ?? '';
    if (noteId === '') return reject('invalid', 'return-note needs a noteId');
    const card = state.artifacts.find((value) => value.noteId === noteId && value.deleted !== true);
    if (card === undefined) return reject('unknown-note', `no live card ${noteId}`);
    if (card.withheld === undefined) {
      return reject('invalid', `${noteId} is not withheld`);
    }
    where = state.summary !== null ? 'summary' : 'step';
  } else if (kind === 'replies-off') {
    if (state.current === null || state.summary !== null) {
      return reject('invalid', 'replies-off needs a running step');
    }
    where = 'step';
  } else {
    if (state.current === null || state.summary !== null) {
      return reject('invalid', 'a process change about the current step needs a running step');
    }
    const step = currentStep(state);
    if (!step) return reject('invalid', 'the current step is gone');
    if (kind === 'extend') {
      if (
        !Number.isInteger(command.minutes) ||
        (command.minutes ?? 0) < 1 ||
        (command.minutes ?? 0) > 60
      ) {
        return reject('invalid', 'extend needs a whole number of minutes from 1 to 60');
      }
      if (step.tempo?.kind === 'async' || step.tempo?.kind === 'cohort') {
        return reject('invalid', 'this step has no step timer to extend');
      }
      if (step.timer?.extendable === false) {
        return reject('invalid', 'this step does not allow extending');
      }
      if (!state.timer) return reject('invalid', 'this step has no timer to extend');
    } else if (kind === 'repeat' && state.cohorts !== null) {
      return reject('invalid', 'repeating a step is not available inside a cohort span');
    }
    where = 'step';
  }
  const stringIndex = state.stringIndex ?? 0;
  const structureId =
    where === 'summary' ? (state.summary?.structureId ?? '') : (state.current?.structureId ?? '');
  const step = where === 'step' ? currentStep(state) : undefined;
  const text = command.text?.trim();
  let frameRule: 'lazy-consent' | null | undefined;
  if (kind === 'frame-rule') {
    const parsed = frameRuleFrom(command);
    if (!parsed.ok) return parsed;
    frameRule = parsed.rule === null ? null : 'lazy-consent';
    if (frameRule === null && state.frame?.lazyConsent === undefined) {
      return reject('invalid', 'there is no lazy-consent clause to drop');
    }
  }
  const scope = kind === 'frame-rule' ? command.scope?.trim() : undefined;
  const change: ProcessChange = {
    id: `proc-${state.seq + 1}`,
    by: from,
    at: context.now,
    kind,
    where,
    stringIndex,
    structureId,
    ...(step !== undefined
      ? {
          stepId: step.id,
          stepIndex: state.current?.stepIndex ?? 0,
          round: runningRound(state),
        }
      : {}),
    ...(kind === 'extend' && command.minutes !== undefined ? { minutes: command.minutes } : {}),
    ...(kind === 'other' && text !== undefined ? { text } : {}),
    ...(kind === 'frame-rule'
      ? {
          rule: frameRule ?? null,
          ...(text !== undefined && text !== '' ? { text } : {}),
          ...(scope !== undefined && scope !== '' ? { scope } : {}),
        }
      : {}),
    ...(kind === 'next-structure' && command.entry !== undefined ? { entry: command.entry } : {}),
    ...(kind === 'next-structure' && command.structure !== undefined
      ? { structure: command.structure }
      : {}),
    ...(kind === 'next-structure' && command.following !== undefined
      ? { following: command.following }
      : {}),
    ...(kind === 'return-note' && command.noteId !== undefined
      ? { noteId: command.noteId.trim() }
      : {}),
    status: 'open',
    answers: [],
  };
  // Narrowing or dropping a silence-counts rule protects people and applies at once, without
  // consent (ADR 0058 §4); adding or widening one waits for every eligible human.
  if (kind === 'frame-rule' && frameRule === null) {
    return {
      ok: true,
      events: [
        { type: 'processProposed', change },
        {
          type: 'processApplied',
          changeId: change.id,
          at: context.now,
          agreedBy: [],
          appliedBy: 'protects-members',
        },
        { type: 'frameRuleSet', rule: null, at: context.now },
      ],
    };
  }
  return { ok: true, events: [{ type: 'processProposed', change }] };
}

/**
 * Answer an open process change (agree / not yet / object; null clears). Only eligible human
 * members answer, never agents. When every eligible human agrees, the engine records the
 * room's agreement and applies the structured change (or records `other` without applying it).
 */
export function answerProcessChange(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'answerProcessChange' }>,
  context: CommandContext,
): CommandResult {
  const change = state.processChanges?.find((candidate) => candidate.id === command.changeId);
  if (!change) return reject('unknown-proposal', `no process change ${command.changeId}`);
  if (change.status !== 'open') return reject('invalid', 'this process change is no longer open');
  if (!processChangeScopeMatches(state, change)) {
    return reject('stale-step', 'the room has moved on from that step');
  }
  const sender = memberOf(state, from);
  // Participation (ADR 0073 §2): process-change consent follows the predicate.
  if (sender === undefined || !isAssemblyMember(state, sender)) {
    return reject('invalid', 'only a deciding member answers a process change');
  }
  if (!consentEligiblePeers(state).includes(from)) {
    return reject('invalid', 'only an eligible member can answer a process change');
  }
  if (
    (isRemovalChangeKind(change.kind) || change.kind === 'rebind-seat') &&
    change.member === from
  ) {
    return reject('invalid', 'the person concerned does not answer their own removal change');
  }
  if (
    command.option !== null &&
    command.option !== 'agree' &&
    command.option !== 'not-yet' &&
    command.option !== 'object'
  ) {
    return reject('invalid', 'a process answer is agree, not-yet or object');
  }
  const answered: Event = {
    type: 'processAnswered',
    changeId: change.id,
    peer: from,
    option: command.option,
    at: context.now,
  };
  // An objection to a kick-opened removal lifts the suspension at once (ADR 0065 §3).
  const suspension =
    command.option === 'object' && change.kind === 'remove-member'
      ? activeSuspensionsOf(state).find((record) => record.changeId === change.id)
      : undefined;
  const lift: Event[] =
    suspension === undefined
      ? []
      : [
          {
            type: 'suspensionLifted',
            member: suspension.member,
            name: suspension.name,
            changeId: change.id,
            reason: 'objected',
            at: context.now,
          },
        ];
  const after = applyEvents(state, [answered, ...lift], context.now);
  const updated = after.processChanges?.find((candidate) => candidate.id === change.id) ?? change;
  return { ok: true, events: [answered, ...lift, ...processAgreedEvents(after, updated, context)] };
}

/**
 * The events an agreed change produces: processApplied and its effect, or processBlocked when
 * the effect cannot run yet (the answer is kept and the change stays open).
 */
function processAgreedEvents(
  state: SessionState,
  change: ProcessChange,
  context: CommandContext,
): readonly Event[] {
  if (change.status !== 'open') return [];
  const tally = processChangeTallyOf(state, change);
  if (tally.status !== 'agreed') return [];
  // A removal waits until the person concerned has responded or the hearing window has passed
  // (ADR 0065 §1). The state host's tick evaluates an elapsed window, so an agreed change just
  // stays open until then.
  if (removalChangeNeedsHearing(change) && !removalHearingSatisfied(change, context.now)) {
    return [];
  }
  const applied: Event = {
    type: 'processApplied',
    changeId: change.id,
    at: context.now,
    agreedBy: [...tally.agree],
  };
  const withApplied = applyEvents(state, [applied], context.now);
  const effect = processEffectEvents(withApplied, change, context);
  if (!effect.ok) {
    return [
      {
        type: 'processBlocked',
        changeId: change.id,
        reason: effect.reason,
        detail: effect.detail,
        at: context.now,
      },
    ];
  }
  return [applied, ...effect.events];
}

/** Withdraw one's own open process change; objections or not-yet keep the plan anyway. */
export function withdrawProcessChange(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'withdrawProcessChange' }>,
  context: CommandContext,
): CommandResult {
  const change = state.processChanges?.find((candidate) => candidate.id === command.changeId);
  if (!change) return reject('unknown-proposal', `no process change ${command.changeId}`);
  if (change.by !== from) {
    return reject('not-owner', 'only the proposer may withdraw a process change');
  }
  if (change.status !== 'open') return reject('invalid', 'this process change is no longer open');
  if (!processChangeScopeMatches(state, change)) {
    return reject('stale-step', 'the room has moved on from that step');
  }
  const suspension =
    change.kind === 'remove-member'
      ? activeSuspensionsOf(state).find((record) => record.changeId === change.id)
      : undefined;
  const lift: Event[] =
    suspension === undefined
      ? []
      : [
          {
            type: 'suspensionLifted',
            member: suspension.member,
            name: suspension.name,
            changeId: change.id,
            reason: 'withdrawn',
            at: context.now,
          },
        ];
  return {
    ok: true,
    events: [{ type: 'processWithdrawn', changeId: change.id, at: context.now }, ...lift],
  };
}

/**
 * The person concerned answers a removal change in their own words (1–2000 characters,
 * editable while the change is open; ADR 0065 §1). Their response satisfies the hearing
 * window; once every eligible human has agreed, the change applies in the same command.
 */
export function respondToRemoval(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'respondToRemoval' }>,
  context: CommandContext,
): CommandResult {
  if (state.stopped) return reject('invalid', 'the session is over');
  const change = state.processChanges?.find((candidate) => candidate.id === command.changeId);
  if (!change) return reject('unknown-proposal', `no process change ${command.changeId}`);
  if (change.status !== 'open') return reject('invalid', 'this process change is no longer open');
  if (!processChangeScopeMatches(state, change)) {
    return reject('stale-step', 'the room has moved on from that step');
  }
  if (!isRemovalChangeKind(change.kind) || !removalChangeNeedsHearing(change)) {
    return reject('invalid', 'only a removal with a hearing takes a response');
  }
  if (change.member !== from) {
    return reject('not-owner', 'only the person concerned may respond to their removal');
  }
  const text = command.text.trim();
  if (text === '' || text.length > 2000) {
    return reject('invalid', 'a response is 1 to 2000 characters');
  }
  const responded: Event = {
    type: 'removalResponded',
    changeId: change.id,
    peer: from,
    text,
    at: context.now,
  };
  const after = applyEvents(state, [responded], context.now);
  const updated = after.processChanges?.find((candidate) => candidate.id === change.id) ?? change;
  return { ok: true, events: [responded, ...processAgreedEvents(after, updated, context)] };
}

/**
 * The state host's tick half for removal hearings (ADR 0065 §1): when an agreed removal
 * change's hearing window has passed without a response, apply it like any other agreement.
 */
export function tickRemovalHearings(
  state: SessionState,
  context: { readonly now: number },
): readonly Event[] {
  let current = state;
  const events: Event[] = [];
  for (const change of activeProcessChangesOf(current)) {
    if (!removalChangeNeedsHearing(change)) continue;
    if (!removalHearingSatisfied(change, context.now)) continue;
    if (processChangeTallyOf(current, change).status !== 'agreed') continue;
    // The window has now passed: the effect applies as on any agreed change.
    const applied = processAgreedEvents(current, change, { now: context.now });
    if (applied.length === 0) continue;
    if (
      applied.length === 1 &&
      applied[0]?.type === 'processBlocked' &&
      change.blocked?.reason === applied[0].reason &&
      change.blocked.detail === applied[0].detail
    ) {
      continue;
    }
    events.push(...applied);
    current = applied.reduce((next, event) => applyEvents(next, [event], context.now), current);
  }
  return events;
}

/**
 * The events a kick opens where the room removes by consent (ADR 0065 §3): a suspension of
 * the member and a `remove-member` change proposed by the kicker, with repair not offered and
 * a review date one year away. Returns the events in order (memberSuspended, processProposed).
 */
export function kickSuspensionEvents(
  state: SessionState,
  kicker: string,
  target: {
    readonly peer: string;
    readonly name: string;
    readonly seat?: string;
    readonly key?: string;
  },
  context: CommandContext,
): Event[] {
  const changeId = `proc-${state.seq + 3}`;
  const suspension: SuspensionRecord = {
    member: target.peer,
    name: target.name,
    ...(target.seat !== undefined ? { seat: target.seat } : {}),
    ...(target.key !== undefined ? { key: target.key } : {}),
    changeId,
    at: context.now,
  };
  const text = 'Kicked by the host; the group decides whether the removal stands.';
  const change: ProcessChange = {
    id: changeId,
    by: kicker,
    at: context.now,
    kind: 'remove-member',
    where: 'room',
    stringIndex: state.stringIndex ?? 0,
    structureId: state.current?.structureId ?? state.summary?.structureId ?? '',
    member: target.peer,
    memberName: target.name,
    text,
    repair: 'not-offered',
    review: addYearToDate(utcDateAt(context.now)),
    hearingHours: removalHearingHoursOf(state),
    status: 'open',
    answers: [],
  };
  return [
    { type: 'memberSuspended', suspension },
    { type: 'processProposed', change },
  ];
}

/** Commands that can change who is eligible to answer a process change. */
const PROCESS_RETALLY_COMMANDS: Readonly<Partial<Record<Command['type'], true>>> = {
  admit: true,
  inviteMember: true,
  inviteGuest: true,
  grant: true,
  revoke: true,
  kick: true,
};

/**
 * Re-tally open process changes after a roster or capability change and apply any that are
 * now agreed in the same command, so an "agreed but open" change is unreachable. An objection
 * cast while its owner was eligible keeps blocking (processChangeTallyOf), so removing an
 * objector does not complete agreement.
 */
export function settleProcessChangesAfterRosterChange(
  state: SessionState,
  type: Command['type'],
  result: CommandResult,
  context: CommandContext,
): CommandResult {
  if (!result.ok || PROCESS_RETALLY_COMMANDS[type] !== true) return result;
  let current = applyEvents(state, result.events, context.now);
  const events: Event[] = [...result.events];
  for (const candidate of activeProcessChangesOf(current)) {
    const change = current.processChanges?.find((entry) => entry.id === candidate.id);
    if (
      change === undefined ||
      change.status !== 'open' ||
      !processChangeScopeMatches(current, change) ||
      processChangeTallyOf(current, change).status !== 'agreed'
    ) {
      continue;
    }
    const next = processAgreedEvents(current, change, context);
    if (next.length === 0) continue;
    if (
      next.length === 1 &&
      next[0]?.type === 'processBlocked' &&
      change.blocked?.reason === next[0].reason &&
      change.blocked.detail === next[0].detail
    ) {
      continue;
    }
    events.push(...next);
    current = applyEvents(current, next, context.now);
  }
  return events.length === result.events.length ? result : { ok: true, events };
}

/** The engine events a structured process change produces once the room agrees to it. */
function processEffectEvents(
  state: SessionState,
  change: ProcessChange,
  context: CommandContext,
): CommandResult {
  switch (change.kind) {
    case 'other':
      return { ok: true, events: [] };
    case 'replies-off': {
      if (!state.current || state.summary) {
        return reject('stale-step', 'the room has moved on from that step');
      }
      const step = currentStep(state);
      if (!step) return reject('stale-step', 'the current step is gone');
      return {
        ok: true,
        events: [{ type: 'repliesDisabled', stepId: step.id, at: context.now }],
      };
    }
    case 'return-note': {
      const noteId = change.noteId ?? '';
      const card = state.artifacts.find(
        (value) => value.noteId === noteId && value.deleted !== true,
      );
      if (card === undefined || card.withheld === undefined) {
        // The card already returned (its author edited it or flags withdrew), so the
        // agreement is already satisfied.
        return { ok: true, events: [] };
      }
      return {
        ok: true,
        events: [
          {
            type: 'noteReturned',
            artifactId: card.artifactId,
            noteId,
            by: change.by,
          },
          {
            type: 'noteFlagsCleared',
            artifactId: card.artifactId,
            noteId,
            at: context.now,
          },
        ],
      };
    }
    case 'extend': {
      const minutes = change.minutes ?? 0;
      const byMs = minutes * 60_000;
      if (!state.current || state.summary) {
        return reject('stale-step', 'the room has moved on from that step');
      }
      const timer = state.timer;
      if (timer !== null) {
        if (timer.endsAt !== undefined) {
          const endsAt = Math.max(context.now, Math.max(context.now, timer.endsAt) + byMs);
          return {
            ok: true,
            events: [
              {
                type: 'timerChanged',
                timer: {
                  round: timer.round,
                  rounds: timer.rounds,
                  durationMs: timer.durationMs,
                  endsAt,
                },
              },
            ],
          };
        }
        const remainingMs = Math.max(0, (timer.remainingMs ?? timer.durationMs) + byMs);
        return {
          ok: true,
          events: [
            {
              type: 'timerChanged',
              timer: {
                round: timer.round,
                rounds: timer.rounds,
                durationMs: timer.durationMs,
                remainingMs,
              },
            },
          ],
        };
      }
      const step = currentStep(state);
      if (!step || step.tempo?.kind === 'async' || step.tempo?.kind === 'cohort') {
        return reject('no-timer', 'this step has no timer to extend');
      }
      const entry = state.string.steps[state.stringIndex ?? 0];
      const structure = currentStructure(state);
      const durationMs = entryStepDurationMs(entry, structure, step) + byMs;
      return {
        ok: true,
        events: [
          {
            type: 'timerChanged',
            timer: {
              round: runningRound(state),
              rounds: step.rounds,
              durationMs,
              endsAt: context.now + durationMs,
            },
          },
        ],
      };
    }
    case 'skip':
      return processSkipEvents(state, context);
    case 'repeat':
      return processRepeatEvents(state, context);
    case 'next-structure': {
      if (change.entry === undefined) {
        return reject('invalid', 'the process change names no structure');
      }
      return changeNext(state, {
        type: 'changeNext',
        entry: change.entry,
        ...(change.structure !== undefined ? { structure: change.structure } : {}),
        ...(change.following !== undefined ? { following: change.following } : {}),
      });
    }
    case 'frame-rule': {
      const text = change.text?.trim() ?? '';
      return {
        ok: true,
        events: [
          {
            type: 'frameRuleSet',
            rule:
              change.rule === 'lazy-consent' && text !== ''
                ? {
                    text,
                    ...(change.scope?.trim() !== undefined && change.scope.trim() !== ''
                      ? { scope: change.scope.trim() }
                      : {}),
                  }
                : null,
            at: context.now,
          },
        ],
      };
    }
    case 'remove-member': {
      const member = change.member ?? '';
      const review = change.review;
      if (member === '' || review === undefined) {
        return reject('invalid', 'the removal change names no member or review date');
      }
      const target = removalTargetOf(state, change);
      const name = target?.name ?? processChangeNameOf(state, member);
      const agreedBy =
        state.processChanges?.find((candidate) => candidate.id === change.id)?.agreedBy ?? [];
      const events: Event[] = [
        {
          type: 'memberRemoved',
          member,
          name,
          ...(target?.seat !== undefined ? { seat: target.seat } : {}),
          ...(target?.key !== undefined ? { key: target.key } : {}),
          review,
          agreedBy: [...agreedBy],
          at: context.now,
        },
        {
          type: 'kicked',
          peer: member,
          rotation: extendedRotation(
            state.rotation,
            state.roster.filter((entry) => entry.peer !== member),
            state.assembly,
          ),
          name,
        },
      ];
      // The decision goes on the Decisions board when the string declares one (ADR 0065 §1).
      const recorder =
        memberOf(state, change.by) !== undefined ? change.by : (agreedBy[0] ?? state.stateHost);
      const decision = recordAgreedDecision(state, {
        text: `${name} is removed until ${review}.`,
        by: recorder,
        at: context.now,
        review,
        agreedBy: [...agreedBy],
      });
      if (decision.ok) events.push(...decision.events);
      return { ok: true, events };
    }
    case 'renew-removal': {
      const member = change.member ?? '';
      const review = change.review;
      if (member === '' || review === undefined) {
        return reject('invalid', 'the renewal names no member or review date');
      }
      const agreedBy =
        state.processChanges?.find((candidate) => candidate.id === change.id)?.agreedBy ?? [];
      const name = removalTargetOf(state, change)?.name;
      return {
        ok: true,
        events: [
          {
            type: 'removalRenewed',
            member,
            ...(name !== undefined ? { name } : {}),
            review,
            agreedBy: [...agreedBy],
            at: context.now,
          },
        ],
      };
    }
    case 'rebind-seat': {
      const member = change.member ?? '';
      const key = change.key;
      if (member === '' || key === undefined) {
        return reject('invalid', 'the rebind names no member or key');
      }
      if (state.roster.some((entry) => entry.peer !== member && entry.key === key)) {
        return reject('invalid', 'that key already belongs to another member');
      }
      return {
        ok: true,
        events: [{ type: 'keyBound', peer: member, key, at: context.now }],
      };
    }
    case 'lift-removal': {
      const member = change.member ?? '';
      if (member === '') return reject('invalid', 'the lift names no member');
      const agreedBy =
        state.processChanges?.find((candidate) => candidate.id === change.id)?.agreedBy ?? [];
      const name = removalTargetOf(state, change)?.name;
      return {
        ok: true,
        events: [
          {
            type: 'removalLifted',
            member,
            ...(name !== undefined ? { name } : {}),
            at: context.now,
            agreedBy: [...agreedBy],
          },
        ],
      };
    }
  }
}

/** Skip the whole current step: the next step starts, or the structure finishes. */
function processSkipEvents(state: SessionState, context: CommandContext): CommandResult {
  if (!state.current || state.summary) return reject('invalid', 'the current step is gone');
  const index = state.stringIndex ?? 0;
  const entry = state.string.steps[index];
  const structure = currentStructure(state);
  const step = currentStep(state);
  if (!entry || !structure || !step) return reject('invalid', 'the current step is gone');
  const seatRefusal = sameAsSeatLeaveRefusal(state, step);
  if (seatRefusal !== null) return seatRefusal;
  if (state.cohorts) {
    const last = spanLastStep(state.cohorts);
    if (entry.run === 'next-step' || last + 1 >= structure.steps.length) {
      return finishStructure(state, context);
    }
    return { ok: true, events: closeAllCohortNodesEvents(state, context, true) };
  }
  const close =
    state.gate && state.gate.closed === null ? gateClosedEvents(state, 'hand', context) : [];
  const effective = close.length > 0 ? applyEvents(state, close, context.now) : state;
  const transition = transitionFromStep(effective, context, true);
  if (transition.ok) return { ok: true, events: [...close, ...transition.events] };
  if (transition.reason === 'not-last-step') {
    const finished = finishStructure(effective, context);
    if (!finished.ok) return finished;
    return { ok: true, events: [...close, ...finished.events] };
  }
  return transition;
}

/** Start the current step again from its beginning, keeping work already collected. */
function processRepeatEvents(state: SessionState, context: CommandContext): CommandResult {
  if (!state.current || state.summary) return reject('invalid', 'the current step is gone');
  if (state.cohorts) {
    return reject('invalid', 'repeating a step is not available inside a cohort span');
  }
  const index = state.stringIndex ?? 0;
  const entry = state.string.steps[index];
  const structure = currentStructure(state);
  const step = currentStep(state);
  if (!entry || !structure || !step) return reject('invalid', 'the current step is gone');
  const stepIndex = state.current.stepIndex;
  const close =
    state.gate && state.gate.closed === null ? gateClosedEvents(state, 'hand', context) : [];
  const base = close.length > 0 ? applyEvents(state, close, context.now) : state;
  const rotation = rotationAtStart(step, base, index, structure.id, stepIndex);
  const seats = seatStep({
    state: base,
    step,
    stepIndex,
    stringIndex: index,
    structureId: structure.id,
    previousGroups: base.groups,
    previousStep: step,
    rotation,
    spotlight: spotlightOfStep(step, base.spotlights, index),
  });
  const artifacts = [
    ...carryArtifacts(
      step,
      base.artifacts,
      [],
      index,
      base.outputs,
      stepIdsOf(structure),
      true,
      remapGroupOwners(base.groups, seats.groups),
      structure.steps,
      state.assembly,
    ),
    ...boardNotes(base),
  ];
  return {
    ok: true,
    events: [
      ...close,
      {
        type: 'stepStarted',
        structureId: structure.id,
        stepIndex,
        stringIndex: index,
        from: 'repeat',
        skipped: [],
        groups: seats.groups,
        artifacts,
        timer: runningTimer(step, 1, context, entryStepDurationMs(entry, structure, step)),
        rotation,
        roleRound: seats.roleRound,
        stationWalk: seats.stationWalk,
      },
      ...gateOpenEvents(step, index, context.now),
    ],
  };
}
