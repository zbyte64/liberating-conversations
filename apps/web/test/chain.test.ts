import { describe, expect, it } from 'vitest';

import type { BoardCard } from '#lib/surfaces/board';
import {
  buildChainTree,
  canAddWhy,
  canAttachAt,
  chainDirection,
  childDepth,
  lastCardIds,
  ownChainIds,
} from '#lib/surfaces/chain';

function card(noteId: string, attachedTo?: string, owner = 'ada'): BoardCard {
  return {
    artifactId: 'whys',
    noteId,
    owner,
    ownerName: owner === 'ada' ? 'Ada' : 'Bo',
    text: noteId,
    stepId: 'why-chain',
    bornStepId: 'purpose',
    held: false,
    ...(attachedTo !== undefined ? { attachedTo } : {}),
  };
}

describe('the chain ladder helper', () => {
  it('builds roots and children from attachedTo, keeping write order among siblings', () => {
    const tree = buildChainTree([
      card('root'),
      card('why-a', 'root'),
      card('why-b', 'root'),
      card('why-a1', 'why-a'),
    ]);
    expect(tree.roots.map((node) => node.card.noteId)).toEqual(['root']);
    expect(tree.roots[0]?.children.map((node) => node.card.noteId)).toEqual(['why-a', 'why-b']);
    expect(tree.roots[0]?.children[0]?.children.map((node) => node.card.noteId)).toEqual([
      'why-a1',
    ]);
    expect(tree.roots[0]?.depth).toBe(1);
    expect(tree.roots[0]?.children[0]?.depth).toBe(2);
    expect(tree.roots[0]?.children[0]?.children[0]?.depth).toBe(3);
    expect(tree.deepest).toBe(3);
  });

  it('treats a card with no parent or an unknown parent as a root', () => {
    const tree = buildChainTree([card('root'), card('orphan', 'gone')]);
    expect(tree.roots.map((node) => node.card.noteId)).toEqual(['root', 'orphan']);
    expect(tree.deepest).toBe(1);
  });

  it('measures chains longer than two and reports the deepest card', () => {
    const cards = [card('a'), card('b', 'a'), card('c', 'b'), card('d', 'c'), card('e', 'a')];
    const tree = buildChainTree(cards, 9);
    expect(tree.deepest).toBe(4);
    expect(tree.maxDepth).toBe(9);
    expect(tree.roots[0]?.children.map((node) => node.card.noteId)).toEqual(['b', 'e']);
  });

  it('caps attachment at the declared depth: a card at max depth cannot take a why', () => {
    expect(canAttachAt(1, 9)).toBe(true);
    expect(canAttachAt(8, 9)).toBe(true);
    expect(canAttachAt(9, 9)).toBe(false);
    expect(canAttachAt(10, 9)).toBe(false);
    expect(canAttachAt(5)).toBe(true);
    expect(childDepth(8)).toBe(9);
  });

  it('uses no cap when the declaration sets no depth', () => {
    const tree = buildChainTree([card('a'), card('b', 'a')]);
    expect(tree.maxDepth).toBeUndefined();
    expect(tree.deepest).toBe(2);
  });

  it('reads the chain direction from its layout, defaulting down', () => {
    expect(chainDirection({ kind: 'chain', direction: 'up' })).toBe('up');
    expect(chainDirection({ kind: 'chain', direction: 'left' })).toBe('left');
    expect(chainDirection({ kind: 'chain', direction: 'down' })).toBe('down');
    expect(chainDirection(undefined)).toBe('down');
    expect(chainDirection({ kind: 'grid', columns: [{ id: 'a', label: 'A' }] })).toBe('down');
  });

  it('offers Why only on the viewer’s own chain, at its last card, within depth', () => {
    const tree = buildChainTree(
      [
        card('root'),
        card('why', 'root'),
        card('bo-root', undefined, 'bo'),
        card('bo-why', 'bo-root', 'bo'),
      ],
      9,
    );
    expect([...ownChainIds(tree, 'ada')].sort()).toEqual(['root', 'why']);
    expect([...lastCardIds(tree)].sort()).toEqual(['bo-why', 'why']);
    const root = tree.roots.find((node) => node.card.noteId === 'root');
    const why = root?.children[0];
    const boRoot = tree.roots.find((node) => node.card.noteId === 'bo-root');
    if (!root || !why || !boRoot) throw new Error('the tree has both chains');
    expect(canAddWhy(root, { owned: true, readOnly: false, maxDepth: 9 })).toBe(false);
    expect(canAddWhy(why, { owned: true, readOnly: false, maxDepth: 9 })).toBe(true);
    expect(canAddWhy(why, { owned: true, readOnly: true, maxDepth: 9 })).toBe(false);
    expect(canAddWhy(boRoot, { owned: false, readOnly: false, maxDepth: 9 })).toBe(false);
    expect(canAddWhy(why, { owned: true, readOnly: false, maxDepth: 2 })).toBe(false);
  });
});
