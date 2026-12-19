/**
 * The pure rules of the statement builder (`StatementBuilder.svelte`, ADR 0035 §8): the
 * slot prefixes a composer shows, the per-slot dot allocation, and the sentence assembled from
 * each slot's most-voted card. A tie for the lead goes to the card written first, so every peer
 * assembles the same sentence; the result names the tie so the room can see it.
 */

/** One column of a slotted notes artifact. */
export interface SlotLike {
  readonly id: string;
  readonly label: string;
  readonly prefix?: string;
}

/** One slotted card as the assembly reads it. */
export interface StatementCardInput {
  readonly artifactId: string;
  readonly noteId: string;
  readonly owner: string;
  readonly ownerName: string;
  readonly text: string;
  readonly slot: string;
  readonly dots: number;
}

/** A card with its write-order position, ranked among its slot's cards. */
export interface RankedStatementCard extends StatementCardInput {
  readonly order: number;
}

/** One slot's cards and its leading card. */
export interface SlotPick {
  readonly slot: string;
  readonly label: string;
  /** The slot's cards, most dots first, then written order. */
  readonly cards: readonly RankedStatementCard[];
  /** The card that represents the slot, or null while the slot is empty. */
  readonly winner: RankedStatementCard | null;
  /** The cards sharing the lead when there is a tie; empty when the lead is clear or empty. */
  readonly tied: readonly RankedStatementCard[];
}

/** The whole assembled sentence and what is still missing from it. */
export interface AssembledStatement {
  readonly slots: readonly SlotPick[];
  /** The template with each slot's winner substituted; an empty slot keeps its `{id}`. */
  readonly sentence: string;
  readonly complete: boolean;
  /** Slot ids with no card to fill them. */
  readonly missing: readonly string[];
  /** Slot ids whose lead was tied and settled by write order. */
  readonly tiedSlots: readonly string[];
}

/** The text a composer shows before the cursor and stores at the front of the card. */
export function slotPrefix(
  artifact: { readonly prefix?: string; readonly slots?: readonly SlotLike[] },
  slotId: string,
): string {
  const slot = artifact.slots?.find((candidate) => candidate.id === slotId);
  return `${artifact.prefix ?? ''}${slot?.prefix ?? ''}`;
}

/** What the composer field holds for a stored card that already starts with the prefix. */
export function slotTail(text: string, prefix: string): string {
  return prefix !== '' && text.startsWith(prefix) ? text.slice(prefix.length) : text;
}

/** The full sentence stored for what is typed in a slot, with the prefix included once. */
export function slotFullText(typed: string, prefix: string): string {
  const trimmed = typed.trim();
  if (trimmed === '') return '';
  if (prefix !== '' && !trimmed.startsWith(prefix)) return `${prefix}${trimmed}`;
  return trimmed;
}

/** The dots one card has drawn, from the visible dot counts. */
export interface DotCountLike {
  readonly forOwner: string;
  readonly forId: string;
  readonly forNote?: string;
  readonly dots: number;
  readonly voters: readonly string[];
}

/** One dot this person cast, as `view.myDots` reports it. */
export interface DotLike {
  readonly forOwner: string;
  readonly forId: string;
  readonly forNote?: string;
}

/** The identity a dot targets: one card of a notes artifact. */
export interface CardTarget {
  readonly artifactId: string;
  readonly noteId: string;
  readonly owner: string;
}

function dotMatches(dot: DotLike, card: CardTarget): boolean {
  return (
    dot.forOwner === card.owner && dot.forId === card.artifactId && dot.forNote === card.noteId
  );
}

/** How many visible dots one card has. */
export function cardDotCount(card: CardTarget, dots: readonly DotCountLike[]): number {
  return dots.find((dot) => dotMatches(dot, card))?.dots ?? 0;
}

/** Who cast a card's visible dots. */
export function cardVoters(card: CardTarget, dots: readonly DotCountLike[]): readonly string[] {
  return dots.find((dot) => dotMatches(dot, card))?.voters ?? [];
}

/** How many dots this person has on one card (the only count safe before a held vote opens). */
export function myCardDots(card: CardTarget, myDots: readonly DotLike[]): number {
  return myDots.filter((dot) => dotMatches(dot, card)).length;
}

/** How many dots this person has spent in one slot. */
export function dotsUsedInSlot(
  slotId: string,
  cards: readonly (CardTarget & { readonly slot?: string })[],
  myDots: readonly DotLike[],
): number {
  let used = 0;
  for (const dot of myDots) {
    if (cards.some((card) => card.slot === slotId && dotMatches(dot, card))) used += 1;
  }
  return used;
}

/** A per-slot votes declaration's limits: dots per slot and, when capped, dots per card. */
export interface SlotAllocation {
  readonly dots: number;
  readonly perCard: number | null;
}

/** The dots one slot allows at the votes artifact's step and max-per-entry. */
export function slotAllocation(votes: {
  readonly jar?: number;
  readonly step?: number;
  readonly maxPerEntry?: number;
}): SlotAllocation {
  const step = Math.max(1, votes.step ?? 1);
  const allocation = votes.jar ?? 3;
  const dots = Math.max(0, Math.floor(allocation / step));
  const perCard =
    votes.maxPerEntry === undefined ? null : Math.max(0, Math.floor(votes.maxPerEntry / step));
  return { dots, perCard };
}

/** Whether another dot may be added to a card in its slot. */
export function canAddDot(state: {
  readonly usedInSlot: number;
  readonly allowedInSlot: number;
  readonly myOnCard: number;
  readonly perCard: number | null;
}): boolean {
  if (state.allowedInSlot <= 0) return false;
  if (state.usedInSlot >= state.allowedInSlot) return false;
  if (state.perCard !== null && state.myOnCard >= state.perCard) return false;
  return true;
}

/** One slot's cards, most dots first; a tie keeps the order the cards were written in. */
export function rankSlotCards(cards: readonly StatementCardInput[]): RankedStatementCard[] {
  return cards
    .map((card, order) => ({ ...card, order }))
    .sort((a, b) => b.dots - a.dots || a.order - b.order);
}

/** Each slot's ranked cards and leading card, in the slots' declared order. */
export function slotPicks(
  slots: readonly SlotLike[],
  cards: readonly StatementCardInput[],
): SlotPick[] {
  const ordered = cards.map((card, order) => ({ ...card, order }));
  return slots.map((slot) => {
    const ranked = ordered
      .filter((card) => card.slot === slot.id)
      .sort((a, b) => b.dots - a.dots || a.order - b.order);
    const winner = ranked[0] ?? null;
    const tied = winner === null ? [] : ranked.filter((card) => card.dots === winner.dots);
    return {
      slot: slot.id,
      label: slot.label,
      cards: ranked,
      winner,
      tied: tied.length > 1 ? tied : [],
    };
  });
}

/** Fill a sentence template from the slot winners; an empty slot keeps its `{id}` placeholder. */
export function assembleSentence(template: string | undefined, picks: readonly SlotPick[]): string {
  if (template === undefined || template.trim() === '') {
    return picks
      .map((pick) => pick.winner?.text.trim() ?? `{${pick.slot}}`)
      .join(' ')
      .trim();
  }
  const bySlot = new Map(picks.map((pick) => [pick.slot, pick.winner?.text.trim() ?? '']));
  return template
    .replace(/\{([^{}]*)\}/g, (placeholder: string, id: string) => {
      const text = bySlot.get(id);
      return text !== undefined && text !== '' ? text : placeholder;
    })
    .trim();
}

/** Assemble the whole statement from each slot's most-voted card. */
export function assembleStatement(
  template: string | undefined,
  slots: readonly SlotLike[],
  cards: readonly StatementCardInput[],
): AssembledStatement {
  const picks = slotPicks(slots, cards);
  const missing = picks.filter((pick) => pick.winner === null).map((pick) => pick.slot);
  const tiedSlots = picks.filter((pick) => pick.tied.length > 0).map((pick) => pick.slot);
  return {
    slots: picks,
    sentence: assembleSentence(template, picks),
    complete: slots.length > 0 && missing.length === 0,
    missing,
    tiedSlots,
  };
}
