/**
 * Ready-made process changes the facilitator console offers from `heatOf` (ADR 0064 §3).
 * Nothing is applied until the room agrees; `replies-off`, `extend` and a repair
 * `next-structure` are only suggestions the room can propose by consent.
 */
import type { FlowView } from '@libcon/agent-peer';

export interface HeatOffer {
  readonly id: string;
  readonly kind: 'replies-off' | 'extend' | 'next-structure';
  readonly label: string;
  readonly detail: string;
  readonly minutes?: number;
  readonly structureId?: string;
}

/** The counts as one plain line, for the compact console. */
export function heatSummary(heat: FlowView['heat']): string {
  const parts: string[] = [];
  if (heat.exchanges > 0)
    parts.push(`${heat.exchanges} exchange${heat.exchanges === 1 ? '' : 's'}`);
  if (heat.withheld > 0) parts.push(`${heat.withheld} withheld`);
  const needs = Object.entries(heat.flags).filter(([, count]) => count > 0);
  if (needs.length > 0) {
    parts.push(`flags: ${needs.map(([need, count]) => `${need} ${count}`).join(', ')}`);
  }
  if (heat.objections > 0) {
    parts.push(`${heat.objections} objection question${heat.objections === 1 ? '' : 's'}`);
  }
  if (heat.overrun > 0) parts.push(`${heat.overrun}s over`);
  if (heat.departures > 0) parts.push(`${heat.departures} left`);
  return parts.join(' · ');
}

/** Whether any heat count is above zero. */
export function hasHeat(heat: FlowView['heat']): boolean {
  return (
    heat.exchanges > 0 ||
    heat.withheld > 0 ||
    heat.objections > 0 ||
    heat.overrun > 0 ||
    heat.departures > 0 ||
    Object.values(heat.flags).some((count) => count > 0)
  );
}

/** The ready-made process changes offered for this view, when something is running hot. */
export function heatOffersFor(
  view: Pick<
    FlowView,
    | 'heat'
    | 'summary'
    | 'stepId'
    | 'stopped'
    | 'tempo'
    | 'cohort'
    | 'timerPolicy'
    | 'timerRunning'
    | 'timerPaused'
  >,
  availableStructureIds: readonly string[],
): HeatOffer[] {
  const offers: HeatOffer[] = [];
  const hot = view.heat.exchanges > 0 || view.heat.withheld > 0;
  if (hot && view.summary === null && view.stepId !== '' && !view.stopped) {
    offers.push({
      id: 'replies-off',
      kind: 'replies-off',
      label: 'Turn replies off for this step',
      detail: 'No one can reply to cards until this step ends; the next step restores replies.',
    });
  }
  if (
    hot &&
    view.summary === null &&
    view.stepId !== '' &&
    !view.stopped &&
    view.tempo === 'sync' &&
    view.cohort === null &&
    view.timerPolicy.extendable &&
    (view.timerRunning || view.timerPaused)
  ) {
    offers.push({
      id: 'extend',
      kind: 'extend',
      label: 'Extend this step by 5 minutes',
      detail: 'Adds five minutes to the step timer; the room agrees by consent.',
      minutes: 5,
    });
  }
  // ADR 0068 (repair structures) is not implemented, so no Empathy Circle exists in the
  // library today; offer it only when a structure with that id is actually available.
  if (
    availableStructureIds.includes('empathy-circle') &&
    view.summary !== null &&
    !view.summary.last &&
    view.stepId === ''
  ) {
    offers.push({
      id: 'next-structure-empathy',
      kind: 'next-structure',
      label: 'Run an Empathy Circle next',
      detail: 'A repair structure (ADR 0068): reflect, don’t advise. The room agrees by consent.',
      structureId: 'empathy-circle',
    });
  }
  return offers;
}
