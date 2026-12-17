import { describe, expect, it } from 'vitest';

import type { FlowView } from '@libcon/agent-peer';

import { boardTemplateOf } from '#lib/surfaces/layout';
import { axisTitles, clampToQuadrant, quadrantsOf } from '#lib/surfaces/scenario';
import { CARD_CENTRE, type BoardTemplate } from '#lib/surfaces/template';

const SCENARIO_MATRIX = boardTemplateOf({
  kind: 'plane',
  x: { id: 'x', low: 'less', high: 'First axis' },
  y: { id: 'y', low: 'less', high: 'Second axis' },
  quadrants: [
    { id: 'top-left', label: 'A' },
    { id: 'top-right', label: 'B' },
    { id: 'bottom-left', label: 'C' },
    { id: 'bottom-right', label: 'D' },
  ],
  centre: { id: 'robust', label: 'Robust' },
  axesFrom: 'axis-dots',
}) as BoardTemplate;

type Rung = FlowView['priorRungs'][number];

const dots = (...dotsOf: { side: 'yes' | 'no'; note: string }[]): string => JSON.stringify(dotsOf);

const rungs: Rung[] = [
  {
    stepId: 'solo',
    artifactId: 'uncertainties',
    label: 'My uncertainties',
    entries: [
      { owner: 'a', ownerName: 'Ada', text: 'demand rises', noteId: 'n1' },
      { owner: 'a', ownerName: 'Ada', text: 'rules change', noteId: 'n2' },
      { owner: 'b', ownerName: 'Bo', text: 'supply shifts', noteId: 'n3' },
    ],
  },
  {
    stepId: 'axes',
    artifactId: 'axis-dots',
    label: 'Dots',
    entries: [
      {
        owner: 'a',
        ownerName: 'Ada',
        text: dots({ side: 'yes', note: 'n2' }, { side: 'yes', note: 'n1' }),
      },
      {
        owner: 'b',
        ownerName: 'Bo',
        text: dots({ side: 'yes', note: 'n2' }, { side: 'no', note: 'n3' }),
      },
    ],
  },
];

describe('the quadrants a scenario matrix hands out', () => {
  const isAgent = (peer: string): boolean => peer.startsWith('agent');

  it('gives each human group the next quadrant in group order, skipping agent-only groups', () => {
    const held = quadrantsOf(
      [{ members: ['a', 'b'] }, { members: ['agent-1'] }, { members: ['c', 'agent-2'] }],
      isAgent,
    );
    expect(held.get('a')).toBe('top-left');
    expect(held.get('b')).toBe('top-left');
    expect(held.get('c')).toBe('top-right');
    expect(held.has('agent-1')).toBe(false);
    expect(held.has('agent-2')).toBe(false);
  });

  it('wraps after four groups', () => {
    const groups = ['a', 'b', 'c', 'd', 'e'].map((peer) => ({ members: [peer] }));
    expect(quadrantsOf(groups, isAgent).get('e')).toBe('top-left');
  });
});

describe('a card kept in its own future', () => {
  it('moves a centre that strays past the board edge back to the nearest edge of its quadrant', () => {
    const pos = clampToQuadrant({ x: 0.9, y: 0.9 }, 'top-left', SCENARIO_MATRIX);
    expect(pos.x).toBeCloseTo(0.5 - CARD_CENTRE.x, 9);
    expect(pos.y).toBeCloseTo(0.5 - CARD_CENTRE.y, 9);
  });

  it('keeps a centre that is already inside its quadrant where it is', () => {
    expect(clampToQuadrant({ x: 0.1, y: 0.2 }, 'top-left', SCENARIO_MATRIX)).toEqual({
      x: 0.1,
      y: 0.2,
    });
  });

  it('keeps a bottom-right card inside the bottom-right quadrant, clear of its axis title', () => {
    const pos = clampToQuadrant({ x: 0, y: 0 }, 'bottom-right', SCENARIO_MATRIX);
    expect(pos.x).toBeCloseTo(0.5 - CARD_CENTRE.x, 9);
    // The horizontal statement and the quadrants' own top labels reserve a band below the line.
    const zone = SCENARIO_MATRIX.zones.find((candidate) => candidate.id === 'bottom-right');
    expect(pos.y).toBeCloseTo(0.5 + (zone?.cardInset?.top ?? 0), 9);
    expect(pos.y).toBeGreaterThan(0.5);
  });
});

describe('the two axis titles of a scenario matrix', () => {
  it('takes the two most-dotted uncertainties, the most-dotted first', () => {
    expect(axisTitles(rungs, 'axis-dots')).toEqual({
      'x-title': 'rules change',
      'y-title': 'demand rises',
    });
  });

  it('gives no title when no one has dotted', () => {
    expect(axisTitles(rungs.slice(0, 1), 'axis-dots')).toEqual({});
  });

  it('gives only the first title when one card is dotted', () => {
    const onlyOne = rungs.map((rung) =>
      rung.artifactId === 'axis-dots'
        ? {
            ...rung,
            entries: [{ owner: 'b', ownerName: 'Bo', text: dots({ side: 'yes', note: 'n3' }) }],
          }
        : rung,
    );
    expect(axisTitles(onlyOne, 'axis-dots')).toEqual({ 'x-title': 'supply shifts' });
  });

  it('shows a dotted card as its latest text, written in a later step', () => {
    const reworded = [
      ...rungs,
      {
        stepId: 'pairs',
        artifactId: 'uncertainties',
        label: 'My uncertainties',
        entries: [{ owner: 'a', ownerName: 'Ada', text: 'demand collapses', noteId: 'n1' }],
      },
    ];
    expect(axisTitles(reworded, 'axis-dots')).toEqual({
      'x-title': 'rules change',
      'y-title': 'demand collapses',
    });
  });
});
