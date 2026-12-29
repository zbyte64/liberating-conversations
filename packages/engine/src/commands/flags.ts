/**
 * Need flags (ADR 0064 §2): a person flags what they need from a card, never what its author is.
 * One flag per person per card; `null` withdraws it. When `min` distinct people name the same
 * need (the active `flags` room rule, default 2), the state host withholds the card. A flag
 * withdrawn below the threshold returns a flag-withheld card.
 */
import { isConsentEligible } from '../consent.js';
import { openNodeOf } from '../cohort.js';
import {
  BOARD_STEP_ID,
  type Artifact,
  type Command,
  type CommandResult,
  type Event,
  type FlagNeed,
  type SessionState,
} from '../model.js';
import { isVisibleTo } from '../privacy.js';
import { roomRulesOf } from '../room-rules.js';
import { groupOf, memberOf } from '../state/index.js';
import { type CommandContext, currentStep, reject } from './shared.js';

/** Whether the sender may see and flag this card: withheld/held cards and other groups' cards are not. */
function visibleToFlag(state: SessionState, card: Artifact, viewer: string): boolean {
  if (!isVisibleTo(state, card, viewer)) return false;
  if (card.stepId === BOARD_STEP_ID) return true;
  const step = state.string.structures
    .flatMap((structure) => structure.steps)
    .find(
      (candidate) =>
        candidate.id === card.stepId &&
        candidate.artifacts.some((artifact) => artifact.id === card.artifactId),
    );
  if (step === undefined || (step.visibility ?? 'group') !== 'group') return true;
  const sender = memberOf(state, viewer);
  if (sender?.capabilities.includes('facilitate') || viewer === card.owner) return true;
  const node = state.cohorts !== null ? openNodeOf(state.cohorts, viewer) : undefined;
  const group = groupOf(state, viewer);
  return (
    node?.id === card.owner ||
    node?.members.includes(card.owner) === true ||
    group?.id === card.owner ||
    group?.members.includes(card.owner) === true
  );
}

/**
 * Whether a card is a record whose withholding would retire a rule, charter field or decision
 * without the room's consent: a recorded decision, or a ledger-carried rule/charter entry.
 * These cards cannot be flagged (ADR 0064 §2), and the ledger never drops them if an older
 * state already withheld one.
 */
export function isProtectedRecordCard(card: Artifact): boolean {
  return (
    card.decision !== undefined ||
    (card.ledger?.kind === 'board' &&
      (card.rule !== undefined || card.roomRule !== undefined || card.charter !== undefined))
  );
}

/** The active `flags` rule's threshold, or the default 2 when the room has no flags rule. */
export function flagThresholdOf(state: SessionState): number {
  const rule = roomRulesOf(state).find((candidate) => candidate.kind === 'flags');
  return rule?.kind === 'flags' ? rule.min : 2;
}

/** One card's need flags, by need, for a viewer who may read the card. */
export function flagsOnCard(
  state: SessionState,
  artifactId: string,
  noteId: string,
): readonly { readonly peer: string; readonly need: FlagNeed }[] {
  return (state.flags ?? [])
    .filter((flag) => flag.artifactId === artifactId && flag.noteId === noteId)
    .map((flag) => ({ peer: flag.peer, need: flag.need }));
}

/** Raise, change or withdraw one person's need flag on one card. */
export function flagNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'flagNote' }>,
  context: CommandContext,
): CommandResult {
  const author = memberOf(state, from);
  if (author === undefined || author.agent === true || !isConsentEligible(state, author)) {
    return reject('invalid', 'only eligible people may flag a card');
  }
  const card = state.artifacts.find(
    (value) =>
      value.artifactId === command.artifactId &&
      value.noteId === command.noteId &&
      value.deleted !== true,
  );
  if (card === undefined) {
    return reject('unknown-note', `${command.noteId} is not a live card on ${command.artifactId}`);
  }
  if (isProtectedRecordCard(card)) {
    return reject(
      'invalid',
      'a recorded decision or a carried rule or charter field cannot be flagged',
    );
  }
  if (card.owner === from) {
    return reject('invalid', 'you cannot flag your own card');
  }
  const stepId = currentStep(state)?.id ?? '';
  const existing = (state.flags ?? []).find(
    (flag) =>
      flag.artifactId === command.artifactId &&
      flag.noteId === command.noteId &&
      flag.peer === from,
  );
  // A card withheld from the sender is unknown to them, except for their own flag on it,
  // which they may still change or withdraw to bring it back.
  if (existing === undefined && !visibleToFlag(state, card, from)) {
    return reject('unknown-note', `${command.noteId} is not a visible card`);
  }
  const relayed = context.relayedBy !== undefined ? { relayedBy: context.relayedBy } : {};
  const events: Event[] = [];
  if (command.need === null) {
    if (existing === undefined) return { ok: true, events: [] };
    events.push({
      type: 'noteFlagged',
      artifactId: command.artifactId,
      noteId: command.noteId,
      peer: from,
      need: null,
      previousNeed: existing.need,
      stepId,
      at: context.now,
      ...relayed,
    });
    const remaining = (state.flags ?? []).filter(
      (flag) =>
        !(
          flag.artifactId === command.artifactId &&
          flag.noteId === command.noteId &&
          flag.peer === from
        ),
    );
    const threshold = flagThresholdOf(state);
    const counts = new Map<FlagNeed, number>();
    for (const flag of remaining) {
      if (flag.artifactId !== command.artifactId || flag.noteId !== command.noteId) continue;
      counts.set(flag.need, (counts.get(flag.need) ?? 0) + 1);
    }
    const stillWithheld = [...counts.values()].some((count) => count >= threshold);
    if (card.withheld?.need !== undefined && !stillWithheld) {
      events.push({
        type: 'noteReturned',
        artifactId: command.artifactId,
        noteId: command.noteId,
        by: from,
      });
    }
    return { ok: true, events };
  }
  if (existing?.need === command.need) return { ok: true, events: [] };
  events.push({
    type: 'noteFlagged',
    artifactId: command.artifactId,
    noteId: command.noteId,
    peer: from,
    need: command.need,
    ...(existing !== undefined ? { previousNeed: existing.need } : {}),
    stepId,
    at: context.now,
    ...relayed,
  });
  const others = (state.flags ?? []).filter(
    (flag) =>
      flag.artifactId === command.artifactId &&
      flag.noteId === command.noteId &&
      flag.peer !== from,
  );
  const counts = new Map<FlagNeed, number>();
  for (const flag of others) {
    counts.set(flag.need, (counts.get(flag.need) ?? 0) + 1);
  }
  counts.set(command.need, (counts.get(command.need) ?? 0) + 1);
  const threshold = flagThresholdOf(state);
  const reached = (counts.get(command.need) ?? 0) >= threshold;
  const stillWithheld = [...counts.values()].some((count) => count >= threshold);
  if (reached && card.withheld === undefined) {
    events.push({
      type: 'noteWithheld',
      artifactId: command.artifactId,
      noteId: command.noteId,
      withheld: { need: command.need, at: context.now },
    });
  } else if (card.withheld?.need !== undefined && !stillWithheld) {
    events.push({
      type: 'noteReturned',
      artifactId: command.artifactId,
      noteId: command.noteId,
      by: from,
    });
  }
  return { ok: true, events };
}
