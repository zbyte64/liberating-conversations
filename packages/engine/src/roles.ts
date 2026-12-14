/**
 * The client rotation of a step that declares `roles` (a consulting trio, catalog §2.4).
 *
 * Each group works one client at a time: in round `r` the group's `r`-th member, in the
 * group's own order, is the client, and the others consult. A round past the group's size has
 * no client, so everybody waits. A group under two people has nobody to consult.
 *
 * These are pure functions of the plan and the group's members, so the engine (refusing a
 * client's write), the view (filtering what the client sees) and the facilitator's console
 * all derive the same answer without storing it.
 */
import type { StepPlan } from './model.js';

/** A person's part in a roles step: the client, a consultant, or waiting for the rotation. */
export type StepRole = 'client' | 'consultant' | 'waiting';

/** The client of a group this step, or `undefined` when the group has none. */
export function clientOfGroup(
  step: Pick<StepPlan, 'roles'>,
  members: readonly string[],
): string | undefined {
  if (step.roles === undefined || members.length < 2) return undefined;
  return members[step.roles.round - 1];
}

/**
 * The part `peer` plays in its group this step. `undefined` when the step declares no roles
 * or the peer is in no group in it.
 */
export function roleInGroup(
  step: Pick<StepPlan, 'roles'>,
  members: readonly string[],
  peer: string,
): StepRole | undefined {
  if (step.roles === undefined || !members.includes(peer)) return undefined;
  const client = clientOfGroup(step, members);
  if (client === undefined) return 'waiting';
  return client === peer ? 'client' : 'consultant';
}
