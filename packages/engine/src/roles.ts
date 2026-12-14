/**
 * The client part of a step that declares `roles`.
 *
 * `rotate` (a consulting trio, catalog §2.4): each group works one client at a time. In round
 * `r` the group's `r`-th member, in the group's own order, is the client, and the others
 * consult. A round past the group's size has no client, so everybody waits. A group under two
 * people has nobody to consult.
 *
 * `chosen` (catalog §1): the round's spotlight decides. Its client and consultants
 * have their roles wherever they sit; everybody else in a group observes.
 *
 * These are pure functions of the plan, the group's members and (for `chosen`) the round's
 * spotlight, so the engine (refusing a client's write), the view (filtering what the client
 * sees) and the facilitator's console all derive the same answer without storing it.
 */
import type { Spotlight, StepPlan } from './model.js';

/** A person's part in a roles step: a client, a consultant, an observer, or waiting for the rotation. */
export type StepRole = 'client' | 'consultant' | 'waiting' | 'observer';

/** The client of a group this step, or `undefined` when the group has none. */
export function clientOfGroup(
  step: Pick<StepPlan, 'roles'>,
  members: readonly string[],
): string | undefined {
  if (step.roles?.pick !== 'rotate' || members.length < 2) return undefined;
  return members[step.roles.round - 1];
}

/**
 * The spotlight that governs a step's roles: the record for the step's round. `undefined` when
 * the step chooses no spotlight (`rotate`, no roles) or chooses every round's client
 * (`round` 0), which no single round governs.
 */
export function spotlightOfStep(
  step: Pick<StepPlan, 'roles'>,
  spotlights: readonly Spotlight[],
  stringIndex: number,
): Spotlight | undefined {
  if (step.roles?.pick !== 'chosen' || step.roles.round === 0) return undefined;
  return spotlights.find(
    (spotlight) => spotlight.stringIndex === stringIndex && spotlight.round === step.roles?.round,
  );
}

/**
 * The part `peer` plays this step. A `chosen` step seats the spotlight's client and consultants
 * whether or not they are in a group (a `without: 'spotlight'` grouping leaves them out), so a
 * peer is `observer` only when it is in a group. `undefined` when the step declares no roles or
 * the peer has no part in it.
 */
export function roleInGroup(
  step: Pick<StepPlan, 'roles'>,
  members: readonly string[],
  peer: string,
  spotlight?: Spotlight,
): StepRole | undefined {
  if (step.roles === undefined) return undefined;
  if (step.roles.pick === 'chosen') {
    if (spotlight?.client === peer) return 'client';
    if (spotlight?.consultants.includes(peer)) return 'consultant';
    return members.includes(peer) ? 'observer' : undefined;
  }
  if (!members.includes(peer)) return undefined;
  const client = clientOfGroup(step, members);
  if (client === undefined) return 'waiting';
  return client === peer ? 'client' : 'consultant';
}
