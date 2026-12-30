/**
 * The bundle board's pure view model (ADR 0074 §2): split one notes artifact's live cards into
 * the parts lane (outside the `wholes` zone) and the bundles lane (inside it), and read every
 * bundle's parts, each part's bundle count and the 12-part cap from the same `bundlesOf` helper
 * readable lines and exports use. A link whose end is torn off, or hidden from this reader, is
 * skipped because only the live cards passed in are visible ends.
 */
import { BUNDLE_PART_MAX, bundlesOf, type CardSource } from '@libcon/engine';

import type { BoardCard } from './board';

/** A notes card as the bundle board reads it: its face plus the source it may carry. */
export type BundleCard = BoardCard & { readonly source?: CardSource };

/** A link card of the links artifact, decoded for the view model. */
export interface BundleLinkRow {
  readonly noteId: string;
  readonly from: string;
  readonly to: string;
  readonly relation: string;
  /** The peer who drew the link (`deleteNote` is theirs). */
  readonly owner?: string | undefined;
  readonly deleted?: boolean | undefined;
}

/** The minimal card shape the lanes need: an identity and its stored zone. */
export interface BundleCardLike {
  readonly noteId: string;
  readonly zone?: string | undefined;
}

/** One part as it sits in a bundle: the part card and the link card that joins it. */
export interface BundlePartChip<T extends BundleCardLike> {
  readonly card: T;
  readonly linkId: string;
  readonly linkOwner?: string | undefined;
}

/** One bundle card and the parts joined to it. */
export interface BundleLane<T extends BundleCardLike> {
  readonly card: T;
  readonly parts: readonly BundlePartChip<T>[];
  /** True once the bundle holds the engine's maximum number of parts. */
  readonly full: boolean;
}

/** The two lanes of a bundle board, with each part's bundle count. */
export interface BundleBoardModel<T extends BundleCardLike> {
  readonly parts: readonly T[];
  readonly bundles: readonly BundleLane<T>[];
  /** How many bundles each part sits in; every part card has an entry, zero included. */
  readonly bundleCountOf: ReadonlyMap<string, number>;
  /** The engine's cap on parts per bundle. */
  readonly maxParts: number;
}

/** The words a part card shows for how many bundles it is in. */
export function bundleCountLabel(count: number): string {
  return `in ${count} ${count === 1 ? 'bundle' : 'bundles'}`;
}

/** One option of a part's "Add to bundle…" menu. */
export interface BundleAddTarget {
  readonly noteId: string;
  readonly label: string;
  readonly disabled: boolean;
}

/** True when `partNoteId` is already one of the lane's parts. */
export function partInBundle<T extends BundleCardLike>(
  lane: BundleLane<T>,
  partNoteId: string,
): boolean {
  return lane.parts.some((chip) => chip.card.noteId === partNoteId);
}

/**
 * Split `cards` into the parts lane (`zone !== wholes`) and the bundles lane (`zone === wholes`),
 * and join each bundle's parts in link order through the engine's `bundlesOf`. A `part-of` link
 * whose part or whole is not in `cards` (torn off, or hidden from this reader) is skipped, and
 * a deleted or non-`part-of` link is ignored.
 */
export function bundleBoardOf<T extends BundleCardLike>(
  cards: readonly T[],
  links: readonly BundleLinkRow[],
  wholes: string,
): BundleBoardModel<T> {
  const engineLinks = links.map((link) => ({
    text: JSON.stringify({ from: link.from, to: link.to, relation: link.relation }),
    ...(link.deleted === true ? { deleted: true as const } : {}),
  }));
  const found = bundlesOf(engineLinks, cards);
  const linkIds = new Map<
    string,
    { readonly noteId: string; readonly owner?: string | undefined }
  >();
  for (const link of links) {
    if (link.deleted === true || link.relation !== 'part-of') continue;
    linkIds.set(`${link.from}\u0000${link.to}`, {
      noteId: link.noteId,
      ...(link.owner !== undefined ? { owner: link.owner } : {}),
    });
  }
  const bundleCards = cards.filter((card) => card.zone === wholes);
  const bundleIds = new Set(bundleCards.map((card) => card.noteId));
  const parts = cards.filter((card) => card.zone !== wholes);
  const bundleCountOf = new Map(parts.map((card) => [card.noteId, 0]));
  const chipsByBundle = new Map<string, BundlePartChip<T>[]>();
  for (const bundle of found) {
    if (!bundleIds.has(bundle.whole.noteId)) continue;
    const chips: BundlePartChip<T>[] = [];
    for (const part of bundle.parts) {
      // A part lives outside the wholes zone; a part sitting in it cannot be part of a bundle.
      if (part.zone === wholes) continue;
      const link = linkIds.get(`${part.noteId}\u0000${bundle.whole.noteId}`);
      if (link === undefined) continue;
      chips.push({
        card: part,
        linkId: link.noteId,
        ...(link.owner !== undefined ? { linkOwner: link.owner } : {}),
      });
      bundleCountOf.set(part.noteId, (bundleCountOf.get(part.noteId) ?? 0) + 1);
    }
    chipsByBundle.set(bundle.whole.noteId, chips);
  }
  return {
    parts,
    bundles: bundleCards.map((card) => {
      const chips = chipsByBundle.get(card.noteId) ?? [];
      return { card, parts: chips, full: chips.length >= BUNDLE_PART_MAX };
    }),
    bundleCountOf,
    maxParts: BUNDLE_PART_MAX,
  };
}
