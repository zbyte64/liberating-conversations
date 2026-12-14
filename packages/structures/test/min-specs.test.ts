/**
 * Min Specs as data. The sieve's rules are the ones a facilitator could plausibly get wrong: a
 * struck spec must not reach the later steps, the sieve must keep and strike in groups, and the
 * purpose must stay in view on every step.
 */
import { describe, expect, it } from 'vitest';

import { MIN_SPECS_ID, STRUCTURES, findStructure, stepArtifactSchema } from '../src/index.js';

const definition = findStructure(MIN_SPECS_ID);
if (definition === undefined) throw new Error('Min Specs is not in the library');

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

describe('Min Specs as data', () => {
  it('is in the library, found by its id', () => {
    expect(STRUCTURES.map((s) => s.id)).toContain(MIN_SPECS_ID);
    expect(definition.id).toBe(MIN_SPECS_ID);
  });

  it('writes the purpose once as the facilitator, carried through every step', () => {
    for (const s of definition.steps) {
      const purpose = s.artifacts.find((a) => a.id === 'purpose');
      expect(purpose?.writer).toBe('facilitator');
      expect(purpose?.carry).toBe('own');
    }
  });

  it('keeps max specs solo, so every person lists their own before anyone sees them', () => {
    expect(step('max-specs').grouping).toMatchObject({ kind: 'solo' });
  });

  it('sieves in groups of four or five, with a kept or struck status and a group marker', () => {
    expect(step('sieve').grouping).toEqual({ kind: 'groupsOf', min: 4, max: 5 });
    expect(artifact('sieve', 'specs').kind).toMatchObject({
      kind: 'notes',
      statuses: ['kept', 'struck'],
      marker: 'group',
    });
  });

  it('drops only struck specs from the second pass and consolidation, and carries kept ones into the first steps', () => {
    for (const stepId of ['second-pass', 'consolidate']) {
      expect(artifact(stepId, 'specs').dropStatus).toEqual(['struck']);
      expect(artifact(stepId, 'specs').carryStatus).toBeUndefined();
    }
    expect(artifact('first-steps', 'specs').carryStatus).toEqual(['kept']);
  });

  it('rejects a drop filter together with a carry filter, on any artifact', () => {
    const notes = { id: 'specs', kind: { kind: 'notes' }, scope: 'participant', label: 'Specs' };
    expect(
      stepArtifactSchema.safeParse({
        ...notes,
        carry: 'group',
        carryStatus: ['kept'],
        dropStatus: ['struck'],
      }).success,
    ).toBe(false);
  });

  it('rejects a drop filter on an artifact that carries nothing or on a kind with no statuses', () => {
    const notes = { id: 'specs', kind: { kind: 'notes' }, scope: 'participant', label: 'Specs' };
    expect(
      stepArtifactSchema.safeParse({ ...notes, carry: 'none', dropStatus: ['struck'] }).success,
    ).toBe(false);
    expect(
      stepArtifactSchema.safeParse({
        ...notes,
        kind: { kind: 'list' },
        carry: 'own',
        dropStatus: ['struck'],
      }).success,
    ).toBe(false);
  });

  it('accepts a drop filter on a notes artifact that carries its own or group cards', () => {
    const notes = { id: 'specs', kind: { kind: 'notes' }, scope: 'participant', label: 'Specs' };
    expect(
      stepArtifactSchema.safeParse({ ...notes, carry: 'group', dropStatus: ['struck'] }).success,
    ).toBe(true);
  });

  it('carries every spec into the sieve, before any spec has been struck', () => {
    expect(artifact('sieve', 'specs').carryStatus).toBeUndefined();
  });

  it('consolidates and names first steps for the whole room', () => {
    expect(step('consolidate').visibility).toBe('all');
    expect(step('first-steps').visibility).toBe('all');
  });

  it('starts each first step from the consolidated specs', () => {
    expect(artifact('first-steps', 'my-first-step').kind).toMatchObject({
      kind: 'commitment',
      basedOn: 'specs',
    });
  });
});
