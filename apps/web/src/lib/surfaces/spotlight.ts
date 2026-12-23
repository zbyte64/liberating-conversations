/**
 * The pure parts of the Wise Crowds stage (Phase 8): which part of the structure a step is, the
 * client queue of the rounds, and where the consultant chairs sit round the stage.
 *
 * The step ids are the definition's (`reflect`, `select`, `r{n}-pick`, `r{n}-share`,
 * `r{n}-consult`, `r{n}-satellites`, `r{n}-takeaways`); a surface reads the step it is on, so
 * the layout never depends on the step's title.
 */

import type { BoardCard } from './board';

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

/**
 * Whether a card belongs to the current round's cards: rounds carry cards forward under the
 * same artifact id, so the pad of one round filters to cards born in one of its steps
 * (`r{n}-…`: advice in consult, takeaways at the turn-back). Round 0 (reflect, select, cover)
 * keeps every card.
 */
export function inRound<T extends { readonly bornStepId: string }>(
  cards: readonly T[],
  round: number,
): readonly T[] {
  if (round <= 0) return cards;
  const prefix = `r${round}-`;
  return cards.filter((card) => card.bornStepId.startsWith(prefix));
}

/** The viewer's own challenge born in Reflect, and any carried-in challenge shown read-only. */
export function ownChallengeOf(
  cards: readonly BoardCard[],
  ownPeerId: string,
  stepId: string,
): { readonly mine?: BoardCard; readonly carried: readonly BoardCard[] } {
  const own = cards.filter((card) => card.owner === ownPeerId);
  const mine = own.find((card) => card.bornStepId === stepId);
  return {
    ...(mine !== undefined ? { mine } : {}),
    carried: own.filter((card) => card !== mine),
  };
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

/**
 * The seats of an open circle (ADR 0035 §13): evenly spaced around a ring, starting at the top,
 * so a full circle reads as a room and a missing chair is visible from its gap.
 */
export function seatCircle(count: number): Seat[] {
  if (count <= 0) return [];
  return Array.from({ length: count }, (_, index) => {
    const angle = -Math.PI / 2 + (index * Math.PI * 2) / count;
    return {
      x: 0.5 + 0.36 * Math.cos(angle),
      y: 0.5 + 0.36 * Math.sin(angle),
    };
  });
}

/** One chair around an open circle: filled by a person or empty. */
export interface SeatChair {
  readonly index: number;
  readonly peer?: string;
  readonly name?: string;
  readonly mine: boolean;
}

/** The open-seat circle's state, derived from the view and the viewer's standing. */
export interface OpenSeatsState {
  readonly seats: number;
  readonly chairs: readonly SeatChair[];
  readonly filled: number;
  readonly seatsLeft: number;
  /** The names of the people seated now, in seat order. */
  readonly seatedNames: readonly string[];
  /** Why the viewer cannot take a bound seat, when the record allows someone else (ADR 0055). */
  readonly reservedText?: string;
  readonly full: boolean;
  readonly mine: boolean;
  /** True when the circle is full: the seated are asked to free a chair for a waiting person. */
  readonly promptFree: boolean;
  readonly canTake: boolean;
  readonly canLeave: boolean;
  /** A facilitator may free a seated person's chair (for somebody who is away). */
  readonly canFree: boolean;
}

/** The inputs the open-seat state needs from a `FlowView` (pure, so it is unit-tested). */
export interface OpenSeatsInput {
  readonly seats: number;
  readonly seated: readonly string[];
  readonly ownPeerId: string;
  /** True when the viewer is an agent: agents observe and never sit (ADR 0035 §13). */
  readonly agent: boolean;
  readonly canFacilitate: boolean;
  /** Peers known to be agents, filtered out even if a stale state named them. */
  readonly agentPeers: readonly string[];
  /** The people the record allows into this seat (`sameAs`, ADR 0055). */
  readonly only?: readonly string[];
  readonly nameOf: (peer: string) => string;
}

/** The sentence a bound open seat shows when the viewer cannot sit in it (ADR 0055). */
export function openSeatsReservedText(input: {
  readonly only?: readonly string[];
  readonly nameOf: (peer: string) => string;
}): string | undefined {
  if (input.only === undefined) return undefined;
  if (input.only.length === 0)
    return 'No one can sit here. The facilitator can finish this structure.';
  const names = [...new Set(input.only.map(input.nameOf))];
  return `Only ${names.join(' or ')} can sit here.`;
}

/** Derive the chair circle, controls and full-circle prompt from the open-seat view. */
export function openSeatsState(input: OpenSeatsInput): OpenSeatsState {
  const agents = new Set(input.agentPeers);
  const seated = input.seated.filter((peer) => !agents.has(peer));
  const seats = Math.max(0, input.seats);
  const filled = Math.min(seated.length, seats);
  const mine = !input.agent && seated.includes(input.ownPeerId);
  const full = seats > 0 && seated.length >= seats;
  const allowed = input.only === undefined || input.only.includes(input.ownPeerId);
  const seatsLeft = Math.max(0, seats - seated.length);
  const reservedText = openSeatsReservedText({
    ...(input.only !== undefined ? { only: input.only } : {}),
    nameOf: input.nameOf,
  });
  const chairs: SeatChair[] = Array.from({ length: seats }, (_, index) => {
    const peer = seated[index];
    if (peer === undefined) return { index, mine: false };
    return {
      index,
      peer,
      name: input.nameOf(peer),
      mine: !input.agent && peer === input.ownPeerId,
    };
  });
  return {
    seats,
    chairs,
    filled,
    seatsLeft,
    seatedNames: seated.map(input.nameOf),
    ...(reservedText !== undefined && !mine ? { reservedText } : {}),
    full,
    mine,
    promptFree: full,
    canTake: !input.agent && !mine && !full && seats > 0 && allowed,
    canLeave: !input.agent && mine,
    canFree: !input.agent && input.canFacilitate && seated.length > 0,
  };
}
