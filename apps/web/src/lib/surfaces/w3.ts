// What, So What, Now What? (the W3 ladder): the rules of its rungs and boards, kept apart from
// the component so a test can pin them without a DOM. W3Ladder.svelte renders them.

/** The votes artifact whose dots are claims: a dot on a next-step card says "I'll take this". */
export const CLAIMS_ARTIFACT = 'claims';

/**
 * The filled rungs, newest first, one per artifact. A structure may write the same artifact in
 * several steps (a group step, then the room's): the latest rung stands for it. The active
 * board's own artifact is shown above the ladder, so it is left out here.
 */
export function filledRungs<R extends { readonly artifactId: string }>(
  prior: readonly R[],
  activeArtifactId: string | undefined,
): R[] {
  const seen = new Set<string>();
  const rungs: R[] = [];
  for (const rung of [...prior].reverse()) {
    if (rung.artifactId === activeArtifactId || seen.has(rung.artifactId)) continue;
    seen.add(rung.artifactId);
    rungs.push(rung);
  }
  return rungs;
}

/** Items by dots, most first. Ties keep the order they came in (the session's). */
export function rankCards<T>(cards: readonly T[], dotsOf: (card: T) => number): T[] {
  return [...cards].sort((a, b) => dotsOf(b) - dotsOf(a));
}

/** The text a card would hold, or undefined when there is nothing to post. */
export function cardText(text: string): string | undefined {
  const trimmed = text.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** Whether a card with this text is already on the board (compared trimmed). */
export function isOnBoard(text: string, cards: readonly { readonly text: string }[]): boolean {
  const wanted = text.trim();
  return cards.some((card) => card.text.trim() === wanted);
}

/** Whether a card from an earlier rung may be brought up to the active board. */
export function canBringUp(
  text: string,
  board: { readonly open: boolean; readonly cards: readonly { readonly text: string }[] },
): boolean {
  return board.open && cardText(text) !== undefined && !isOnBoard(text, board.cards);
}

/**
 * A step's board takes new cards, unless it is a claim step entered after earlier rungs: there
 * the cards are those already written, and the room only claims them.
 */
export function takesNewCards(claiming: boolean, earlierRungs: number): boolean {
  return !claiming || earlierRungs === 0;
}

/** The names of the people who claimed a card, in claim order, leaving out `me`. */
export function claimerNames(
  voters: readonly string[],
  me: string,
  nameOf: (peer: string) => string,
): string[] {
  return voters.filter((peer) => peer !== me).map(nameOf);
}
