import { describe, expect, it } from 'vitest';

import { MAX_BOARD_SVG_BYTES, boardSchema, type BoardAxis } from '@libcon/protocol';

import {
  balanceBoard,
  gridBoard,
  lanesBoard,
  planeBoard,
  queueBoard,
  radialBoard,
  ringsBoard,
  spectrumBoard,
  storyArcBoard,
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

describe('queueBoard', () => {
  it('keeps each heading and prompt above its undrawn zone box', () => {
    const svg = queueBoard({ columns: ['to-discuss', 'discussing', 'discussed'] });
    validates(svg);
    expect(zoneIds(svg)).toEqual(['to-discuss', 'discussing', 'discussed']);
    expect(textRefs(svg)).toEqual([
      'zone.to-discuss',
      'zone.to-discuss.prompt',
      'zone.discussing',
      'zone.discussing.prompt',
      'zone.discussed',
      'zone.discussed.prompt',
    ]);
    // The zone groups hold only their boxes: a heading inside one would sit under the cards.
    for (const group of svg.matchAll(/<g data-zone="[^"]+">([\s\S]*?)<\/g>/g)) {
      expect(group[1]).not.toContain('data-text');
      expect(group[1]).toMatch(/class="zone-box"[^>]* y="88"/);
    }
  });

  it('spans one column across the board and refuses malformed or excessive ids', () => {
    const svg = queueBoard({ columns: ['queue'] });
    validates(svg);
    expect(svg).toContain('<rect class="zone-box" x="24" y="88" width="912"');
    expect(svg).not.toContain('class="arrow"');
    expect(() => queueBoard({ columns: [] })).toThrow(/1 to 4/);
    expect(() => queueBoard({ columns: ['a', 'b', 'c', 'd', 'e'] })).toThrow(/1 to 4/);
    expect(() => queueBoard({ columns: ['Bad Id'] })).toThrow(/kebab-case/);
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

describe('ringsBoard', () => {
  it('draws concentric zones from the centre outwards with annulus hit areas', () => {
    const svg = ringsBoard({ rings: ['why', 'how', 'what'] });
    validates(svg);
    expect(zoneIds(svg)).toEqual(['why', 'how', 'what']);
    expect(axisIds(svg)).toEqual([]);
    expect(textRefs(svg)).toEqual(['zone.why', 'zone.how', 'zone.what']);
    expect(svg).toContain('data-text="zone.why"');
    expect(svg).toContain('data-text="zone.how"');
    expect(svg).toContain('data-text="zone.what"');
    expect(svg).toContain('viewBox="0 0 720 720"');
    expect(svg).toContain('fill-rule="evenodd"');
    expect(svg).toContain('var(--libcon-ink');
    expect(svg).toContain('[data-zone][data-active]');
  });

  it('accepts two to four rings and refuses malformed or duplicate ids', () => {
    expect(zoneIds(ringsBoard({ rings: ['my-control', 'influence'] }))).toEqual([
      'my-control',
      'influence',
    ]);
    expect(zoneIds(ringsBoard({ rings: ['a', 'b', 'c', 'd'] }))).toHaveLength(4);
    expect(() => ringsBoard({ rings: ['only'] })).toThrow(/2 to 4/);
    expect(() => ringsBoard({ rings: ['a', 'b', 'c', 'd', 'e'] })).toThrow(/2 to 4/);
    expect(() => ringsBoard({ rings: ['a', 'b', 'a'] })).toThrow(/unique/);
    expect(() => ringsBoard({ rings: ['Bad Id', 'ok'] })).toThrow(/kebab-case/);
  });
});

describe('balanceBoard', () => {
  it('draws a goal spot between for and against side zones with no baked words or totals', () => {
    const svg = balanceBoard({
      goal: 'goal',
      for: ['drivers', 'enablers'],
      against: ['blockers'],
    });
    validates(svg);
    expect(zoneIds(svg)).toEqual(['drivers', 'enablers', 'blockers', 'goal']);
    expect(axisIds(svg)).toEqual([]);
    expect(textRefs(svg)).toEqual(['zone.drivers', 'zone.enablers', 'zone.blockers', 'zone.goal']);
    expect(svg).toContain('data-zone="goal" data-zone-role="spot"');
    expect(svg).toContain('viewBox="0 0 1000 660"');
    expect(svg).toContain('var(--libcon-accent');
    expect(svg).toContain('[data-zone][data-lit]');
  });

  it('refuses malformed, empty, overlapping or excessive zone ids', () => {
    expect(() => balanceBoard({ goal: 'Bad Id', for: ['a'], against: ['b'] })).toThrow(
      /kebab-case/,
    );
    expect(() => balanceBoard({ goal: 'goal', for: [], against: ['b'] })).toThrow(/1 to 4/);
    expect(() =>
      balanceBoard({ goal: 'goal', for: ['a', 'b', 'c', 'd', 'e'], against: ['x'] }),
    ).toThrow(/1 to 4/);
    expect(() => balanceBoard({ goal: 'goal', for: ['a'], against: ['a'] })).toThrow(/unique/);
    expect(() => balanceBoard({ goal: 'a', for: ['a'], against: ['b'] })).toThrow(/unique/);
  });
});

describe('storyArcBoard', () => {
  it('draws time × fortune axes, a curve and named beats as slot references', () => {
    const svg = storyArcBoard({
      time: 'time',
      fortune: 'fortune',
      beats: ['beat-one', 'beat-two', 'beat-three'],
    });
    validates(svg, axesOf(['time', 'fortune']));
    expect(zoneIds(svg)).toEqual([]);
    expect(axisIds(svg)).toEqual(['time', 'fortune']);
    expect(textRefs(svg)).toEqual([
      'slot.beat-one',
      'slot.beat-two',
      'slot.beat-three',
      'axis.time.low',
      'axis.time.high',
      'axis.time.label',
      'axis.fortune.low',
      'axis.fortune.high',
      'axis.fortune.label',
    ]);
    expect(svg).toContain('data-text="slot.beat-one"');
    expect(svg).toContain('class="arc"');
    expect(svg).toContain('var(--libcon-ink');
    expect(svg).toContain('[data-zone][data-active]');
  });

  it('draws each arc shape differently and refuses bad axes, arcs or beat counts', () => {
    const pathOf = (arc: 'dip' | 'climb' | 'peak' | 'wave'): string => {
      const svg = storyArcBoard({ time: 't', fortune: 'f', arc });
      return /class="arc" d="([^"]+)"/.exec(svg)?.[1] ?? '';
    };
    const paths = new Set(['dip', 'climb', 'peak', 'wave'].map((shape) => pathOf(shape as never)));
    expect(paths.size).toBe(4);
    expect(paths.has('')).toBe(false);
    expect(() => storyArcBoard({ time: 'same', fortune: 'same' })).toThrow(/different ids/);
    expect(() => storyArcBoard({ time: 't', fortune: 'f', arc: 'loop' as never })).toThrow(
      /dip, climb, peak or wave/,
    );
    expect(() =>
      storyArcBoard({
        time: 't',
        fortune: 'f',
        beats: Array.from({ length: 9 }, (_, index) => `beat-${index}`),
      }),
    ).toThrow(/1 to 8/);
    validates(storyArcBoard({ time: 't', fortune: 'f', beats: ['one'] }), axesOf(['t', 'f']));
  });
});

describe('lanesBoard', () => {
  it('draws lane zones with a shared time axis, unlike grid columns', () => {
    const svg = lanesBoard({ lanes: ['show', 'tell'], time: 'time' });
    validates(svg, axesOf(['time']));
    expect(zoneIds(svg)).toEqual(['show', 'tell']);
    expect(axisIds(svg)).toEqual(['time']);
    expect(textRefs(svg)).toEqual([
      'zone.show',
      'zone.tell',
      'axis.time.low',
      'axis.time.high',
      'axis.time.label',
    ]);
    expect(svg).toContain('viewBox="0 0 960 660"');
    expect(svg).toContain('var(--libcon-font');
    expect(axisIds(gridBoard({ columns: ['show', 'tell'] }))).toEqual([]);
  });

  it('accepts two to five lanes and refuses malformed ids or a shared lane/axis id', () => {
    expect(zoneIds(lanesBoard({ lanes: ['a', 'b', 'c', 'd', 'e'], time: 't' }))).toHaveLength(5);
    expect(() => lanesBoard({ lanes: ['only'], time: 't' })).toThrow(/2 to 5/);
    expect(() => lanesBoard({ lanes: ['a', 'b', 'c', 'd', 'e', 'f'], time: 't' })).toThrow(
      /2 to 5/,
    );
    expect(() => lanesBoard({ lanes: ['a', 'b'], time: 'a' })).toThrow(/differ/);
    expect(() => lanesBoard({ lanes: ['a', 'a'], time: 't' })).toThrow(/unique/);
  });
});

describe('determinism and size', () => {
  it('returns the same markup on every call and stays under the board limit', () => {
    const boards = [
      gridBoard({ columns: ['one', 'two'], rows: ['top', 'bottom'] }),
      planeBoard({ x: 'x', y: 'y', quadrants: ['a', 'b', 'c', 'd'], centre: 'e' }),
      spectrumBoard({ axis: 'stance', stops: 7 }),
      radialBoard({ arms: ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'] }),
      ringsBoard({ rings: ['why', 'how', 'what', 'now'] }),
      balanceBoard({ goal: 'goal', for: ['pro', 'pros'], against: ['con', 'cons'] }),
      storyArcBoard({ time: 't', fortune: 'f', beats: ['a', 'b', 'c', 'd'] }),
      lanesBoard({ lanes: ['one', 'two', 'three'], time: 'time' }),
    ];
    for (const svg of boards) {
      expect(svg.startsWith('<svg')).toBe(true);
      expect(new TextEncoder().encode(svg).length).toBeLessThan(MAX_BOARD_SVG_BYTES);
    }
    expect(gridBoard({ columns: ['one', 'two'] })).toBe(gridBoard({ columns: ['one', 'two'] }));
    expect(planeBoard({ x: 'x', y: 'y' })).toBe(planeBoard({ x: 'x', y: 'y' }));
    expect(spectrumBoard({ axis: 'a' })).toBe(spectrumBoard({ axis: 'a' }));
    expect(radialBoard({ arms: ['a', 'b', 'c'] })).toBe(radialBoard({ arms: ['a', 'b', 'c'] }));
    expect(ringsBoard({ rings: ['a', 'b'] })).toBe(ringsBoard({ rings: ['a', 'b'] }));
    expect(balanceBoard({ goal: 'g', for: ['f'], against: ['a'] })).toBe(
      balanceBoard({ goal: 'g', for: ['f'], against: ['a'] }),
    );
    expect(storyArcBoard({ time: 't', fortune: 'f' })).toBe(
      storyArcBoard({ time: 't', fortune: 'f' }),
    );
    expect(lanesBoard({ lanes: ['a', 'b'], time: 't' })).toBe(
      lanesBoard({ lanes: ['a', 'b'], time: 't' }),
    );
  });
});
