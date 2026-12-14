/**
 * The pure parts of the Wise Crowds stage (Phase 8): which part of the structure a step is, the
 * client queue of the rounds, and where the consultant chairs sit round the stage.
 *
 * The step ids are the definition's (`reflect`, `select`, `r{n}-pick`, `r{n}-share`,
 * `r{n}-consult`, `r{n}-satellites`, `r{n}-takeaways`); a surface reads the step it is on, so
 * the layout never depends on the step's title.
 */

export type StageKind =
  'reflect' | 'select' | 'pick' | 'share' | 'consult' | 'satellites' | 'takeaways' | 'other';

export interface StageStep {
  readonly kind: StageKind;
  /** The round of a round step (1-based); 0 for the steps before the rounds. */
  readonly round: number;
}

const ROUND_KINDS = ['pick', 'share', 'consult', 'satellites', 'takeaways'] as const;
const ROUND_STEP = /^r(\d+)-([a-z]+)$/;

/** The part of the structure a step id names; `other` for a step the stage does not draw. */
export function stageOf(stepId: string): StageStep {
  if (stepId === 'reflect' || stepId === 'select') return { kind: stepId, round: 0 };
  const match = ROUND_STEP.exec(stepId);
  const kind = ROUND_KINDS.find((candidate) => candidate === match?.[2]);
  if (match === null || kind === undefined) return { kind: 'other', round: 0 };
  return { kind, round: Number(match[1]) };
}

/** How many rounds a structure's steps run: one `r{n}-pick` per round. */
export function roundCount(stepIds: readonly string[]): number {
  return stepIds.filter((id) => /^r\d+-pick$/.test(id)).length;
}

export interface QueueItem {
  readonly round: number;
  /** The round's client's name, or `null` while the facilitator has not chosen one. */
  readonly name: string | null;
  readonly state: 'done' | 'current' | 'next';
}

/** The client queue: one item per round, marked done, current or next against the step's round. */
export function clientQueue(
  rounds: number,
  spotlights: readonly { readonly round: number; readonly client?: string }[],
  current: number,
  nameOf: (peer: string) => string,
): QueueItem[] {
  return Array.from({ length: rounds }, (_, index) => {
    const round = index + 1;
    const client = spotlights.find((spotlight) => spotlight.round === round)?.client;
    const state = round < current ? 'done' : round === current ? 'current' : 'next';
    return { round, name: client === undefined ? null : nameOf(client), state };
  });
}

export interface Seat {
  /** 0–1 of the stage's width and height. */
  readonly x: number;
  readonly y: number;
}

/**
 * The consultant seats on the arc under the client's chair: the ends sit higher than the middle,
 * so three consultants lean in towards the challenge. Symmetric about the middle of the stage.
 */
export function arcSeats(count: number): Seat[] {
  return Array.from({ length: count }, (_, index) => {
    const u = count === 1 ? 0 : (2 * index) / (count - 1) - 1;
    return { x: 0.5 + 0.36 * u, y: 0.72 + 0.1 * (1 - u * u) };
  });
}
