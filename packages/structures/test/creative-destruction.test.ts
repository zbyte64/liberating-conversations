/**
 * Creative Destruction as data. The rules a facilitator could plausibly get wrong: only the ways
 * we do come into destruction, only stopped ways reach the room, first steps hang on a way, and
 * the worst result stays in view on every step.
 */
import { describe, expect, it } from 'vitest';

import { CREATIVE_DESTRUCTION_ID, STRUCTURES, findStructure } from '../src/index.js';

const definition = findStructure(CREATIVE_DESTRUCTION_ID);
if (definition === undefined) throw new Error('Creative Destruction is not in the library');

const step = (id: string) => {
  const found = definition.steps.find((s) => s.id === id);
  if (found === undefined) throw new Error(`no step ${id}`);
  return found;
};
const artifact = (stepId: string, artifactId: string) => {
  const found = step(stepId).artifacts.find((a) => a.id === artifactId);
  if (found === undefined) throw new Error(`no artifact ${artifactId} on ${stepId}`);
  return found;
};

describe('Creative Destruction as data', () => {
  it('is in the library, found by its id', () => {
    expect(STRUCTURES.map((s) => s.id)).toContain(CREATIVE_DESTRUCTION_ID);
    expect(definition.id).toBe(CREATIVE_DESTRUCTION_ID);
  });

  it('writes the worst result once as the facilitator, carried through every step', () => {
    for (const s of definition.steps) {
      const worst = s.artifacts.find((a) => a.id === 'worst');
      expect(worst?.writer).toBe('facilitator');
      expect(worst?.carry).toBe('own');
    }
  });

  it('lists ways solo, so nobody sees another list before writing their own', () => {
    expect(step('list').grouping).toMatchObject({ kind: 'solo' });
  });

  it('reckons in groups of four to seven, marking only what we do', () => {
    expect(step('reckoning').grouping).toEqual({ kind: 'groupsOf', min: 4, max: 7 });
    expect(artifact('reckoning', 'ways').kind).toMatchObject({
      kind: 'notes',
      statuses: ['we-do'],
      marker: 'group',
    });
  });

  it('carries only the ways we do into destruction, and marks only those to stop', () => {
    expect(artifact('destruction', 'ways').carryStatus).toEqual(['we-do']);
    expect(artifact('destruction', 'ways').kind).toMatchObject({
      kind: 'notes',
      statuses: ['stop'],
      marker: 'group',
    });
  });

  it('hangs each first step on a way, in destruction and in the room', () => {
    expect(artifact('destruction', 'first-steps').kind).toMatchObject({
      kind: 'notes',
      attachTo: 'ways',
    });
    expect(artifact('share', 'first-steps').kind).toMatchObject({
      kind: 'notes',
      attachTo: 'ways',
    });
  });

  it('shares only the stopped ways with the whole room', () => {
    expect(step('share').grouping).toEqual({ kind: 'all' });
    expect(step('share').visibility).toBe('all');
    expect(artifact('share', 'ways').carryStatus).toEqual(['stop']);
  });

  it('declares the reckoning board for every step', () => {
    for (const s of definition.steps) {
      expect(s.surface?.component).toBe('reckoning-board');
    }
  });
});
