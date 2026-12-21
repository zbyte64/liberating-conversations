/**
 * The structure glyph map (DESIGN.md, "Structure glyphs"): every shipped structure has its
 * own recognisable glyph, a custom/unknown structure gets the neutral fallback, and the map
 * covers the catalog exactly.
 */
import { STRUCTURES } from '@libcon/structures';
import { describe, expect, it } from 'vitest';

import {
  STRUCTURE_GLYPHS,
  STRUCTURE_GLYPH_FALLBACK,
  structureGlyphName,
} from '#lib/structure-glyphs';

describe('structure glyphs: the catalog', () => {
  it('gives every shipped structure a glyph and no other ids', () => {
    const catalogIds = STRUCTURES.map((structure) => structure.id).sort();
    expect(Object.keys(STRUCTURE_GLYPHS).sort()).toEqual(catalogIds);
    for (const id of catalogIds) {
      expect(STRUCTURE_GLYPHS[id], id).toBeTruthy();
      expect(structureGlyphName(id), id).toBe(STRUCTURE_GLYPHS[id]);
    }
  });

  it('falls back to the neutral glyph for custom and unknown structures', () => {
    expect(structureGlyphName('x-my-custom-structure')).toBe(STRUCTURE_GLYPH_FALLBACK);
    expect(structureGlyphName('no-such-structure')).toBe(STRUCTURE_GLYPH_FALLBACK);
  });
});
