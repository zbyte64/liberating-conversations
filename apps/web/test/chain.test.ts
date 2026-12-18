import { describe, expect, it } from 'vitest';

import type { BoardCard } from '#lib/surfaces/board';
import { buildChainTree, canAttachAt, chainDirection, childDepth } from '#lib/surfaces/chain';

function card(noteId: string, attachedTo?: string): BoardCard {
  return {
    artifactId: 'whys',
    noteId,
    owner: 'ada',
    ownerName: 'Ada',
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
});
