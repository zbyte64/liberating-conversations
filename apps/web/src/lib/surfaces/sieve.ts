/**
 * The pure rules of the spec sieve (Min Specs; catalog §Min Specs). The surface draws what these
 * return; keeping them here lets the rules be tested without a DOM.
 */

/** The Min Specs artifact ids the surface reads (`packages/structures/src/min-specs.ts`). */
export const PURPOSE_ID = 'purpose';
export const SPECS_ID = 'specs';
export const FIRST_STEP_ID = 'my-first-step';

/**
 * How the surface draws the specs. `list` collects them (no statuses declared); `sieve` keeps or
 * strikes them inside a group; `room` is the same sieve shared by the whole room.
 */
export type SieveMode = 'list' | 'sieve' | 'room';

/** The trimmed reason a person typed, or `undefined` when the field was left blank. */
export function reasonOf(raw: string): string | undefined {
  const text = raw.trim();
  return text === '' ? undefined : text;
}

/** The cards that are still standing, and the struck ones, each keeping the order it came in. */
export function splitStruck<T extends { readonly status?: string }>(
  cards: readonly T[],
  struck: string | undefined,
): { live: T[]; struck: T[] } {
  const live: T[] = [];
  const dead: T[] = [];
  for (const card of cards) {
    if (struck !== undefined && card.status === struck) dead.push(card);
    else live.push(card);
  }
  return { live, struck: dead };
}

/**
 * Whether a card's owner is shown to me: everybody's on a step the room shares, otherwise mine
 * and my group's (the same rule the template boards use).
 */
export function shownTo(
  owner: string,
  me: string,
  members: readonly string[],
  everyone: boolean,
): boolean {
  return everyone || owner === me || members.includes(owner);
}

/** A count with its noun, singular for one: "1 max spec", "2 max specs". */
function countOf(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

/**
 * Which sieve the step draws: the commitment step always reads the room's surviving minimum
 * list; a step with statuses is the room's or the group's sieve; otherwise the carried list
 * belongs to the room once it reaches the final shared step, and is a fresh list before that.
 */
export function sieveMode(options: {
  readonly statuses: readonly string[] | undefined;
  readonly everyone: boolean;
  readonly carried: boolean;
  readonly commitmentStep: boolean;
}): SieveMode {
  if (options.commitmentStep) return 'room';
  if (options.statuses !== undefined) return options.everyone ? 'room' : 'sieve';
  return options.everyone && options.carried ? 'room' : 'list';
}

/** The counter line: N max specs, and once the sieve runs, M min specs (the room's line is M). */
export function counterText(mode: SieveMode, total: number, live: number): string {
  if (mode === 'room') return countOf(live, 'min spec');
  if (mode === 'sieve') return `${countOf(total, 'max spec')} → ${countOf(live, 'min spec')}`;
  return countOf(total, 'max spec');
}
