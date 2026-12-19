import type { Layout } from '@libcon/structures';

import type { BoardCard } from './board';

/** One card of a self-attached chain or tree, with its depth (the root is 1) and children. */
export interface ChainNode {
  readonly card: BoardCard;
  readonly depth: number;
  readonly children: readonly ChainNode[];
}

/** A chain/tree built from a self-attaching notes artifact (ADR 0035 §4). */
export interface ChainTree {
  readonly roots: readonly ChainNode[];
  /** The deepest card's depth (0 when there are no cards): the root counts as 1. */
  readonly deepest: number;
  /** The declaration's maximum depth, when it caps the chain. */
  readonly maxDepth?: number;
}

/** The direction a chain layout grows: down, up or to the left. */
export type ChainDirection = 'down' | 'up' | 'left';

/** The drawing direction a chain layout declares; `down` when there is no chain layout. */
export function chainDirection(layout: Layout | undefined): ChainDirection {
  return layout?.kind === 'chain' ? layout.direction : 'down';
}

/**
 * Build the forest of a self-attaching notes board: each card hangs on its `attachedTo` card of
 * the same artifact (or is a root). Cards keep write order among siblings; a card whose parent
 * is missing, is itself, or forms a cycle becomes a root rather than disappearing.
 */
export function buildChainTree(cards: readonly BoardCard[], maxDepth?: number): ChainTree {
  const byId = new Map<string, BoardCard>();
  for (const card of cards) {
    if (!byId.has(card.noteId)) byId.set(card.noteId, card);
  }
  const idOfParent = (card: BoardCard): string | undefined => {
    const parent = card.attachedTo;
    return parent !== undefined && parent !== card.noteId && byId.has(parent) ? parent : undefined;
  };
  /** The depth of a card (root 1), walking parents with a cycle guard. */
  const depths = new Map<string, number>();
  const depthOf = (noteId: string): number => {
    let depth = 1;
    let current = byId.get(noteId);
    const seen = new Set<string>([noteId]);
    while (current !== undefined) {
      const parentId = idOfParent(current);
      if (parentId === undefined || seen.has(parentId)) break;
      seen.add(parentId);
      depth += 1;
      current = byId.get(parentId);
    }
    depths.set(noteId, depth);
    return depth;
  };
  /** Recompute one card's depth through its parent, without trusting an earlier cycle walk. */
  const resolveDepth = (noteId: string): number => {
    const cached = depths.get(noteId);
    if (cached !== undefined) return cached;
    return depthOf(noteId);
  };

  const childIds = new Map<string, string[]>();
  const rootIds: string[] = [];
  for (const card of cards) {
    if (!byId.has(card.noteId)) continue;
    const parentId = idOfParent(card);
    if (parentId === undefined) {
      rootIds.push(card.noteId);
      continue;
    }
    const siblings = childIds.get(parentId) ?? [];
    siblings.push(card.noteId);
    childIds.set(parentId, siblings);
  }

  const build = (noteId: string, stack: Set<string>): ChainNode => {
    const card = byId.get(noteId) as BoardCard;
    const nextStack = new Set(stack);
    nextStack.add(noteId);
    const children = (childIds.get(noteId) ?? [])
      .filter((childId) => !nextStack.has(childId))
      .map((childId) => build(childId, nextStack));
    return { card, depth: resolveDepth(noteId), children };
  };

  const roots = rootIds.map((noteId) => build(noteId, new Set()));
  let deepest = 0;
  for (const depth of depths.values()) deepest = Math.max(deepest, depth);
  // All cards are reachable from a root unless they form a cycle; cycles are already broken by
  // `idOfParent`'s root rule only on the first hop, so count any truly unvisited card's depth.
  if (deepest === 0 && cards.length > 0) {
    deepest = Math.max(...cards.map((card) => resolveDepth(card.noteId)));
  }
  return {
    roots,
    deepest,
    ...(maxDepth !== undefined ? { maxDepth } : {}),
  };
}

/** Whether a card at `depth` may take another card under it: a cap refuses at max depth. */
export function canAttachAt(depth: number, maxDepth?: number): boolean {
  return maxDepth === undefined || depth < maxDepth;
}

/** The note ids of the chains whose root belongs to `ownPeerId` (the viewer's own chains). */
export function ownChainIds(tree: ChainTree, ownPeerId: string): Set<string> {
  const ids = new Set<string>();
  const walk = (node: ChainNode, mine: boolean): void => {
    if (mine) ids.add(node.card.noteId);
    for (const child of node.children) walk(child, mine);
  };
  for (const root of tree.roots) walk(root, root.card.owner === ownPeerId);
  return ids;
}

/** The note ids of the last card of every chain/branch (a card with no children). */
export function lastCardIds(tree: ChainTree): Set<string> {
  const ids = new Set<string>();
  const walk = (node: ChainNode): void => {
    if (node.children.length === 0) ids.add(node.card.noteId);
    for (const child of node.children) walk(child);
  };
  for (const root of tree.roots) walk(root);
  return ids;
}

/**
 * Whether this card may take another why: the viewer's own chain, not read-only, the last
 * card of the chain (no children), and within the declared depth.
 */
export function canAddWhy(
  node: ChainNode,
  options: {
    readonly owned: boolean;
    readonly readOnly: boolean;
    readonly maxDepth?: number;
  },
): boolean {
  return (
    !options.readOnly &&
    options.owned &&
    node.children.length === 0 &&
    canAttachAt(node.depth, options.maxDepth)
  );
}

/** The depth a card's new child will have: one past the parent. */
export function childDepth(depth: number): number {
  return depth + 1;
}
