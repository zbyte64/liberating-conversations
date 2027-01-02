/**
 * Agreed proposals and recorded decisions: confirming, recording, and the decision cards they produce.
 */
import { gateClosedRefusal, writeStep } from './artifacts.js';
import { type CommandContext, currentStep, currentStructure, reject } from './shared.js';
import { consentStateOf, proposalVersionOf } from '../consent.js';
import { decisionFieldsOf } from '../card-fields.js';
import { decisionPresenceOf } from '../presence.js';
import { decisionRaisedOf } from '../raised.js';
import {
  charterRetirementEvents,
  DECISIONS_BOARD_ID,
  keptEntryCount,
  LEDGER_MAX_ENTRIES_PER_BOARD,
  recordAgreedDecision,
} from '../ledger.js';
import type {
  Artifact,
  Command,
  CommandResult,
  Event,
  RejectionReason,
  SessionMember,
  SessionState,
  StepPlan,
  StructurePlan,
} from '../model.js';
import { memberOf } from '../state/index.js';
import type { CatalogueKeypair } from '@libcon/protocol';

/**
 * Take one presenter's station card down, so that presenter listens (`makeListener`). Only a
 * facilitator may (checked by the capability table), and only before the walk: a card the walk
 * has seated stations from is fixed once the walk begins. The presenter's own tear is `deleteNote`.
 */

/**
 * Confirm an amended proposal's current text (`contribute`, ADR 0049). Only the proposal's
 * author (the card's owner) may; the two-sided resolution check requires it after an objection.
 */
export function confirmProposal(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'confirmProposal' }>,
  context: CommandContext,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared || declared.kind !== 'notes' || declared.versioned !== true) {
    return reject('unknown-artifact', `this step collects no proposal under ${command.artifactId}`);
  }
  const sender = memberOf(state, from) as SessionMember;
  // Safety boundary (ADR 0073 §2): agents-excluded stays keyed on the agent flag.
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const refused = gateClosedRefusal(state, step.id, from);
  if (refused) return refused;
  const card = state.artifacts.find(
    (value) =>
      value.stepId === step.id &&
      value.artifactId === command.artifactId &&
      value.noteId === command.noteId &&
      value.deleted !== true,
  );
  if (!card) {
    return reject('unknown-note', `no live proposal ${command.noteId} on ${command.artifactId}`);
  }
  if (card.owner !== from) {
    return reject('not-owner', 'only the proposal’s author confirms the amended text');
  }
  const version = proposalVersionOf(card);
  if (command.version !== undefined && command.version !== version) {
    return reject('invalid', `the proposal is at version ${version}, not ${command.version}`);
  }
  if (card.confirmedVersion === version) return { ok: true, events: [] };
  const artifact: Artifact = { ...card, confirmedVersion: version, updatedAt: context.now };
  return { ok: true, events: [{ type: 'proposalConfirmed', artifact }] };
}

/** The card id a recorded decision gets for one agreed proposal version (deterministic). */
export function decisionCardId(noteId: string, version: number): string {
  return `decision-${noteId}-v${version}`;
}

/**
 * An agreed proposal's words as the decision they are now: the sentence start its board gave it
 * ("We propose that ") gives way to the one the decisions artifact declares ("We agreed that ").
 * Only the words count: whatever follows them ("We propose that, from May, …") stays as written.
 * Words that don't start that way are the author's own, and stay.
 */
function decisionWords(text: string, proposed: string | undefined, decided: string | undefined) {
  if (proposed === undefined || decided === undefined) return text;
  const words = proposed.trim();
  const rest = text.trimStart().slice(words.length);
  const opens = text.trimStart().slice(0, words.length).toLowerCase() === words.toLowerCase();
  // "We propose thatched roofs" opens with the same letters, not with the same words.
  return opens && !/^[\p{L}\p{N}]/u.test(rest) ? `${decided.trimEnd()}${rest}` : text;
}

/** Whether a decision for this proposal version is already in the session record. */
function decisionRecorded(
  state: SessionState,
  proposal: string,
  version: number,
  noteId: string,
): boolean {
  return [...state.outputs, ...state.artifacts].some(
    (value) =>
      value.deleted !== true &&
      (value.noteId === noteId ||
        (value.decision?.proposal === proposal && value.decision.version === version)),
  );
}

/**
 * Build the events that record every agreed proposal of a consent round as a decision
 * (ADR 0049, ADR 0051). With a `decisions` side board the entries go there through
 * `recordAgreedDecision`; otherwise onto the current step's `decisions` notes artifact.
 * Mechanical from the consent rule: never a facilitator's judgement, never an unagreed card.
 */
export function decisionEventsFor(
  state: SessionState,
  structure: StructurePlan,
  entryIndex: number,
  proposalsId: string,
  targetStep: StepPlan,
  context: CommandContext,
  boardId?: string,
):
  | { readonly ok: true; readonly events: readonly Event[] }
  | { readonly ok: false; readonly reason: RejectionReason; readonly detail: string } {
  const summary = consentStateOf(state, structure, entryIndex, proposalsId);
  const agreed = summary.cards.filter((card) => card.status === 'agreed');
  if (agreed.length === 0) return { ok: true, events: [] };
  const board =
    boardId !== undefined
      ? (state.string.boards ?? []).find((candidate) => candidate.id === boardId)
      : (state.string.boards ?? []).find((candidate) => candidate.id === DECISIONS_BOARD_ID);
  if (boardId !== undefined && board === undefined) {
    return {
      ok: false,
      reason: 'unknown-artifact',
      detail: `this string declares no board ${boardId}`,
    };
  }
  const decisionsDeclared = targetStep.artifacts.find(
    (artifact) => artifact.id === 'decisions' && artifact.kind === 'notes',
  );
  if (board === undefined && decisionsDeclared === undefined) {
    return {
      ok: false,
      reason: 'unknown-artifact',
      detail: 'this room has no decisions board or decisions artifact to record in',
    };
  }
  const newAgreed = agreed.filter(
    (card) =>
      !decisionRecorded(
        state,
        card.noteId,
        card.version,
        decisionCardId(card.noteId, card.version),
      ),
  );
  if (
    board?.keep === true &&
    keptEntryCount(state, board.id) + newAgreed.length > LEDGER_MAX_ENTRIES_PER_BOARD
  ) {
    return {
      ok: false,
      reason: 'ledger-board-full',
      detail: `recording ${newAgreed.length} decision(s) would pass the ${LEDGER_MAX_ENTRIES_PER_BOARD}-entry limit on board ${board.id}`,
    };
  }
  const events: Event[] = [];
  const proposed = structure.steps
    .flatMap((step) => step.artifacts)
    .find((artifact) => artifact.id === proposalsId && artifact.prefix !== undefined)?.prefix;
  for (const card of newAgreed) {
    const text = decisionWords(card.text, proposed, decisionsDeclared?.prefix);
    const raised = decisionRaisedOf(state, card);
    const noteId = decisionCardId(card.noteId, card.version);
    // Who was there, fixed at recording (ADR 0081).
    const presence = decisionPresenceOf(state, card);
    const catalogueKey: CatalogueKeypair | undefined =
      card.charter?.field === 'visibility' && card.charter.value === 'listed'
        ? context.catalogueKey
        : undefined;
    if (board !== undefined) {
      const outcome = recordAgreedDecision(state, {
        text,
        by: card.owner,
        at: context.now,
        boardId: board.id,
        noteId,
        // What the proposal hands its decision, by CARD_FIELDS' `decision` rule (ADR 0085).
        ...decisionFieldsOf(card),
        presence,
        ...(raised !== undefined ? { raised } : {}),
        ...(catalogueKey !== undefined ? { catalogueKey } : {}),
        ...(card.retires !== undefined ? { retires: card.retires } : {}),
        agreedBy: [...card.agree],
      });
      if (!outcome.ok) {
        if (outcome.reason === 'ledger-board-full') return outcome;
        continue;
      }
      events.push(
        ...outcome.events.map((event) =>
          event.type === 'artifactPosted'
            ? {
                ...event,
                artifact: {
                  ...event.artifact,
                  decision: {
                    proposal: card.noteId,
                    version: card.version,
                    agreedBy: [...card.agree],
                  },
                },
              }
            : event,
        ),
      );
    }
    if (decisionsDeclared !== undefined) {
      if (card.charter !== undefined) {
        events.push(...charterRetirementEvents(state, card.charter.field, card.owner, context.now));
      }
      events.push({
        type: 'artifactPosted',
        artifact: {
          stepId: targetStep.id,
          artifactId: decisionsDeclared.id,
          owner: card.owner,
          scope: decisionsDeclared.scope,
          text,
          noteId,
          ...decisionFieldsOf(card),
          ...(card.review !== undefined ? { reviewBy: card.owner } : {}),
          presence,
          ...(raised !== undefined ? { raised } : {}),
          agreedBy: [...card.agree],
          decision: {
            proposal: card.noteId,
            version: card.version,
          },
          updatedAt: context.now,
        },
        ...(catalogueKey !== undefined ? { catalogueKey } : {}),
      });
    }
  }
  return { ok: true, events };
}

/**
 * Record the agreed proposals as decisions on demand (`facilitate`, ADR 0049, ADR 0051).
 * Idempotent: an agreed proposal already recorded for its version is left alone.
 */
export function recordDecisions(
  state: SessionState,
  command: Extract<Command, { type: 'recordDecisions' }>,
  context: CommandContext,
): CommandResult {
  if (!state.current) return reject('no-session', 'the session has not started');
  if (state.summary) return reject('invalid', 'no step is running');
  const structure = currentStructure(state);
  const step = currentStep(state);
  if (!structure || !step) return reject('invalid', 'the current step is gone');
  if (step.recordDecisions === undefined) {
    return reject('invalid', 'decisions are recorded only on a step that declares recording');
  }
  if (step.recordDecisions !== command.proposals) {
    return reject(
      'invalid',
      `this step records decisions for ${step.recordDecisions}, not ${command.proposals}`,
    );
  }
  const proposalsDeclared = structure.steps
    .flatMap((candidate) => candidate.artifacts)
    .find((artifact) => artifact.id === command.proposals && artifact.kind === 'notes');
  if (proposalsDeclared === undefined) {
    return reject('unknown-artifact', `this structure declares no proposals ${command.proposals}`);
  }
  const entryIndex = state.stringIndex ?? 0;
  if (consentChoicePendingFor(state, structure, entryIndex, command.proposals)) {
    return reject(
      'invalid',
      'decisions cannot be recorded while a consent choice over these proposals is held or its gate is open',
    );
  }
  const outcome = decisionEventsFor(
    state,
    structure,
    entryIndex,
    command.proposals,
    step,
    context,
    command.boardId,
  );
  return outcome.ok ? { ok: true, events: outcome.events } : reject(outcome.reason, outcome.detail);
}

/** Whether a consent choice over these proposals is still held or its gate is open. */
function consentChoicePendingFor(
  state: SessionState,
  structure: StructurePlan,
  entryIndex: number,
  proposalsId: string,
): boolean {
  const consentIds = new Set(
    structure.steps.flatMap((step) =>
      step.artifacts
        .filter(
          (artifact) =>
            artifact.kind === 'choice' && artifact.consent === true && artifact.of === proposalsId,
        )
        .map((artifact) => artifact.id),
    ),
  );
  if (consentIds.size === 0) return false;
  const current = currentStep(state);
  if (
    state.gate !== null &&
    state.gate.closed === null &&
    current?.artifacts.some(
      (artifact) =>
        artifact.kind === 'choice' && artifact.consent === true && artifact.of === proposalsId,
    ) === true
  ) {
    return true;
  }
  return [...state.outputs, ...state.artifacts].some(
    (artifact) =>
      consentIds.has(artifact.artifactId) &&
      artifact.held === true &&
      (artifact.entry === undefined || artifact.entry === entryIndex),
  );
}

export function makeListener(
  state: SessionState,
  command: Extract<Command, { type: 'makeListener' }>,
): CommandResult {
  const step = currentStep(state);
  const structure = currentStructure(state);
  if (!step || !structure) return reject('no-session', 'the session has not started');
  const closed = gateClosedRefusal(state, step.id);
  if (closed) return closed;
  const walks = structure.steps
    .slice((state.current?.stepIndex ?? 0) + 1)
    .some(
      (later) => later.grouping.kind === 'stations' && later.grouping.from === command.artifactId,
    );
  if (step.grouping.kind === 'stations' || !walks) {
    return reject('invalid', 'only a station card can be taken down, before the walk starts');
  }
  const live = state.artifacts.find(
    (value) =>
      value.stepId === step.id &&
      value.artifactId === command.artifactId &&
      value.noteId === command.noteId &&
      value.deleted !== true,
  );
  if (!live)
    return reject('unknown-note', `no live card ${command.noteId} on ${command.artifactId}`);
  return { ok: true, events: [{ type: 'noteDeleted', artifact: live }] };
}
