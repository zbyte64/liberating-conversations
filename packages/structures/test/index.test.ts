import { describe, expect, it } from 'vitest';

import { STRUCTURES, type StructureDefinition } from '../src/index.js';

describe('@libcon/structures package skeleton', () => {
  it('ships an empty registry for now', () => {
    expect(STRUCTURES).toEqual([]);
  });

  it('requires a canonical link on every definition', () => {
    const example: StructureDefinition = {
      id: 'example',
      title: 'Example',
      summary: 'Our own words.',
      canonicalUrl: 'https://www.liberatingstructures.com/',
    };
    expect(example.canonicalUrl.startsWith('https://')).toBe(true);
  });
});
