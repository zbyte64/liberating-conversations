/**
 * Topic expansion (ADR 0053): the pure, deterministic rule that turns a consented topic list
 * into one structure instance per agreed topic. It applies the room's own consent rule
 * (`consentStateOf`, ADR 0049), never silence, a single answer or an agent's vote.
 *
 * Published rule:
 * - Topic cards are the live cards of `expands.topics` written in this string entry, in the
 *   order they were written (`noteId` sequence), never a facilitator's order.
 * - A topic is agreed only when `consentStateOf` reports `status === 'agreed'` for its card
 *   (every eligible human agreed on the card's current version, no objection, no not-yet;
 *   lazy consent counts only under the room's agreed rule with a deadline).
 * - Its outcome tag routes it (report, explore, decide); an untagged card uses
 *   `defaultOutcome` (or `explore`). Its time box is the card's minutes or `defaultMinutes`
 *   (or 5), raised to the route's `minMinutes` floor when declared.
 * - The topic's text becomes the entry's invitation.
 * The result is a visible `agenda-expansion` proposal attributed to the expansion rule; the
 * room consents to its order and timing with agree / not yet / object before it runs.
 */
import {
  consentEligiblePeers,
  consentStateOf,
  lazyConsentRuleOf,
  type ProposalConsentStatus,
} from './consent.js';
import type {
  Artifact,
  ExpansionAnswer,
  SessionState,
  StringEntry,
  StringProposal,
  StructurePlan,
  TopicOutcome,
} from './model.js';

/** The attribution used for an expansion proposal: the published rule, not a person (D4). */
export const EXPANSION_RULE = 'expansion-rule';

const TOPIC_OUTCOMES: readonly TopicOutcome[] = ['report', 'explore', 'decide'];

/** Trim a topic text to the string entry's invitation bound (600 characters). */
export function expansionInvitation(text: string): string {
  const trimmed = text.trim();
  return trimmed.length <= 600 ? trimmed : `${trimmed.slice(0, 599)}…`;
}

/** The write order of note cards (`n12` sorts before `n13`; unknown ids keep discovery order). */
function noteOrder(noteId: string, fallback: number): number {
  const match = /^n(\d+)$/.exec(noteId);
  return match === null ? Number.MAX_SAFE_INTEGER - 1_000_000 + fallback : Number(match[1]);
}

/** Latest live copies of a notes artifact for one string entry, in write order. */
export function expansionTopicsOf(
  state: SessionState,
  entryIndex: number,
  topicsId: string,
): Artifact[] {
  const latest = new Map<string, Artifact>();
  const consider = (value: Artifact): void => {
    if (value.artifactId !== topicsId || value.deleted === true) return;
    if (value.noteId === undefined || value.text.trim() === '') return;
    if (value.entry !== undefined && value.entry !== entryIndex) return;
    const previous = latest.get(value.noteId);
    if (previous === undefined || value.updatedAt >= previous.updatedAt) {
      latest.set(value.noteId, value);
    }
  };
  // Current-step carried copies first, then the entry's recorded outputs.
  for (const value of state.artifacts) consider(value);
  for (const value of state.outputs) consider(value);
  const seen = new Set<string>();
  const cards: Array<{ artifact: Artifact; order: number; noteless: string }> = [];
  let position = 0;
  for (const value of latest.values()) {
    const noteId = value.noteId;
    if (noteId === undefined || seen.has(noteId)) continue;
    seen.add(noteId);
    position += 1;
    cards.push({ artifact: value, order: noteOrder(noteId, position), noteless: noteId });
  }
  cards.sort(
    (first, second) => first.order - second.order || first.noteless.localeCompare(second.noteless),
  );
  return cards.map((card) => card.artifact);
}

/**
 * Derive the expansion proposal for the structure entry that just finished. Returns
 * null when the structure declares no expansion, or no topic is agreed.
 */
export function deriveExpansionProposal(
  state: SessionState,
  entryIndex: number,
  at: number,
  proposalId: string,
): StringProposal | null {
  const entry = state.string.steps[entryIndex];
  if (entry === undefined) return null;
  const structure: StructurePlan | undefined = state.string.structures.find(
    (plan) => plan.id === entry.structureId,
  );
  const expands = structure?.expands;
  if (expands === undefined || structure === undefined) return null;
  const cards = expansionTopicsOf(state, entryIndex, expands.topics);
  if (cards.length === 0) return null;
  const consent = consentStateOf(state, structure, entryIndex, expands.topics);
  const statusByNote = new Map(consent.cards.map((card) => [card.noteId, card.status]));
  const items: StringEntry[] = [];
  const counts: Record<ProposalConsentStatus, number> = {
    agreed: 0,
    objected: 0,
    clarify: 0,
    awaiting: 0,
    deferred: 0,
    waiting: 0,
    unanswered: 0,
  };
  let unrouted = 0;
  for (const card of cards) {
    if (card.noteId === undefined) continue;
    const status = statusByNote.get(card.noteId) ?? 'unanswered';
    counts[status] += 1;
    if (status !== 'agreed') continue;
    const outcome: TopicOutcome =
      card.outcome !== undefined && TOPIC_OUTCOMES.includes(card.outcome)
        ? card.outcome
        : (expands.defaultOutcome ?? 'explore');
    const route = expands.routes[outcome];
    if (!state.string.structures.some((plan) => plan.id === route)) {
      unrouted += 1;
      continue;
    }
    const rawMinutes =
      card.timeBoxMinutes !== undefined &&
      Number.isInteger(card.timeBoxMinutes) &&
      card.timeBoxMinutes >= 1 &&
      card.timeBoxMinutes <= 120
        ? card.timeBoxMinutes
        : (expands.defaultMinutes ?? 5);
    const floor = expands.minMinutes?.[outcome] ?? 0;
    const minutes = Math.min(120, Math.max(1, Math.max(rawMinutes, floor)));
    items.push({
      structureId: route,
      invitation: expansionInvitation(card.text),
      timeBoxMinutes: minutes,
      run: 'full',
      carryOver: [],
    });
  }
  if (items.length === 0) return null;
  const nextEntry = state.string.steps[entryIndex + 1];
  const inherited = nextEntry?.carryOver ?? [];
  // Inserting items changes which entry precedes the original next step. Keep its carry-over
  // anchored to the finished entry by moving it onto the first inserted item; the original next
  // entry no longer reads it directly (ADR 0053).
  const first = items[0] as StringEntry;
  const adjustedFirst: StringEntry =
    inherited.length > 0
      ? { ...first, carryOver: inherited.map((carry) => ({ ...carry })) }
      : first;
  const adjustedNext =
    nextEntry === undefined || inherited.length === 0
      ? nextEntry
      : { ...nextEntry, carryOver: [] as StringEntry['carryOver'] };
  const steps = [
    ...state.string.steps.slice(0, entryIndex + 1),
    adjustedFirst,
    ...items.slice(1),
    ...(adjustedNext === undefined ? [] : [adjustedNext]),
    ...state.string.steps.slice(entryIndex + 2),
  ];
  const parts = [
    `${items.length} agreed ${items.length === 1 ? 'topic' : 'topics'}`,
    ...(counts.objected > 0 ? [`${counts.objected} objected`] : []),
    ...(counts.clarify > 0 ? [`${counts.clarify} not yet`] : []),
    ...(counts.awaiting > 0 ? [`${counts.awaiting} awaiting confirmation`] : []),
    ...(counts.deferred > 0 ? [`${counts.deferred} deferred`] : []),
    ...(counts.waiting > 0 ? [`${counts.waiting} waiting`] : []),
    ...(counts.unanswered > 0 ? [`${counts.unanswered} unanswered`] : []),
    ...(unrouted > 0 ? [`${unrouted} without a route`] : []),
  ];
  const carryNote =
    inherited.length > 0
      ? ' The following step’s carry-overs move to the first inserted item.'
      : '';
  return {
    id: proposalId,
    by: EXPANSION_RULE,
    at,
    kind: 'agenda-expansion',
    entryIndex,
    base: state.string,
    detail: `${parts.join(', ')}. Agreed topics run in the order they were written.${carryNote}`,
    string: { ...state.string, steps },
  };
}

/** One expansion proposal's consent state, using the same tally rules as `consentStateOf`. */
export interface ExpansionConsentState {
  readonly eligible: readonly string[];
  readonly status: ProposalConsentStatus;
  readonly agree: readonly string[];
  readonly notYet: readonly string[];
  readonly objects: readonly string[];
  readonly lazyConsent: readonly string[];
  readonly noAnswer: readonly string[];
}

/**
 * The room's consent to an expansion's order and timing. Every eligible human answers agree /
 * not yet / object; any object or not-yet blocks; no answer never agrees. Silence counts only
 * when the room has an agreed lazy-consent rule and the proposal carries a deadline that has
 * passed.
 */
export function expansionConsentOf(
  state: SessionState,
  proposal: Pick<StringProposal, 'id' | 'deadlineAt'>,
  now?: number,
): ExpansionConsentState {
  const eligible = consentEligiblePeers(state);
  const eligibleSet = new Set(eligible);
  const latest = new Map<string, ExpansionAnswer>();
  for (const answer of state.expansionAnswers ?? []) {
    if (answer.proposalId !== proposal.id || !eligibleSet.has(answer.peer)) continue;
    latest.set(answer.peer, answer);
  }
  const lazy: string[] = [];
  const lazyActive =
    proposal.deadlineAt !== undefined &&
    now !== undefined &&
    now >= proposal.deadlineAt &&
    lazyConsentRuleOf(state) !== undefined;
  if (lazyActive) {
    for (const peer of eligible) {
      if (!latest.has(peer)) lazy.push(peer);
    }
  }
  const agree: string[] = [];
  const notYet: string[] = [];
  const objects: string[] = [];
  const noAnswer: string[] = [];
  for (const peer of eligible) {
    const answer = latest.get(peer);
    if (answer === undefined) {
      if (!lazy.includes(peer)) noAnswer.push(peer);
      continue;
    }
    if (answer.option === 'agree') agree.push(peer);
    else if (answer.option === 'not-yet') notYet.push(peer);
    else if (answer.option === 'object') objects.push(peer);
  }
  let status: ProposalConsentStatus;
  if (objects.length > 0) status = 'objected';
  else if (notYet.length > 0) status = 'clarify';
  else if (eligible.length > 0 && agree.length + lazy.length === eligible.length) {
    status = 'agreed';
  } else if (
    agree.length === 0 &&
    notYet.length === 0 &&
    objects.length === 0 &&
    lazy.length === 0
  ) {
    status = 'unanswered';
  } else {
    status = 'waiting';
  }
  return { eligible, status, agree, notYet, objects, lazyConsent: lazy, noAnswer };
}
