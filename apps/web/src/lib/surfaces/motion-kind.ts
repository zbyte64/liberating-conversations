import type { FlowView } from '@libcon/agent-peer';

/** The motion a view change gets (catalog §2.3). Only state changes move things. */
export type MotionKind = 'carry' | 'regroup' | 'none';

export type MotionView = Pick<FlowView, 'started' | 'stepId' | 'round' | 'myGroup'>;

const groupKey = (group: MotionView['myGroup']): string =>
  group === null ? '' : [...group.members].sort().join('\u0000');

/** Classify a view change: a new step carries cards, a new round or group regroups them. */
export function kindOf(previous: MotionView | null, next: MotionView): MotionKind {
  if (previous === null || !previous.started) return 'none';
  if (previous.stepId !== next.stepId) return 'carry';
  if (previous.round !== next.round || groupKey(previous.myGroup) !== groupKey(next.myGroup)) {
    return 'regroup';
  }
  return 'none';
}
