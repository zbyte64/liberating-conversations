/**
 * The pure half of the motion grammar (catalog §2.3): which change moves what, and how a
 * cascade is paced. No DOM, no Motion, so the rules are unit-tested in node.
 */
import type { FlowView } from '@libcon/agent-peer';

/** The motion a view change gets (catalog §2.3). Only state changes move things. */
export type MotionKind = 'carry' | 'regroup' | 'none';

export type MotionView = Pick<FlowView, 'started' | 'stepId' | 'round' | 'myGroup'> & {
  /** The viewer's cohort node in a span; absent or null outside one. */
  readonly cohort?: { readonly myNode: string | null } | null;
};

const groupKey = (group: MotionView['myGroup']): string =>
  group === null ? '' : [...group.members].sort().join('\u0000');

/** Classify a view change: a new step carries cards, a new round, group or node regroups them. */
export function kindOf(previous: MotionView | null, next: MotionView): MotionKind {
  if (previous === null || !previous.started) return 'none';
  if (previous.stepId !== next.stepId) return 'carry';
  if (
    previous.round !== next.round ||
    groupKey(previous.myGroup) !== groupKey(next.myGroup) ||
    (previous.cohort?.myNode ?? '') !== (next.cohort?.myNode ?? '')
  ) {
    return 'regroup';
  }
  return 'none';
}

/** How long one released card takes to land on the wall, in seconds. */
export const CASCADE_LAND_S = 0.4;
const CASCADE_TOTAL_S = 1;
const STAGGER_MIN_S = 0.03;
const STAGGER_MAX_S = 0.05;

/**
 * The gap between two cards of a Chatterfall release, in seconds: 30–50 ms apart (catalog
 * §2.3), as wide as lets the whole wall land in about a second. A large wall keeps the 30 ms
 * floor and runs longer rather than turning into one flash.
 */
export function cascadeStep(count: number): number {
  if (count <= 1) return STAGGER_MAX_S;
  const fit = (CASCADE_TOTAL_S - CASCADE_LAND_S) / (count - 1);
  return Math.min(Math.max(fit, STAGGER_MIN_S), STAGGER_MAX_S);
}

/**
 * A memory of the keys a list has shown. Each call returns the keys that are new since the
 * previous call — none on the first, because what a person arrives to is not a change.
 */
export function arrivals(): (keys: Iterable<string>) => string[] {
  let known: ReadonlySet<string> | null = null;
  return (keys) => {
    const before = known;
    const now = new Set(keys);
    known = now;
    return before === null ? [] : [...now].filter((key) => !before.has(key));
  };
}
