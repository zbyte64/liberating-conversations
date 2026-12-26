import { Feather, Gauge, PartyPopper, Target } from '@lucide/svelte';
import { describe, expect, it } from 'vitest';

import { criterionAnchors, criterionGlyph } from '#lib/surfaces/score-criteria';

describe('score criterion glyphs and anchors', () => {
  it('gives each built-in criterion its own glyph', () => {
    const glyphs = [
      criterionGlyph({ id: 'ease', label: 'Ease' }),
      criterionGlyph({ id: 'impact', label: 'Impact' }),
      criterionGlyph({ id: 'fun', label: 'Fun' }),
    ];
    expect(glyphs).toEqual([Feather, Target, PartyPopper]);
  });

  it('matches a custom criterion by its label, and falls back to a gauge', () => {
    expect(criterionGlyph({ id: 'c2', label: 'Expected impact' })).toBe(Target);
    expect(criterionGlyph({ id: 'c3', label: 'Elegance' })).toBe(Gauge);
    // A word start only: "refund" is not fun.
    expect(criterionGlyph({ id: 'c4', label: 'Refund' })).toBe(Gauge);
  });

  it('writes the anchors low end first, and says which end a lone anchor is', () => {
    expect(criterionAnchors({ low: 'Hard to do', high: 'Easy to do' })).toBe(
      'Hard to do → Easy to do',
    );
    expect(criterionAnchors({ high: 'Easy to do' })).toBe('High: Easy to do');
    expect(criterionAnchors({ low: ' ', high: undefined })).toBe('');
  });
});
