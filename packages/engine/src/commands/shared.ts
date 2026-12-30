/**
 * Shared command vocabulary: the context a command carries, refusals, relay policy, and the running entry/step lookups every command module asks.
 */
import type { CatalogueKeypair } from '@libcon/protocol';
import type {
  Command,
  CommandResult,
  RejectionReason,
  SessionState,
  StepPlan,
  StringEntry,
  StructurePlan,
} from '../model.js';

export function reject(reason: RejectionReason, detail: string): CommandResult {
  return { ok: false, reason, detail };
}

/** Commands a relayed write may name (`relayFor`), each validated as if its author sent it. */
export const RELAYABLE_COMMANDS: Readonly<Partial<Record<Command['type'], true>>> = {
  postNote: true,
  vote: true,
  choose: true,
  placeCard: true,
  setCell: true,
  score: true,
  markDone: true,
  joinCommitment: true,
  giveConsent: true,
  editNote: true,
  flagNote: true,
  confirmProposal: true,
  markBoardNote: true,
  setBoardReview: true,
  setBoardFollowUp: true,
  foldNote: true,
  // ADR 0062: a member's own consent and prompt answers may arrive from outside the app.
  answerExpansion: true,
  answerProcessChange: true,
  answerPrompt: true,
  answerFrame: true,
  proposeProcessChange: true,
};

/** The write commands a guest respondent may send to their one invited artifact. */
export const GUEST_WRITE_COMMANDS: Readonly<Partial<Record<Command['type'], true>>> = {
  postNote: true,
  editNote: true,
  deleteNote: true,
  score: true,
  choose: true,
};

/** Per-command context: the host clock, and the relayer when a command arrived by relay. */
export interface CommandContext {
  readonly now: number;
  /** The agent or member that relayed a named person's command (ADR 0062). */
  readonly relayedBy?: string;
  /**
   * The keypair a newly recorded `visibility: 'listed'` decision carries (ADR 0072 §2). The
   * state host generates it before validating; the reducer stays deterministic from the event.
   */
  readonly catalogueKey?: CatalogueKeypair;
}

export function structureOfPlan(state: SessionState, id: string): StructurePlan | undefined {
  return state.string.structures.find((structure) => structure.id === id);
}

/**
 * Structures a `start` may name with a bare `structureId`. The engine holds no library (that is
 * what keeps it structure-agnostic): a caller that wants to run a structure it has not started
 * yet sends the `string` form, and `structureId` names one the session already carries.
 */
export function carriedStructure(state: SessionState, id: string): StructurePlan | undefined {
  return structureOfPlan(state, id);
}

/** The string entry currently running. */
export function currentEntry(state: SessionState): StringEntry | undefined {
  if (state.stringIndex === null) return undefined;
  return state.string.steps[state.stringIndex];
}

/** The structure currently running. */
export function currentStructure(state: SessionState): StructurePlan | undefined {
  if (!state.current) return undefined;
  return structureOfPlan(state, state.current.structureId);
}

/** The step the session is on. */
export function currentStep(state: SessionState): StepPlan | undefined {
  if (!state.current) return undefined;
  return currentStructure(state)?.steps[state.current.stepIndex];
}
