/**
 * The completion projection (`libcon://progress`): who in the room has contributed, marked
 * themselves done, or already been nudged — counts only, never content. An agent may know
 * THAT someone contributed on every step, including an `agents-excluded` one; it never learns
 * WHAT they wrote. Counts are read from the full state (the engine's event stream is
 * room-wide), and nothing a value holds leaves this projection: no text, ids, options or
 * tallies.
 */
import { currentStep, type SessionState } from '@libcon/engine';

import type { FlowView, GateView } from './flow-session.js';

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

/** The current step's completion projection, as `libcon://progress` serves it. */
export interface StepProgress {
  readonly stepId: string;
  readonly stepTitle: string;
  readonly visibility: 'all' | 'group' | 'agents-excluded';
  readonly tempo: 'sync' | 'async';
  readonly gate: GateView | null;
  readonly members: readonly StepMemberProgress[];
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
  const step = currentStep(state);
  const stepId = view.stepId;
  const entry = state.stringIndex ?? 0;
  const gateState =
    step !== undefined && state.gate !== null && state.gate.stepId === step.id ? state.gate : null;
  const members = state.roster
    .filter((member) => !member.agent)
    .map((member): StepMemberProgress => ({
      peer: member.peer,
      name: member.name,
      invited: member.invited === true,
      present: present(member.peer),
      contributed: step === undefined ? 0 : contributedBy(state, step.id, member.peer),
      done: gateState?.done.includes(member.peer) ?? false,
      nudged:
        step !== undefined &&
        (member.nudgedSteps ?? []).some(
          (nudge) => nudge.entry === entry && nudge.stepId === step.id,
        ),
      lastDigestAt: member.lastDigestAt ?? null,
    }));
  return {
    stepId,
    stepTitle: view.stepTitle,
    visibility: view.visibility,
    tempo: view.tempo,
    gate: view.gate,
    members,
  };
}
