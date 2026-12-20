/**
 * Plain words for a cohort span on the room page: the waiting line a member sees between
 * their closed node and the next one, and the state/count labels in the facilitator overview.
 * Pure so the wording rules are unit-tested without a browser.
 */
import type { FlowView } from '@libcon/agent-peer';

export type CohortView = NonNullable<FlowView['cohort']>;
export type CohortNodeView = CohortView['nodes'][number];

/** "Ada", "Ada and Ben", "Ada, Ben and Cy": plain words for a list of names. */
export function nameList(names: readonly string[]): string {
  const clean = names.map((name) => name.trim()).filter((name) => name !== '');
  if (clean.length === 0) return '';
  if (clean.length === 1) return clean[0] ?? '';
  if (clean.length === 2) return `${clean[0]} and ${clean[1]}`;
  return `${clean.slice(0, -1).join(', ')} and ${clean.at(-1)}`;
}

/**
 * Why a member is waiting: "Waiting for Ada and Ben to finish their pair." Two names are a
 * pair (1-2-4-All's merge); any other count reads "group" so the sentence never lies.
 */
export function waitingSentence(waitingFor: readonly string[]): string {
  const names = waitingFor.map((name) => name.trim()).filter((name) => name !== '');
  if (names.length === 0) return '';
  const noun = names.length === 2 ? 'pair' : 'group';
  return `Waiting for ${nameList(names)} to finish their ${noun}.`;
}

/** True when this viewer's node has closed and its next node has not opened yet. */
export function isWaitingForNext(cohort: CohortView | null | undefined): boolean {
  if (!cohort || cohort.waitingFor.length === 0 || cohort.myNode === null) return false;
  return cohort.nodes.some((node) => node.id === cohort.myNode && node.state === 'closed');
}

/** The waiting line for a viewer, or empty when they are not waiting. */
export function waitingLine(cohort: CohortView | null | undefined): string {
  return isWaitingForNext(cohort) ? waitingSentence(cohort?.waitingFor ?? []) : '';
}

/** The state word for one node in the facilitator overview. */
export function nodeStateLabel(state: CohortNodeView['state']): string {
  switch (state) {
    case 'waiting':
      return 'Waiting for its group';
    case 'open':
      return 'Open';
    case 'closed':
      return 'Closed';
  }
}

/** The participation counts of one node, never its content. */
export function nodeCountsLabel(
  node: Pick<CohortNodeView, 'contributed' | 'done' | 'members'>,
): string {
  const total = node.members.length;
  return `${node.contributed} contributed · ${node.done} of ${total} done`;
}
