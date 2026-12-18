/**
 * Budget dot voting (ADR 0035 §12). A `votes` declaration whose `step` is above 1 spends
 * points in chips of `step` each: `{ allocation: 100, step: 10 }` is a $100 budget in $10
 * chips. Plain dot votes (`step` 1) keep dot counts and the word "Dot".
 */

export interface BudgetVotes {
  readonly jar?: number;
  readonly step?: number;
  readonly maxPerEntry?: number;
}

export interface BudgetDot {
  readonly forOwner: string;
  readonly forId: string;
  readonly forNote?: string;
  readonly points: number;
}

export interface BudgetTarget {
  readonly forOwner: string;
  readonly forId: string;
  readonly forNote?: string;
}

export interface BudgetState {
  /** True when a dot is worth more than one point: the vote is a budget in chips. */
  readonly budget: boolean;
  /** Points one dot is worth. */
  readonly step: number;
  /** Total points this person may spend. */
  readonly allocation: number;
  /** Points this person has spent. */
  readonly spent: number;
  /** Points this person may still spend. */
  readonly remaining: number;
  /** Whole chips this person may still place. */
  readonly dotsLeft: number;
  /** The button label for one chip: '$10 chip' for a budget, 'Dot' for a plain vote. */
  readonly chipLabel: string;
  /** 'spent $40 of $100' for a budget. */
  readonly spentLabel: string;
  /** '$60 remaining' for a budget. */
  readonly remainingLabel: string;
  /** The points one entry may take, when capped. */
  readonly maxPerEntry: number | null;
}

const DEFAULT_ALLOCATION = 3;

/** Amounts are shown as points of a budget: `$10`, `$0`. */
export function formatPoints(points: number): string {
  return `$${points}`;
}

/** Whether a dot names the same target: a note card also names its note. */
export function sameTarget(
  dot: { readonly forOwner: string; readonly forId: string; readonly forNote?: string },
  target: BudgetTarget,
): boolean {
  return (
    dot.forOwner === target.forOwner && dot.forId === target.forId && dot.forNote === target.forNote
  );
}

/** The points a person's dots put on one target. */
export function pointsOn(dots: readonly BudgetDot[], target: BudgetTarget): number {
  return dots.filter((dot) => sameTarget(dot, target)).reduce((sum, dot) => sum + dot.points, 0);
}

/** The budget state of one votes declaration and the dots this person has cast. */
export function budgetState(
  votes: BudgetVotes | undefined,
  myDots: readonly BudgetDot[],
): BudgetState {
  const step = Math.max(1, votes?.step ?? 1);
  const allocation = votes?.jar ?? DEFAULT_ALLOCATION;
  const budget = step > 1;
  const spent = myDots.reduce((sum, dot) => sum + dot.points, 0);
  const remaining = Math.max(0, allocation - spent);
  const dotsLeft = Math.floor(remaining / step);
  return {
    budget,
    step,
    allocation,
    spent,
    remaining,
    dotsLeft,
    chipLabel: budget ? `${formatPoints(step)} chip` : 'Dot',
    spentLabel: budget
      ? `spent ${formatPoints(spent)} of ${formatPoints(allocation)}`
      : `${spent} of ${allocation} dots spent`,
    remainingLabel: budget
      ? `${formatPoints(remaining)} remaining`
      : `${dotsLeft} ${dotsLeft === 1 ? 'dot' : 'dots'} remaining`,
    maxPerEntry: votes?.maxPerEntry ?? null,
  };
}

/** Whether this person may add another chip to one target. */
export function canAddOn(
  state: BudgetState,
  myDots: readonly BudgetDot[],
  target: BudgetTarget,
): boolean {
  if (state.remaining < state.step) return false;
  if (state.maxPerEntry === null) return true;
  return pointsOn(myDots, target) + state.step <= state.maxPerEntry;
}
