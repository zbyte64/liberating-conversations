/**
 * The frame step (ADR 0058): answering the frame, amending its lazy-consent clause while it is
 * open, and the events that start entry 0 once every eligible human agrees.
 */
import { applyEvents } from './gates.js';
import { type CommandContext, reject } from './shared.js';
import { firstEntryEvents } from './string-flow.js';
import { isAssemblyMember } from '../assembly.js';
import { activeCharterFieldsOf } from '../charter.js';
import { consentEligiblePeers } from '../consent.js';
import { FRAME_STEP_ID } from '../model.js';
import type {
  Command,
  CommandResult,
  Event,
  FrameLazyConsent,
  RejectionReason,
  SessionState,
} from '../model.js';
import { frameTallyOf } from '../frame.js';
import { memberOf } from '../state/index.js';

/** The clause a command sets or clears, or a refusal for a malformed one. */
export function frameRuleFrom(command: {
  readonly rule?: 'lazy-consent' | null;
  readonly text?: string;
  readonly scope?: string;
}):
  | { readonly ok: true; readonly rule: FrameLazyConsent | null }
  | { readonly ok: false; readonly reason: RejectionReason; readonly detail: string } {
  const text = command.text?.trim() ?? '';
  if (command.rule === null || (command.rule === undefined && text === '')) {
    return { ok: true, rule: null };
  }
  if (text === '' || text.length > 600) {
    return {
      ok: false,
      reason: 'invalid',
      detail: 'a lazy-consent clause needs 1 to 600 characters of text',
    };
  }
  const scope = command.scope?.trim() ?? '';
  if (scope.length > 600) {
    return {
      ok: false,
      reason: 'invalid',
      detail: 'a lazy-consent clause scope is at most 600 characters',
    };
  }
  return {
    ok: true,
    rule: { text, ...(scope !== '' ? { scope } : {}) },
  };
}

/**
 * Answer the open frame (agree / not-yet / object; null clears). Only eligible deciding
 * members answer (ADR 0073 §2: agents in an assembly, people otherwise); a watcher never
 * answers. When every eligible member agrees, the frame is marked agreed and entry 0 starts.
 */
export function answerFrame(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'answerFrame' }>,
  context: CommandContext,
): CommandResult {
  if (state.stopped) return reject('invalid', 'the session is over');
  const frame = state.frame;
  if (frame === null || frame === undefined) {
    return reject('no-session', 'the session has not started');
  }
  if (frame.status !== 'open') return reject('invalid', 'the frame is already agreed');
  const sender = memberOf(state, from);
  // Participation (ADR 0073 §2): the frame follows the predicate — agents answer in an
  // assembly, people in a people room; a watcher never answers.
  if (sender === undefined || !isAssemblyMember(state, sender)) {
    return reject('invalid', 'only a deciding member answers the frame');
  }
  if (!consentEligiblePeers(state).includes(from)) {
    return reject('invalid', 'only an eligible member can answer the frame');
  }
  if (
    command.option !== null &&
    command.option !== 'agree' &&
    command.option !== 'not-yet' &&
    command.option !== 'object'
  ) {
    return reject('invalid', 'a frame answer is agree, not-yet or object');
  }
  const answered: Event = {
    type: 'frameAnswered',
    peer: from,
    option: command.option,
    at: context.now,
  };
  const after = applyEvents(state, [answered], context.now);
  return { ok: true, events: [answered, ...frameAgreedEvents(after, context)] };
}

/** Set or clear the open frame's lazy-consent clause (design); a new version clears answers. */
export function setFrameRule(
  state: SessionState,
  _from: string,
  command: Extract<Command, { type: 'setFrameRule' }>,
  context: CommandContext,
): CommandResult {
  if (state.stopped) return reject('invalid', 'the session is over');
  const frame = state.frame;
  if (frame === null || frame === undefined || frame.status !== 'open') {
    return reject('invalid', 'there is no open frame to amend');
  }
  const parsed = frameRuleFrom(command);
  if (!parsed.ok) return parsed;
  return {
    ok: true,
    events: [
      {
        type: 'frameAmended',
        version: frame.version + 1,
        at: context.now,
        rule: parsed.rule,
      },
    ],
  };
}

/**
 * The events that follow a state whose frame now has every eligible human's agreement: mark
 * the frame agreed, close its async gate (if any), and start entry 0. Empty when not agreed.
 */
export function frameAgreedEvents(state: SessionState, context: CommandContext): Event[] {
  const frame = state.frame;
  if (frame === null || frame === undefined || frame.status !== 'open') return [];
  const tally = frameTallyOf(state);
  if (tally.status !== 'agreed') return [];
  const adoptedCharter = activeCharterFieldsOf(state);
  const events: Event[] = [
    {
      type: 'frameAgreed',
      at: context.now,
      agreedBy: [...tally.agree],
      ...(adoptedCharter.length > 0 ? { charter: [...adoptedCharter] } : {}),
    },
  ];
  let next = applyEvents(state, events, context.now);
  if (
    frame.tempo === 'async' &&
    next.gate !== null &&
    next.gate.stepId === FRAME_STEP_ID &&
    next.gate.closed === null
  ) {
    const closed: Event = {
      type: 'gateClosed',
      stepId: FRAME_STEP_ID,
      reason: 'quorum',
      abstained: [],
    };
    events.push(closed);
    next = applyEvents(next, [closed], context.now);
  }
  const first = firstEntryEvents(next, context);
  if (first.ok) events.push(...first.events);
  return events;
}

/** Commands whose roster or capability change can make an open frame agreed. */
const FRAME_RETALLY_COMMANDS: Readonly<Partial<Record<Command['type'], true>>> = {
  admit: true,
  inviteMember: true,
  inviteGuest: true,
  grant: true,
  revoke: true,
  kick: true,
};

/**
 * Re-tally an open frame after a roster or capability change and start entry 0 in the same
 * command when every remaining eligible human now agrees. An objection cast while its author
 * was eligible keeps blocking (frameTallyOf), so removing an objector never completes agreement.
 */
export function settleFrameAfterRosterChange(
  state: SessionState,
  type: Command['type'],
  result: CommandResult,
  context: CommandContext,
): CommandResult {
  if (!result.ok || FRAME_RETALLY_COMMANDS[type] !== true) return result;
  if (state.frame?.status !== 'open') return result;
  const after = applyEvents(state, result.events, context.now);
  const next = frameAgreedEvents(after, context);
  return next.length === 0 ? result : { ok: true, events: [...result.events, ...next] };
}
