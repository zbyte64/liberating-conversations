import { describe, expect, it } from 'vitest';

import {
  findStructure,
  IMPROMPTU_NETWORKING_ID,
  lsStringSchema,
  ONE_TWO_FOUR_ALL_ID,
  TWENTY_FIVE_TEN_ID,
  plansFor,
  readStringFile,
  structureDefinitionSchema,
  structureStepSchema,
  summarizeStructure,
  toExpandedString,
  toStringFile,
  type StructureDefinition,
  type StructureInput,
} from '../src/index.js';
import type { Tempo } from '@libcon/protocol';

const GATE = { whenAllDone: true, silence: 'abstain' as const };

function stepWith(overrides: Record<string, unknown>) {
  return {
    id: 'step',
    title: 'A step',
    prompt: 'Do the thing.',
    grouping: { kind: 'solo' as const },
    durationMs: 60_000,
    rounds: 1,
    artifacts: [],
    ...overrides,
  };
}

function definitionWith(step: Record<string, unknown>): StructureInput {
  return {
    id: 'cohort-fixture',
    title: 'Cohort fixture',
    summary: 'A fixture for cohort tempo.',
    attribution: { authors: 'Tests', url: 'https://example.test/cohort' },
    invitation: 'What next?',
    steps: [step as StructureInput['steps'][number]],
  };
}

describe('cohort tempo schema', () => {
  it('leaves 1-2-4-All unchanged by default and accepts cohort on solo, pairs and foursomes', () => {
    const definition = findStructure(ONE_TWO_FOUR_ALL_ID) as StructureDefinition;
    expect(definition.steps.every((step) => step.tempo === undefined)).toBe(true);
    const plan = summarizeStructure({
      ...definition,
      steps: definition.steps.map((step) =>
        step.id === 'all' ? step : { ...step, tempo: { kind: 'cohort' as const, gate: GATE } },
      ),
    });
    expect(plan.steps.slice(0, 3).map((step) => step.tempo?.kind)).toEqual([
      'cohort',
      'cohort',
      'cohort',
    ]);
    expect(plan.steps[3]?.tempo).toBeUndefined();
  });

  it('refuses cohort on a rotatePairs step', () => {
    const impromptu = findStructure(IMPROMPTU_NETWORKING_ID);
    if (!impromptu) throw new Error('Impromptu Networking missing');
    const parsed = structureDefinitionSchema.safeParse({
      ...impromptu,
      steps: impromptu.steps.map((step) =>
        step.id === 'rounds' ? { ...step, tempo: { kind: 'cohort', gate: GATE } } : step,
      ),
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(parsed.error.issues[0]?.message).toMatch(/rotatePairs/);
  });

  it('refuses cohort on a step with roles, more than one round, or routing', () => {
    const roles = structureStepSchema.safeParse(
      stepWith({
        grouping: { kind: 'pairs' },
        roles: { round: 1, pick: 'rotate' },
        tempo: { kind: 'cohort', gate: GATE },
      }),
    );
    expect(roles.success).toBe(false);
    if (!roles.success) expect(roles.error.issues[0]?.message).toMatch(/roles/);

    const rounds = structureStepSchema.safeParse(
      stepWith({ rounds: 3, tempo: { kind: 'cohort', gate: GATE } }),
    );
    expect(rounds.success).toBe(false);
    if (!rounds.success) expect(rounds.error.issues[0]?.message).toMatch(/rounds/);

    const routed = findStructure(TWENTY_FIVE_TEN_ID);
    if (!routed) throw new Error('25/10 missing');
    const routedStep = routed.steps.find((step) => step.routing !== undefined);
    if (!routedStep) throw new Error('no routed step');
    const routing = structureStepSchema.safeParse({
      ...routedStep,
      tempo: { kind: 'cohort', gate: GATE },
    });
    expect(routing.success).toBe(false);
    if (!routing.success) expect(routing.error.issues[0]?.message).toMatch(/routing/);
  });

  it('refuses cohort on an all-grouping step and a gate with nothing to wait for', () => {
    const all = structureStepSchema.safeParse(
      stepWith({ grouping: { kind: 'all' }, tempo: { kind: 'cohort', gate: GATE } }),
    );
    expect(all.success).toBe(false);
    if (!all.success) expect(all.error.issues[0]?.message).toMatch(/all/);

    const emptyGate = structureStepSchema.safeParse(
      stepWith({ tempo: { kind: 'cohort', gate: { silence: 'abstain' } } }),
    );
    expect(emptyGate.success).toBe(false);
    if (!emptyGate.success) expect(emptyGate.error.issues[0]?.message).toMatch(/gate/);
  });
});

describe('string tempo override validation', () => {
  const stringOf = (structureId: string, tempo: Record<string, Tempo>) => ({
    id: 'cohort-string',
    title: 'Cohort string',
    summary: 'One entry.',
    invitation: 'What now?',
    steps: [{ structureId, tempo, carryOver: [], run: 'full' as const }],
  });

  it('accepts a valid cohort override and rejects an ineligible one in resolved plans', () => {
    const valid = stringOf('1-2-4-all', {
      solo: { kind: 'cohort', gate: GATE },
      pairs: { kind: 'cohort', gate: GATE },
      foursomes: { kind: 'cohort', gate: GATE },
    });
    const parsed = lsStringSchema.parse(valid);
    expect(() => plansFor(parsed, findStructure)).not.toThrow();
    const file = toStringFile(valid, findStructure);
    expect(readStringFile(JSON.stringify(file)).ok).toBe(true);
    expect(() => toExpandedString(parsed, findStructure)).not.toThrow();

    const invalid = stringOf(IMPROMPTU_NETWORKING_ID, {
      rounds: { kind: 'cohort', gate: GATE },
    });
    const invalidParsed = lsStringSchema.parse(invalid);
    expect(() => plansFor(invalidParsed, findStructure)).toThrow(/rotatePairs/);
    expect(() => toExpandedString(invalidParsed, findStructure)).toThrow(/rotatePairs/);

    const base = toStringFile(
      {
        id: 'plain-impromptu',
        title: 'Impromptu',
        summary: 'Plain.',
        invitation: 'Meet someone.',
        steps: [{ structureId: IMPROMPTU_NETWORKING_ID, carryOver: [], run: 'full' }],
      },
      findStructure,
    );
    const tampered = {
      ...base,
      string: {
        ...base.string,
        steps: [{ ...base.string.steps[0], tempo: { rounds: { kind: 'cohort', gate: GATE } } }],
      },
    };
    const read = readStringFile(JSON.stringify(tampered));
    expect(read.ok).toBe(false);
    if (!read.ok) expect(read.error).toMatch(/rotatePairs/);
  });

  it('still rejects an unknown step in an entry tempo override', () => {
    const invalid = stringOf('1-2-4-all', { 'no-such-step': { kind: 'sync' } });
    expect(() => plansFor(lsStringSchema.parse(invalid), findStructure)).toThrow(
      /unknown step no-such-step/,
    );
  });

  it('summarizes a definition step that declares cohort tempo', () => {
    const definition = structureDefinitionSchema.parse(
      definitionWith(stepWith({ tempo: { kind: 'cohort', gate: GATE } })),
    );
    const plan = summarizeStructure(definition);
    expect(plan.steps[0]?.tempo).toEqual({
      kind: 'cohort',
      gate: { whenAllDone: true, silence: 'abstain' },
    });
  });
});
