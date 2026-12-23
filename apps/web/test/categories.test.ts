/**
 * Category colour (`lib/categories.ts`): every shipped structure has one of the six real
 * categories (never `other`), every real category covers at least one shipped structure, and
 * the map has no stale ids. Custom or unknown ids fall back to `other`.
 */
import { STRUCTURES } from '@libcon/structures';
import { describe, expect, it } from 'vitest';

import { CATEGORIES, STRUCTURE_CATEGORIES, category, categoryOf } from '#lib/categories';

describe('structure categories', () => {
  it('gives every shipped structure a real category', () => {
    for (const structure of STRUCTURES) {
      expect(STRUCTURE_CATEGORIES[structure.id], structure.id).toBeDefined();
      expect(categoryOf(structure.id).id, structure.id).not.toBe('other');
    }
  });

  it('uses each category except other for at least one structure', () => {
    const used = new Set(STRUCTURES.map((structure) => categoryOf(structure.id).id));
    for (const entry of CATEGORIES) {
      if (entry.id === 'other') continue;
      expect(used.has(entry.id), entry.name).toBe(true);
    }
  });

  it('maps no id that the library does not ship', () => {
    const shipped = new Set(STRUCTURES.map((structure) => structure.id));
    for (const id of Object.keys(STRUCTURE_CATEGORIES)) {
      expect(shipped.has(id), id).toBe(true);
    }
  });

  it('falls back to other for custom and unknown ids', () => {
    expect(categoryOf('x-our-own-structure').id).toBe('other');
    expect(categoryOf('no-such-structure').id).toBe('other');
    expect(category('other').name).toBe('Other');
  });
});
