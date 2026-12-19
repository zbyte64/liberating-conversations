// Pure helpers for the Troika seat map (contract §3): which phase a round step is in, and where
// each chair sits on the square table. No DOM, so the node-environment tests can load it.

export type Phase = 'present' | 'questions' | 'consult' | 'takeaways';

export const PHASES: readonly Phase[] = ['present', 'questions', 'consult', 'takeaways'];

/** The strip's words: the consult phase is "Turned", the client's turned back. */
export const PHASE_LABEL: Record<Phase, string> = {
  present: 'Present',
  questions: 'Questions',
  consult: 'Turned',
  takeaways: 'Takeaways',
};

/** A round step's phase from its id (`r2-consult` → `consult`); `null` for reflect and plenary. */
export function phaseOf(stepId: string): Phase | null {
  const match = /-(present|questions|consult|takeaways)$/.exec(stepId);
  return match === null ? null : (match[1] as Phase);
}

/** The round number of a round step (`r2-takeaways` → 2); `null` for reflect and plenary. */
export function roundOf(stepId: string): number | null {
  const match = /^r(\d+)-/.exec(stepId);
  return match === null ? null : Number(match[1]);
}

export interface Seat {
  readonly peer: string;
  /** The chair's label: the first name only (catalog §2.1 names live on chairs, not cards). */
  readonly label: string;
  readonly isClient: boolean;
  /** Chair centre as fractions of the table, 0–1. */
  readonly x: number;
  readonly y: number;
}

const RADIUS = 0.36;

/** Chairs round a table, the first at the top and the rest clockwise, in group order. */
export function seatsOf(
  people: readonly { readonly peer: string; readonly name: string }[],
  client: string | undefined,
): Seat[] {
  return people.map((person, index) => {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / people.length;
    return {
      peer: person.peer,
      label: person.name.trim().split(/\s+/)[0] ?? '',
      isClient: person.peer === client,
      x: 0.5 + RADIUS * Math.cos(angle),
      y: 0.5 + RADIUS * Math.sin(angle),
    };
  });
}
