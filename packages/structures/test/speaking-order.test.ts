import { describe, expect, it } from 'vitest';

import {
  parseLsString,
  readStringFile,
  structureDefinitionSchema,
  structureStepSchema,
  summarizeStructure,
  toStringFile,
  type StructureInput,
} from '../src/index.js';

const step = {
  id: 'talk',
  title: 'Check-in',
  prompt: 'Say how you are.',
  grouping: { kind: 'all' as const },
  durationMs: 60_000,
  artifacts: [],
};

const definition: StructureInput = {
  id: 'x-turn-round',
  title: 'Turn round',
  summary: 'A structure with one spoken round.',
  attribution: { authors: 'Tests', url: 'https://example.test/turn' },
  invitation: 'Say how you are.',
  steps: [{ ...step, speakingOrder: { seconds: 45, noPass: true } }],
};

function stringFile() {
  const string = parseLsString({
    id: 'turn-string-test',
    title: 'Turn string',
    summary: 'One custom structure.',
    invitation: 'Say how you are.',
    steps: [{ structureId: 'x-turn-round' }],
    structures: [definition],
  });
  return toStringFile(string);
}

describe('speakingOrder on a step', () => {
  it('validates seconds as a whole number from 5 to 3600 and allows an empty declaration', () => {
    expect(structureStepSchema.safeParse({ ...step, speakingOrder: {} }).success).toBe(true);
    expect(
      structureStepSchema.safeParse({ ...step, speakingOrder: { seconds: 45, noPass: true } })
        .success,
    ).toBe(true);
    for (const seconds of [4, 2.5, 3601, 0, -10]) {
      expect(
        structureStepSchema.safeParse({ ...step, speakingOrder: { seconds } }).success,
        `seconds ${seconds}`,
      ).toBe(false);
    }
  });

  it('summarises into the plan and round-trips through a string file', () => {
    const parsed = structureDefinitionSchema.parse(definition);
    expect(summarizeStructure(parsed).steps[0]?.speakingOrder).toEqual({
      seconds: 45,
      noPass: true,
    });
    const read = readStringFile(JSON.stringify(stringFile()));
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.file.structures[0]?.steps[0]?.speakingOrder).toEqual({
        seconds: 45,
        noPass: true,
      });
    }
  });

  it('rejects an out-of-range speakingOrder.seconds read from a string file', () => {
    const file = stringFile();
    const tampered = {
      ...file,
      structures: file.structures.map((structure) => ({
        ...structure,
        steps: structure.steps.map((entry) => ({
          ...entry,
          speakingOrder: { seconds: 2.5 },
        })),
      })),
    };
    const read = readStringFile(JSON.stringify(tampered));
    expect(read.ok).toBe(false);
    if (!read.ok) expect(read.error).toMatch(/speakingOrder\.seconds/);
  });
});
