/**
 * Troika Consulting as data: the rotation each round, the consultants' pad hidden from the
 * client, and the schema's refusals of a roles or hiddenFrom declaration that cannot hold.
 */
import { describe, expect, it } from 'vitest';

import {
  structureDefinitionSchema,
  troikaConsulting,
  troikaConsultingDefinition,
} from '../src/index.js';
import type { StructureInput } from '../src/index.js';

type Step = StructureInput['steps'][number];

const stepOf = (structure: StructureInput, id: string): Step => {
  const step = structure.steps.find((candidate) => candidate.id === id);
  if (step === undefined) throw new Error(`no step ${id}`);
  return step;
};

describe('Troika Consulting', () => {
  it('validates at load, with reflect, five rounds and a plenary', () => {
    expect(structureDefinitionSchema.safeParse(troikaConsulting).success).toBe(true);
    expect(troikaConsultingDefinition.steps.map((step) => step.id)).toEqual([
      'reflect',
      'r1-present',
      'r1-questions',
      'r1-consult',
      'r1-takeaways',
      'r2-present',
      'r2-questions',
      'r2-consult',
      'r2-takeaways',
      'r3-present',
      'r3-questions',
      'r3-consult',
      'r3-takeaways',
      'r4-present',
      'r4-questions',
      'r4-consult',
      'r4-takeaways',
      'r5-present',
      'r5-questions',
      'r5-consult',
      'r5-takeaways',
      'plenary',
    ]);
  });

  it('rotates the client one round at a time, numbered 1 to 5', () => {
    const rounds = troikaConsultingDefinition.steps
      .filter((step) => step.roles !== undefined)
      .map((step) => step.roles?.round);
    expect(rounds).toEqual([1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5]);
  });

  it('hides the consultants’ ideas from the client during the consult, and keeps the takeaways held', () => {
    const consult = troikaConsultingDefinition.steps.find((step) => step.id === 'r1-consult');
    const declared = (id: string) => consult?.artifacts.find((artifact) => artifact.id === id);
    expect(declared('ideas')?.hiddenFrom).toBe('client');
    expect(declared('takeaways')?.held).toBe(true);
  });

  it('carries every challenge through each round step, so later rounds still have their client’s', () => {
    const missing = troikaConsultingDefinition.steps
      .filter((step) => step.roles !== undefined)
      .filter((step) => !step.artifacts.some((artifact) => artifact.id === 'challenge'))
      .map((step) => step.id);
    expect(missing).toEqual([]);
  });

  it('refuses roles on a solo step, which has no group to rotate through', () => {
    const structure = structuredClone(troikaConsulting);
    stepOf(structure, 'reflect').roles = { round: 1, pick: 'rotate' };
    expect(structureDefinitionSchema.safeParse(structure).success).toBe(false);
  });

  it('refuses a hidden artifact on a step that declares no roles', () => {
    const structure = structuredClone(troikaConsulting);
    stepOf(structure, 'r1-consult').roles = undefined;
    expect(structureDefinitionSchema.safeParse(structure).success).toBe(false);
  });
});
