/**
 * Reply stacking for a note board: a card whose `replyTo` names another shown card sits under
 * that card's root, in posting order. A reply whose parent is missing (or a cycle) is a root,
 * so no card is ever dropped from the board.
 */

export interface ReplyableCard {
  readonly noteId: string;
  readonly replyTo?: string;
}

/** One placed/flowing parent card and the replies that stack under it. */
export interface CardStack<T extends ReplyableCard> {
  readonly root: T;
  readonly replies: readonly T[];
}

/**
 * Group cards into root cards with their replies. `cards` is the board's posting/display
 * order; both roots and each root's replies come back in that order. A chain of replies
 * (a reply to a reply) stacks under the same root.
 */
export function stackReplies<T extends ReplyableCard>(
  cards: readonly T[],
): readonly CardStack<T>[] {
  const byId = new Map(cards.map((card) => [card.noteId, card]));
  const rootIdOf = (card: T): string => {
    let current = card;
    const seen = new Set<string>();
    while (true) {
      if (seen.has(current.noteId)) return card.noteId;
      seen.add(current.noteId);
      const parent = current.replyTo === undefined ? undefined : byId.get(current.replyTo);
      if (parent === undefined || parent.noteId === current.noteId) return current.noteId;
      current = parent;
    }
  };
  const stacks = new Map<string, { root: T; replies: T[] }>();
  for (const card of cards) {
    const rootId = rootIdOf(card);
    if (rootId === card.noteId) {
      stacks.set(card.noteId, { root: card, replies: [] });
    }
  }
  for (const card of cards) {
    const rootId = rootIdOf(card);
    if (rootId === card.noteId) continue;
    const stack = stacks.get(rootId);
    if (stack === undefined) {
      // Defensive: a root that failed to materialise cannot happen, but never drop a card.
      stacks.set(card.noteId, { root: card, replies: [] });
      continue;
    }
    stack.replies.push(card);
  }
  return cards.flatMap((card) => {
    const stack = stacks.get(card.noteId);
    return stack !== undefined && stack.root === card ? [stack] : [];
  });
}

/** The ids of cards rendered as replies inside another card's stack. */
export function replyIdsOf<T extends ReplyableCard>(cards: readonly T[]): ReadonlySet<string> {
  return new Set(stackReplies(cards).flatMap((stack) => stack.replies.map((card) => card.noteId)));
}
