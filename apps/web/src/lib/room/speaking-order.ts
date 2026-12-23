/**
 * The speaking-order companion's view model (ADR 0052): pure values the strip renders and
 * its buttons send. It reads the room's active turn and the step's pre-armed declaration; it
 * never decides the order, only shows it. Amber marks the current speaker's timer because
 * amber means "now"; note inks still mean the author.
 */
import type { FlowView } from '@libcon/agent-peer';

/** One seat in the spoken round's order. */
export interface SpeakingSeat {
  readonly peer: string;
  readonly name: string;
  readonly state: 'done' | 'now' | 'next' | 'later';
  readonly passed: boolean;
}

/** What the speaking-order strip shows and allows for one viewer. */
export interface SpeakingOrderModel {
  readonly active: boolean;
  readonly preArmed: boolean;
  readonly seats: readonly SpeakingSeat[];
  readonly now: SpeakingSeat | null;
  readonly next: SpeakingSeat | null;
  /** "Kim" or "Kim, then Diego"; empty when nobody is next to speak. */
  readonly phrase: string;
  readonly mineNow: boolean;
  readonly mineNext: boolean;
  readonly canPass: boolean;
  readonly canDone: boolean;
  readonly canStart: boolean;
  readonly canStop: boolean;
  /** Facilitator may advance a silent speaker only once the per-speaker timer ran out. */
  readonly canAdvanceSilent: boolean;
  readonly timed: boolean;
  readonly seconds: number | null;
  /** Current speaker's timer as this browser shows it now (ms); null without a timer. */
  readonly liveMs: number | null;
  readonly noPass: boolean;
  readonly direction: 1 | -1;
  readonly roundId: number | null;
  readonly starterName: string | null;
  readonly passes: readonly string[];
  /** Pre-armed settings from the step declaration, when no round is active. */
  readonly startSeconds: number | null;
  readonly startNoPass: boolean;
}

export interface SpeakingOrderInput {
  readonly turn: FlowView['turn'];
  readonly speakingOrder: FlowView['speakingOrder'];
  readonly roster: FlowView['roster'];
  readonly ownPeerId: string;
  readonly canFacilitate: boolean;
  /** The current speaker's timer as this browser shows it now (ms). */
  readonly liveMs?: number | null;
}

function nameOf(roster: FlowView['roster'], peer: string): string {
  return roster.find((member) => member.peer === peer)?.name ?? peer;
}

/** How the strip presents itself: full when active/pre-armed, a disclosure, or hidden. */
export type SpeakingOrderMode = 'active' | 'prearmed' | 'disclosure' | 'hidden';

/** The companion's state for this viewer. */
export function speakingOrderOf(input: SpeakingOrderInput): SpeakingOrderModel {
  const { turn, speakingOrder, roster, ownPeerId, canFacilitate } = input;
  const startSeconds = speakingOrder?.seconds ?? null;
  const startNoPass = speakingOrder?.noPass ?? false;
  if (turn === null) {
    return {
      active: false,
      preArmed: speakingOrder !== null,
      seats: [],
      now: null,
      next: null,
      phrase: '',
      mineNow: false,
      mineNext: false,
      canPass: false,
      canDone: false,
      canStart: canFacilitate,
      canStop: false,
      canAdvanceSilent: false,
      timed: false,
      seconds: null,
      liveMs: null,
      noPass: startNoPass,
      direction: 1,
      roundId: null,
      starterName: null,
      passes: [],
      startSeconds,
      startNoPass,
    };
  }
  const seats: SpeakingSeat[] = turn.order.map((peer, index) => {
    const state: SpeakingSeat['state'] =
      index < turn.index
        ? 'done'
        : index === turn.index
          ? 'now'
          : index === turn.index + 1
            ? 'next'
            : 'later';
    return {
      peer,
      name: nameOf(roster, peer),
      state,
      passed: turn.passes.includes(peer),
    };
  });
  const now = seats.find((seat) => seat.state === 'now') ?? null;
  const next = seats.find((seat) => seat.state === 'next') ?? null;
  const phrase = now === null ? '' : next === null ? now.name : `${now.name}, then ${next.name}`;
  const timed = turn.seconds !== undefined && turn.remainingMs !== null;
  const liveMs = timed ? Math.max(0, input.liveMs ?? turn.remainingMs ?? 0) : null;
  const mineNow = now?.peer === ownPeerId;
  return {
    active: true,
    preArmed: false,
    seats,
    now,
    next,
    phrase,
    mineNow,
    mineNext: next?.peer === ownPeerId,
    canPass: mineNow && !turn.noPass,
    canDone: mineNow,
    canStart: false,
    canStop: canFacilitate,
    canAdvanceSilent: canFacilitate && !mineNow && timed && liveMs !== null && liveMs <= 0,
    timed,
    seconds: turn.seconds ?? null,
    liveMs,
    noPass: turn.noPass,
    direction: turn.direction,
    roundId: turn.id,
    starterName: nameOf(roster, turn.starter),
    passes: [...turn.passes],
    startSeconds,
    startNoPass,
  };
}

/**
 * The strip's presentation: full while a round runs or the step declares a round; otherwise a
 * one-line disclosure for a facilitator (so the strip does not take board space where no
 * spoken round is planned), and hidden for everyone else.
 */
export function speakingOrderModeOf(model: SpeakingOrderModel): SpeakingOrderMode {
  if (model.active) return 'active';
  if (model.preArmed) return 'prearmed';
  if (model.canStart) return 'disclosure';
  return 'hidden';
}
