import { describe, expect, it } from 'vitest';

import {
  MAX_BOARD_SVG_BYTES,
  boardSchema,
  gridBoard,
  planeBoard,
  radialBoard,
  spectrumBoard,
  type BoardAxis,
} from '../src/index.js';

/** Validate generator output as the `svg` of a schema-valid board declaration. */
function validates(svg: string, axes?: BoardAxis[]): void {
  const parsed = boardSchema.safeParse({
    id: 'generated',
    title: 'Generated board',
    svg,
    ...(axes !== undefined ? { axes } : {}),
  });
  expect(parsed.success, parsed.success ? '' : parsed.error.message).toBe(true);
  expect(new TextEncoder().encode(svg).length).toBeLessThanOrEqual(MAX_BOARD_SVG_BYTES);
}

function axesOf(ids: readonly string[]): BoardAxis[] {
  return ids.map((id) => ({ id, label: id, low: id, high: id }));
}

function zoneIds(svg: string): string[] {
  return [...svg.matchAll(/data-zone="([^"]+)"/g)].map((match) => match[1] as string);
}

function axisIds(svg: string): string[] {
  return [...svg.matchAll(/data-axis="([^"]+)"/g)].map((match) => match[1] as string);
}

function textRefs(svg: string): string[] {
  return [...svg.matchAll(/data-text="([^"]+)"/g)].map((match) => match[1] as string);
}

describe('gridBoard', () => {
  it('draws one zone per column and references each label with an id fallback', () => {
    const svg = gridBoard({ columns: ['now', 'next', 'later'] });
    validates(svg);
    expect(zoneIds(svg)).toEqual(['now', 'next', 'later']);
    expect(axisIds(svg)).toEqual([]);
    expect(textRefs(svg)).toEqual(['zone.now', 'zone.next', 'zone.later']);
    expect(svg).toContain('data-text="zone.now" x="176" y="64" text-anchor="middle">now</text>');
    expect(svg).toContain('var(--libcon-ink');
    expect(svg).toContain('[data-zone][data-active]');
    expect(svg).toContain('viewBox="0 0 960 600"');
    expect(svg).not.toMatch(/\b(now|next|later)\b[^<]*<[^>]+>[^<]*\b(Now|Next|Later)\b/);
  });

  it('names row × column cells `<row>-<column>`', () => {
    const svg = gridBoard({ columns: ['a', 'b'], rows: ['top', 'bottom'] });
    validates(svg);
    expect(zoneIds(svg)).toEqual(['top-a', 'top-b', 'bottom-a', 'bottom-b']);
    expect(textRefs(svg)).toEqual(['zone.top-a', 'zone.top-b', 'zone.bottom-a', 'zone.bottom-b']);
  });

  it('refuses malformed, duplicate or excessive ids', () => {
    expect(() => gridBoard({ columns: ['Bad Id'] })).toThrow(/kebab-case/);
    expect(() => gridBoard({ columns: ['a', 'a'] })).toThrow(/unique/);
    expect(() => gridBoard({ columns: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] })).toThrow(/1 to 6/);
    expect(() => gridBoard({ columns: ['a'], rows: ['r1'] })).toThrow(/2 to 5/);
    expect(() => gridBoard({ columns: ['a'], rows: ['same', 'same'] })).toThrow(/unique/);
  });
});

describe('planeBoard', () => {
  it('draws two axes, four quadrant zones and a centre spot', () => {
    const svg = planeBoard({
      x: 'effort',
      y: 'impact',
      quadrants: ['quick', 'big', 'fill', 'thankless'],
      centre: 'sweet-spot',
    });
    validates(svg, axesOf(['effort', 'impact']));
    expect(zoneIds(svg)).toEqual(['quick', 'big', 'fill', 'thankless', 'sweet-spot']);
    expect(axisIds(svg)).toEqual(['effort', 'impact']);
    expect(svg).toContain('data-zone="sweet-spot" data-zone-role="spot"');
    expect(textRefs(svg)).toEqual(
      expect.arrayContaining([
        'zone.quick',
        'zone.big',
        'zone.fill',
        'zone.thankless',
        'zone.sweet-spot',
        'axis.effort.label',
        'axis.effort.low',
        'axis.effort.high',
        'axis.impact.label',
        'axis.impact.low',
        'axis.impact.high',
      ]),
    );
    expect(svg).toContain(
      'data-text="axis.effort.label" x="500" y="640" text-anchor="middle">effort</text>',
    );
    expect(svg).toContain('var(--libcon-accent');
    expect(svg).toContain('[data-zone][data-lit]');
  });

  it('allows axes without quadrants and quadrants without a centre', () => {
    const bare = planeBoard({ x: 'x', y: 'y' });
    validates(bare, axesOf(['x', 'y']));
    expect(zoneIds(bare)).toEqual([]);
    expect(axisIds(bare)).toEqual(['x', 'y']);

    const quadrants = planeBoard({ x: 'x', y: 'y', quadrants: ['a', 'b', 'c', 'd'] });
    validates(quadrants, axesOf(['x', 'y']));
    expect(zoneIds(quadrants)).toEqual(['a', 'b', 'c', 'd']);
    expect(quadrants).not.toContain('data-zone-role');
  });

  it('refuses bad axes, quadrants and centre', () => {
    expect(() => planeBoard({ x: 'same', y: 'same' })).toThrow(/different ids/);
    expect(() => planeBoard({ x: 'x', y: 'y', quadrants: ['a', 'b', 'c'] as never })).toThrow(
      /four ids/,
    );
    expect(() =>
      planeBoard({ x: 'x', y: 'y', quadrants: ['a', 'b', 'c', 'd'], centre: 'd' }),
    ).toThrow(/differ/);
  });
});

describe('spectrumBoard', () => {
  it('draws one axis with the default and requested stop counts', () => {
    const svg = spectrumBoard({ axis: 'stance' });
    validates(svg, axesOf(['stance']));
    expect(axisIds(svg)).toEqual(['stance']);
    expect(zoneIds(svg)).toEqual([]);
    expect(svg.match(/class="tick"/g)).toHaveLength(5);
    expect(textRefs(svg)).toEqual(['axis.stance.low', 'axis.stance.high', 'axis.stance.label']);
    expect(svg).toContain(
      'data-text="axis.stance.label" x="480" y="76" text-anchor="middle">stance</text>',
    );
    expect(svg).toContain('var(--libcon-ink');

    expect(spectrumBoard({ axis: 'x', stops: 3 }).match(/class="tick"/g)).toHaveLength(3);
  });

  it('refuses a malformed axis or stop count', () => {
    expect(() => spectrumBoard({ axis: 'Bad' })).toThrow(/kebab-case/);
    expect(() => spectrumBoard({ axis: 'x', stops: 1 })).toThrow(/2 to 12/);
    expect(() => spectrumBoard({ axis: 'x', stops: 2.5 })).toThrow(/2 to 12/);
  });
});

describe('radialBoard', () => {
  it('draws evenly spaced arm axes with label, low and high references', () => {
    const arms = ['north', 'east', 'south', 'west'];
    const svg = radialBoard({ arms });
    validates(svg, axesOf(arms));
    expect(axisIds(svg)).toEqual(arms);
    expect(zoneIds(svg)).toEqual([]);
    expect(textRefs(svg)).toEqual(
      arms.flatMap((id) => [`axis.${id}.low`, `axis.${id}.high`, `axis.${id}.label`]),
    );
    expect(svg).toContain('viewBox="0 0 640 640"');
    expect(svg).toContain('data-axis="north" d="M 320 320 L 320 120"');
    expect(svg).toContain('data-text="axis.north.label"');
    expect(svg).toContain('var(--libcon-font');
  });

  it('accepts three to eight arms and refuses malformed ones', () => {
    expect(axisIds(radialBoard({ arms: ['a', 'b', 'c'] }))).toEqual(['a', 'b', 'c']);
    expect(axisIds(radialBoard({ arms: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] }))).toHaveLength(
      8,
    );
    expect(() => radialBoard({ arms: ['a', 'b'] })).toThrow(/3 to 8/);
    expect(() => radialBoard({ arms: ['a', 'b', 'a'] })).toThrow(/unique/);
  });
});

describe('determinism and size', () => {
  it('returns the same markup on every call and stays under the board limit', () => {
    const boards = [
      gridBoard({ columns: ['one', 'two'], rows: ['top', 'bottom'] }),
      planeBoard({ x: 'x', y: 'y', quadrants: ['a', 'b', 'c', 'd'], centre: 'e' }),
      spectrumBoard({ axis: 'stance', stops: 7 }),
      radialBoard({ arms: ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'] }),
    ];
    for (const svg of boards) {
      expect(svg.startsWith('<svg')).toBe(true);
      expect(new TextEncoder().encode(svg).length).toBeLessThan(MAX_BOARD_SVG_BYTES);
    }
    expect(gridBoard({ columns: ['one', 'two'] })).toBe(gridBoard({ columns: ['one', 'two'] }));
    expect(planeBoard({ x: 'x', y: 'y' })).toBe(planeBoard({ x: 'x', y: 'y' }));
    expect(spectrumBoard({ axis: 'a' })).toBe(spectrumBoard({ axis: 'a' }));
    expect(radialBoard({ arms: ['a', 'b', 'c'] })).toBe(radialBoard({ arms: ['a', 'b', 'c'] }));
  });
});
