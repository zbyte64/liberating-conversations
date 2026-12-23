/**
 * Which process-change questions a given room view may ask (ADR 0054). The engine refuses the
 * ones that cannot run (async or unextendable timer, cohort repeat, next structure while an
 * agenda expansion is open), so the panel offers only the ones that will be accepted.
 */
import type { ProcessChangeKind } from '@libcon/engine';

export interface ProcessChangeOptionsInput {
  readonly stepId: string;
  readonly summary: {
    readonly last: boolean;
    readonly next: unknown;
    readonly nextBlocked?: string;
  } | null;
  readonly tempo: 'sync' | 'async';
  readonly timerPolicy: { readonly extendable: boolean };
  readonly timerRunning: boolean;
  readonly timerPaused: boolean;
  readonly cohort: unknown | null;
  readonly proposals: readonly { readonly kind?: string }[];
  readonly stopped: boolean;
}

export interface ProcessChangeChoice {
  readonly id: ProcessChangeKind;
  readonly label: string;
}

/** The kinds the room may ask on this step or summary, in the order shown. */
export function processChangeOptionsFor(view: ProcessChangeOptionsInput): ProcessChangeChoice[] {
  const onSummary = view.summary !== null && view.stepId === '';
  if (onSummary) {
    const summary = view.summary;
    if (summary === null || summary.last || view.stopped) return [];
    const choices: ProcessChangeChoice[] = [];
    const expansionOpen = view.proposals.some((proposal) => proposal.kind === 'agenda-expansion');
    if (summary.next !== null && summary.nextBlocked === undefined && !expansionOpen) {
      choices.push({ id: 'next-structure', label: 'Change the next structure' });
    }
    choices.push({ id: 'other', label: 'Other (record the agreement only)' });
    return choices;
  }
  if (view.stepId === '' || view.stopped) return [];
  const choices: ProcessChangeChoice[] = [];
  if (
    view.tempo === 'sync' &&
    view.cohort === null &&
    view.timerPolicy.extendable &&
    (view.timerRunning || view.timerPaused)
  ) {
    choices.push({ id: 'extend', label: 'Extend this step' });
  }
  choices.push({ id: 'skip', label: 'Skip this step' });
  if (view.cohort === null) choices.push({ id: 'repeat', label: 'Repeat this step' });
  choices.push({ id: 'other', label: 'Other (record the agreement only)' });
  return choices;
}

/** True when this peer may open the propose form on this view. */
export function canProposeProcessChange(
  view: ProcessChangeOptionsInput & {
    readonly agent: boolean;
    readonly capabilities: readonly string[];
  },
): boolean {
  return (
    !view.agent &&
    view.capabilities.includes('contribute') &&
    processChangeOptionsFor(view).length > 0
  );
}
