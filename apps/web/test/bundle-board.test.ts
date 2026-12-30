import { describe, expect, it } from 'vitest';

import { BUNDLE_PART_MAX } from '@libcon/engine';

import {
  bundleBoardOf,
  bundleCountLabel,
  partInBundle,
  type BundleCardLike,
  type BundleLinkRow,
} from '#lib/surfaces/bundle-board';

const WHOLES = 'offerings';

function card(noteId: string, zone?: string): BundleCardLike & { readonly text: string } {
  return { noteId, text: noteId, ...(zone !== undefined ? { zone } : {}) };
}

function partOf(noteId: string, from: string, to: string, owner = 'ada'): BundleLinkRow {
  return { noteId, from, to, relation: 'part-of', owner };
}

describe('the bundle board view model', () => {
  it('splits cards into parts outside the wholes zone and bundles inside it', () => {
    const cards = [
      card('smaller', 'fragments'),
      card('play anywhere', 'offerings'),
      card('lighter', 'fragments'),
      card('travel kit', 'offerings'),
      card('loose'),
    ];
    const model = bundleBoardOf(cards, [], WHOLES);
    expect(model.parts.map((entry) => entry.noteId)).toEqual(['smaller', 'lighter', 'loose']);
    expect(model.bundles.map((lane) => lane.card.noteId)).toEqual(['play anywhere', 'travel kit']);
    expect(model.bundles.every((lane) => lane.parts.length === 0)).toBe(true);
    expect(model.maxParts).toBe(BUNDLE_PART_MAX);
  });

  it('counts every bundle a part sits in and lists each bundle’s chips with its link id', () => {
    const cards = [
      card('smaller', 'fragments'),
      card('lighter', 'fragments'),
      card('play anywhere', 'offerings'),
      card('travel kit', 'offerings'),
    ];
    const links = [
      partOf('l1', 'smaller', 'play anywhere', 'bo'),
      partOf('l2', 'smaller', 'travel kit', 'ada'),
      partOf('l3', 'lighter', 'travel kit', 'ada'),
    ];
    const model = bundleBoardOf(cards, links, WHOLES);
    expect(model.bundleCountOf.get('smaller')).toBe(2);
    expect(model.bundleCountOf.get('lighter')).toBe(1);
    expect(model.bundles.map((lane) => lane.card.noteId)).toEqual(['play anywhere', 'travel kit']);
    const play = model.bundles[0];
    const travel = model.bundles[1];
    expect(play?.parts.map((chip) => [chip.card.noteId, chip.linkId, chip.linkOwner])).toEqual([
      ['smaller', 'l1', 'bo'],
    ]);
    expect(travel?.parts.map((chip) => [chip.card.noteId, chip.linkId])).toEqual([
      ['smaller', 'l2'],
      ['lighter', 'l3'],
    ]);
    expect(play && partInBundle(play, 'smaller')).toBe(true);
    expect(play && partInBundle(play, 'lighter')).toBe(false);
  });

  it('skips a link whose end was torn off, while keeping the live bundle card and its count', () => {
    const cards = [card('smaller', 'fragments'), card('travel kit', 'offerings')];
    const links = [
      // The part is gone (torn off): the link is skipped.
      partOf('gone-part', 'deleted', 'travel kit'),
      // The whole is gone: the link is skipped.
      partOf('gone-whole', 'smaller', 'deleted-bundle'),
      partOf('live', 'smaller', 'travel kit'),
    ];
    const model = bundleBoardOf(cards, links, WHOLES);
    expect(model.bundleCountOf.get('smaller')).toBe(1);
    expect(model.bundles[0]?.parts.map((chip) => chip.linkId)).toEqual(['live']);
  });

  it('ignores deleted links and other relations, and leaves a bundle with no live parts', () => {
    const cards = [card('smaller', 'fragments'), card('travel kit', 'offerings')];
    const links: BundleLinkRow[] = [
      partOf('deleted', 'smaller', 'travel kit'),
      { ...partOf('knows', 'smaller', 'travel kit'), relation: 'knows' },
    ];
    links[0] = { ...links[0]!, deleted: true };
    const model = bundleBoardOf(cards, links, WHOLES);
    expect(model.bundleCountOf.get('smaller')).toBe(0);
    expect(model.bundles).toHaveLength(1);
    expect(model.bundles[0]?.parts).toEqual([]);
  });

  it('marks a bundle full at the engine’s 12-part cap', () => {
    const cards = [
      ...Array.from({ length: 11 }, (_, index) => card(`part-${index + 1}`, 'fragments')),
      card('bundle', 'offerings'),
    ];
    const links = cards
      .slice(0, 11)
      .map((entry, index) => partOf(`l${index + 1}`, entry.noteId, 'bundle'));
    const eleven = bundleBoardOf(cards, links, WHOLES);
    expect(eleven.bundles[0]?.full).toBe(false);
    expect(eleven.bundles[0]?.parts).toHaveLength(BUNDLE_PART_MAX - 1);

    const twelfth = card('part-12', 'fragments');
    const twelve = bundleBoardOf(
      [...cards, twelfth],
      [...links, partOf('l12', 'part-12', 'bundle')],
      WHOLES,
    );
    expect(twelve.bundles[0]?.full).toBe(true);
    expect(twelve.bundles[0]?.parts).toHaveLength(BUNDLE_PART_MAX);
  });

  it('labels a part’s bundle count in singular and plural', () => {
    expect(bundleCountLabel(0)).toBe('in 0 bundles');
    expect(bundleCountLabel(1)).toBe('in 1 bundle');
    expect(bundleCountLabel(2)).toBe('in 2 bundles');
  });
});
