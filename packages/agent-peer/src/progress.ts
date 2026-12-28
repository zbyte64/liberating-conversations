/**
 * The completion projection (`libcon://progress`): who in the room has contributed, marked
 * themselves done, or already been nudged — counts only, never content. An agent may know
 * THAT someone contributed on every step, including an `agents-excluded` one; it never learns
 * WHAT they wrote. Counts are read from the full state (the engine's event stream is
 * room-wide), and nothing a value holds leaves this projection: no text, ids, options or
 * tallies.
 */
import { currentStep, isAssemblyMember, isGuestMember, type SessionState } from '@libcon/engine';

import type { FlowView, GateView } from './view/types.js';

/** One human member's progress in the current step. */
export interface StepMemberProgress {
  readonly peer: string;
  readonly name: string;
  /** True while a personally invited member has not joined yet. */
  readonly invited: boolean;
  /** True while the member is on the relay now; false in headless mode. */
  readonly present: boolean;
  /** Count of this member's live values in the current step's artifacts (any kind). */
  readonly contributed: number;
  /** True when the member marked themself done with the current async gate. */
  readonly done: boolean;
  /** True when a steward already nudged the member in this step run. */
  readonly nudged: boolean;
  /** Host-clock timestamp of the member's last digest, or null when none was sent. */
  readonly lastDigestAt: number | null;
}

/** One guest respondent's progress: whether they answered and whether they consented. */
export interface StepGuestProgress {
  readonly peer: string;
  readonly name: string;
  readonly answered: boolean;
  readonly consented: boolean;
}

/** The current step's completion projection, as `libcon://progress` serves it. */
/** One kept entry whose review date has come (ADR 0051): ids and date, no text. */
export interface DueReviewProgress {
  readonly boardId: string;
  readonly noteId: string;
  readonly review: string;
}

export interface StepProgress {
  readonly stepId: string;
  readonly stepTitle: string;
  readonly visibility: 'all' | 'group' | 'agents-excluded';
  readonly tempo: 'sync' | 'async';
  readonly gate: GateView | null;
  readonly members: readonly StepMemberProgress[];
  /** Guests are listed apart from members: outside the room, never counted in quorums. */
  readonly guests: readonly StepGuestProgress[];
  /** Kept entries whose review date has come, as the host last surfaced (ADR 0051). */
  readonly dueForReview: readonly DueReviewProgress[];
}

/**
 * How many live values of the current step's artifacts belong to `member`. A group-scoped
 * value counts for each member of its group, the way the gate quorum attributes it; held
 * values still count (their number says that a person contributed, never what they wrote).
 */
function contributedBy(state: SessionState, stepId: string, peer: string): number {
  let count = 0;
  for (const value of state.artifacts) {
    if (value.stepId !== stepId || value.deleted === true) continue;
    if (value.owner === peer) {
      count += 1;
      continue;
    }
    if (value.scope === 'group') {
      const node = state.cohorts?.nodes.find((candidate) => candidate.id === value.owner);
      if (node !== undefined) {
        if (node.members.includes(peer)) count += 1;
        continue;
      }
      const group = state.groups.find((candidate) => candidate.id === value.owner);
      if (group?.members.includes(peer)) count += 1;
    }
  }
  return count;
}

/**
 * Derive the completion projection for the running step from the state and the viewer's view.
 * `present` reports who is on the relay now (a bridge wires its presence; headless reports
 * false for every human). Humans only: agents are never listed.
 */
export function progressOf(
  state: SessionState,
  view: FlowView,
  present: (peer: string) => boolean = () => false,
): StepProgress {
  const structure = state.current
    ? state.string.structures.find((candidate) => candidate.id === state.current?.structureId)
    : undefined;
  const step =
    structure?.steps.find((candidate) => candidate.id === view.stepId) ?? currentStep(state);
  const stepId = view.stepId;
  const entry = state.stringIndex ?? 0;
  const span = state.cohorts;
  const stepIndex =
    step === undefined || structure === undefined
      ? -1
      : structure.steps.findIndex((candidate) => candidate.id === step.id);
  const viewerNode =
    span !== null && view.cohort !== null && view.cohort.myNode !== null
      ? span.nodes.find((candidate) => candidate.id === view.cohort?.myNode)
      : undefined;
  const nodeAtStep = (peer: string) =>
    span === null || stepIndex < 0
      ? undefined
      : span.nodes.find(
          (candidate) => candidate.stepIndex === stepIndex && candidate.members.includes(peer),
        );
  const gateState =
    step !== undefined && state.gate !== null && state.gate.stepId === step.id ? state.gate : null;
  // Participation (ADR 0073 §2): progress counts the room's deciding members.
  const humans = state.roster.filter(
    (member) => isAssemblyMember(state, member) && !isGuestMember(member),
  );
  const listed =
    viewerNode === undefined
      ? humans
      : humans.filter((member) => viewerNode.members.includes(member.peer));
  const members = listed.map((member): StepMemberProgress => {
    const node = span === null ? undefined : nodeAtStep(member.peer);
    return {
      peer: member.peer,
      name: member.name,
      invited: member.invited === true,
      present: present(member.peer),
      contributed: step === undefined ? 0 : contributedBy(state, step.id, member.peer),
      done:
        node !== undefined
          ? node.gate.done.includes(member.peer)
          : (gateState?.done.includes(member.peer) ?? false),
      nudged:
        step !== undefined &&
        (member.nudgedSteps ?? []).some(
          (nudge) => nudge.entry === entry && nudge.stepId === step.id,
        ),
      lastDigestAt: member.lastDigestAt ?? null,
    };
  });
  const guests = state.roster
    .filter((member) => isGuestMember(member))
    .map((member): StepGuestProgress => ({
      peer: member.peer,
      name: member.name,
      answered: step !== undefined && contributedBy(state, step.id, member.peer) > 0,
      consented: member.guest?.consentedAt !== undefined,
    }));
  return {
    stepId,
    stepTitle: view.stepTitle,
    visibility: view.visibility,
    tempo: view.tempo,
    gate: view.gate,
    members,
    guests,
    dueForReview: (view.dueForReview ?? []).map((entry) => ({
      boardId: entry.boardId,
      noteId: entry.noteId,
      review: entry.review,
    })),
  };
}
