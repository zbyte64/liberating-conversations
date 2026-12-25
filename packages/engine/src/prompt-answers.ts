/**
 * Prompt-card targets (ADR 0056) and the scope each target's answers live in.
 *
 * A target is the running step's own card (`step`) or one card on the board (`note:<id>`). The
 * id is a note card's `noteId`, or `<artifactId>@<owner>` for a value that has no note id (a
 * single-value artifact: one value per owner), with `#<index>` for one entry of a list value
 * (each entry is its own card on the board). The step card's answers belong to the step
 * instance. A card's answers follow the card: a note's for the whole session, because a
 * `noteId` is kept across steps, carry-over and structures; a value's for its structure entry,
 * because the same artifact id and owner name a different value in the next entry.
 */
import type { PromptAnswerCard } from './model.js';

const NOTE_PREFIX = 'note:';

/** What a prompt target names. */
export type PromptTarget =
  | { readonly kind: 'step' }
  | { readonly kind: 'note'; readonly noteId: string }
  | {
      readonly kind: 'value';
      readonly artifactId: string;
      readonly owner: string;
      /** The entry of a list value, 0-based; absent for the value as one card. */
      readonly item?: number;
    };

/** Parse `step` or `note:<id>`; anything else is not a prompt target. */
export function parsePromptTarget(target: string): PromptTarget | null {
  if (target === 'step') return { kind: 'step' };
  if (!target.startsWith(NOTE_PREFIX)) return null;
  const id = target.slice(NOTE_PREFIX.length);
  if (!/^\S+$/.test(id)) return null;
  const at = id.indexOf('@');
  if (at === -1) return { kind: 'note', noteId: id };
  const artifactId = id.slice(0, at);
  const item = /#(\d{1,4})$/.exec(id);
  const owner = id.slice(at + 1, item === null ? undefined : item.index);
  if (artifactId === '' || owner === '') return null;
  return {
    kind: 'value',
    artifactId,
    owner,
    ...(item !== null ? { item: Number(item[1]) } : {}),
  };
}

/** The `note:<artifactId>@<owner>` target of a value whose owner changed socket id. */
export function renamedValueTarget(target: string, from: string, to: string): string {
  const parsed = parsePromptTarget(target);
  if (parsed?.kind !== 'value' || parsed.owner !== from) return target;
  const item = parsed.item === undefined ? '' : `#${parsed.item}`;
  return `${NOTE_PREFIX}${parsed.artifactId}@${to}${item}`;
}

/**
 * The identity of one prompt card's answers. A step card is one per step instance (entry,
 * step, round and, inside a cohort span, node); a board card is one per target, whichever
 * step it is answered in.
 */
export function promptCardKey(
  card: Pick<PromptAnswerCard, 'entry' | 'stepId' | 'round' | 'nodeId' | 'target'>,
): string {
  if (card.target.startsWith(NOTE_PREFIX)) return card.target;
  return [card.entry, card.stepId, card.round, card.nodeId ?? '', card.target].join('\u0000');
}

/**
 * The cards a new step instance keeps: the step card's answers end with their step, a note's
 * stay, and a value's stay until a new structure entry starts.
 */
export function promptCardsKept(
  cards: readonly PromptAnswerCard[],
  newEntry: boolean,
): PromptAnswerCard[] {
  return cards.filter((card) => {
    const target = parsePromptTarget(card.target);
    return target?.kind === 'note' || (target?.kind === 'value' && !newEntry);
  });
}
