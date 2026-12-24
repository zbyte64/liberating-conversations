/**
 * The pure rules of the reckoning board (Creative Destruction; contract §2). The board draws what
 * these return; keeping them here lets the rules be tested without a DOM.
 */
import type { BoardCard } from './board';

/** The Creative Destruction artifact ids the board reads (`packages/structures/src/creative-destruction.ts`). */
export const WORST_ID = 'worst';
export const WAYS_ID = 'ways';
export const FIRST_STEPS_ID = 'first-steps';

/** The statuses a way can carry (the declarations' `statuses`). */
export const WE_DO = 'we-do';
export const STOP = 'stop';

/** The three columns, left to right: "Guarantees failure", "We do this", "Stop doing". */
export type Column = 'left' | 'middle' | 'right';
export type Columns = Readonly<Record<Column, boolean>>;

/**
 * Which columns a step draws. Left holds the ways nobody has marked; it is drawn until the step
 * marks or carries stops. Middle holds "we do this"; it is drawn where the step marks it, carries
 * it, or where it marks stops (the destruction step keeps the we-do ways in the middle). Right
 * holds "stop doing"; it is drawn where the step marks stops, carries stops, or holds stopped ways.
 */
export function columnsDrawn(
  declared: readonly string[],
  cards: readonly { readonly status?: string }[],
  carried: readonly string[] = [],
): Columns {
  const hasWeDo = cards.some((card) => card.status === WE_DO);
  const hasStop = cards.some((card) => card.status === STOP);
  const marksStop = declared.includes(STOP);
  const carriesStop = carried.includes(STOP) && !declared.includes(WE_DO);
  return {
    left: !hasStop && !marksStop && !carriesStop,
    middle: hasWeDo || declared.includes(WE_DO) || marksStop,
    right: marksStop || hasStop || carriesStop,
  };
}

/** The column a way sits in: stopped ways go right, we-do ways middle, the rest the first drawn column. */
export function columnOf(status: string | undefined, drawn: Columns): Column {
  if (status === STOP) return 'right';
  if (status === WE_DO) return 'middle';
  return drawn.left ? 'left' : 'middle';
}

/**
 * Each stopped way's first steps, in the order they were written. A first step hangs on a way;
 * when that way is no longer stopped it is not drawn (it returns with the way).
 */
export function firstStepsByWay(
  stopped: readonly BoardCard[],
  steps: readonly BoardCard[],
): Map<string, BoardCard[]> {
  const byWay = new Map<string, BoardCard[]>(stopped.map((card) => [card.noteId, []]));
  for (const step of steps) {
    byWay.get(step.attachedTo ?? '')?.push(step);
  }
  return byWay;
}

/**
 * Whether this person may add, edit and tear the cards of an artifact. A marking artifact
 * (`statuses` declared) is marked, not written; the room's shared step (`all`) is read only.
 */
export function writable(
  statuses: readonly string[] | undefined,
  groupingKind: string | undefined,
): boolean {
  return statuses === undefined && groupingKind !== 'all';
}
