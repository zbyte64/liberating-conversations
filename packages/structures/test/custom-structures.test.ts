import { describe, expect, it } from 'vitest';

import { structurePlanSchema } from '@libcon/protocol';

import {
  ONE_TWO_FOUR_ALL_ID,
  STRUCTURES,
  findStructure,
  lsStringSchema,
  parseLsString,
  plansFor,
  readStringFile,
  resolveStructure,
  structureDefinitionSchema,
  summarizeStructure,
  toExpandedString,
  toStringFile,
  type StructureInput,
} from '../src/index.js';

/** A minimal valid custom structure with a board and no attribution URL (ADR 0040 §1). */
function customDefinition(overrides: Partial<StructureInput> = {}): StructureInput {
  return {
    id: 'x-custom-demo',
    title: 'Custom demo',
    summary: 'A small custom structure.',
    attribution: { authors: 'Ada' },
    invitation: 'Where does the card go?',
    boards: [
      {
        id: 'small',
        title: 'Small board',
        svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect data-zone="left" x="0" y="0" width="50" height="100"/><rect data-zone="right" x="50" y="0" width="50" height="100"/></svg>',
      },
    ],
    steps: [
      {
        id: 'place',
        title: 'Place a card',
        prompt: 'Write a card and place it.',
        facilitatorNote: 'Keep an eye on the left.',
        grouping: { kind: 'solo' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'notes',
            kind: {
              kind: 'notes',
              zones: [
                { id: 'left', label: 'Left' },
                { id: 'right', label: 'Right' },
              ],
            },
            label: 'Cards',
          },
        ],
        visibility: 'all',
        surface: { component: 'template-board', board: 'small' },
      },
    ],
    ...overrides,
  };
}

function customString(definition: StructureInput = customDefinition()) {
  return parseLsString({
    id: 'custom-string',
    title: 'Custom string',
    summary: 'One custom structure.',
    invitation: 'Where does it go?',
    steps: [{ structureId: String(definition.id) }],
    structures: [definition],
  });
}

describe('custom structures in an LS string (ADR 0040 §1)', () => {
  it('never lets a library id start with x-', () => {
    for (const structure of STRUCTURES) {
      expect(structure.id.startsWith('x-'), structure.id).toBe(false);
    }
  });

  it('resolves an x- id only to its string inline definition and other ids only to the library', () => {
    const string = customString();
    expect(resolveStructure('x-custom-demo', string)?.title).toBe('Custom demo');
    expect(resolveStructure('x-custom-demo')).toBeUndefined();
    expect(resolveStructure(ONE_TWO_FOUR_ALL_ID, string)?.id).toBe(ONE_TWO_FOUR_ALL_ID);
    // A library id cannot be shadowed by a different inline definition.
    expect(resolveStructure(ONE_TWO_FOUR_ALL_ID, string)).toEqual(
      findStructure(ONE_TWO_FOUR_ALL_ID),
    );
  });

  it('refuses an inline definition that tries to use a library id or an invalid shape', () => {
    const shadow = customString().structures;
    expect(shadow).toHaveLength(1);
    const shadowed = lsStringSchema.safeParse({
      id: 'shadow',
      title: 'Shadow',
      summary: 'Trying to shadow 1-2-4-All.',
      invitation: 'Question?',
      steps: [{ structureId: ONE_TWO_FOUR_ALL_ID }],
      structures: [customDefinition({ id: ONE_TWO_FOUR_ALL_ID })],
    });
    expect(shadowed.success).toBe(false);
    const invalid = lsStringSchema.safeParse({
      id: 'invalid-custom',
      title: 'Invalid custom',
      summary: 'A custom definition with no steps.',
      invitation: 'Question?',
      steps: [{ structureId: 'x-bad' }],
      structures: [customDefinition({ id: 'x-bad', steps: [] })],
    });
    expect(invalid.success).toBe(false);
    expect(
      structureDefinitionSchema.safeParse(
        customDefinition({
          id: 'x-nourl',
          attribution: { authors: 'Ada', url: 'http://bad.test/' },
        }),
      ).success,
    ).toBe(false);
    // A library id still needs its canonical https URL; a custom id may omit it.
    expect(
      structureDefinitionSchema.safeParse(
        customDefinition({ id: 'library-without-url', attribution: { authors: 'Ada' } }),
      ).success,
    ).toBe(false);
  });

  it('accepts a custom definition without an attribution URL and labels it by its x- id', () => {
    const parsed = structureDefinitionSchema.parse(customDefinition());
    expect(parsed.attribution.url).toBeUndefined();
    expect(parsed.attribution.authors).toBe('Ada');
    const plans = plansFor(customString());
    expect(plans[0]?.attribution.url).toBeUndefined();
    expect(plans[0]?.steps[0]?.facilitatorNote).toBe('Keep an eye on the left.');
    expect(plans[0]?.steps[0]?.surface?.board).toBe('small');
    expect(structurePlanSchema.safeParse(plans[0]).success).toBe(true);
  });

  it('carries a zone capacity through summary, plan validation and a string file round-trip', () => {
    const definition = customDefinition();
    const notes = definition.steps[0]?.artifacts?.[0];
    if (notes === undefined || notes.kind.kind !== 'notes') {
      throw new Error('the custom structure has zoned notes');
    }
    notes.kind.zones = [
      { id: 'left', label: 'Left', capacity: 2 },
      { id: 'right', label: 'Right', capacity: 50 },
    ];
    const plan = summarizeStructure(structureDefinitionSchema.parse(definition));
    expect(structurePlanSchema.safeParse(plan).success).toBe(true);
    expect(plan.steps[0]?.artifacts[0]?.zones).toEqual([
      { id: 'left', label: 'Left', capacity: 2 },
      { id: 'right', label: 'Right', capacity: 50 },
    ]);
    const string = customString(definition);
    const file = toStringFile(string);
    const read = readStringFile(JSON.stringify(file));
    expect(read.ok, read.ok ? '' : read.error).toBe(true);
    if (!read.ok) return;
    expect(read.file.structures[0]?.steps[0]?.artifacts[0]?.zones).toEqual([
      { id: 'left', label: 'Left', capacity: 2 },
      { id: 'right', label: 'Right', capacity: 50 },
    ]);
  });

  it('carries inline definitions and their plans through a string file round-trip', () => {
    const string = customString();
    const file = toStringFile(string);
    expect(file.string.structures).toHaveLength(1);
    expect(file.structures[0]?.id).toBe('x-custom-demo');
    expect(file.structures[0]?.boards?.[0]?.id).toBe('small');
    const read = readStringFile(JSON.stringify(file));
    expect(read.ok, read.ok ? '' : read.error).toBe(true);
    if (!read.ok) return;
    expect(read.file.string).toEqual(string);
    expect(read.file.structures).toEqual(file.structures);
    expect(toExpandedString(string).structures.map((structure) => structure.id)).toEqual([
      'x-custom-demo',
    ]);
  });

  it('refuses an invalid inline definition at every string entry point', () => {
    const bad = customString().structures?.[0] as StructureInput;
    const broken = { ...bad, id: 'x-bad', steps: [] };
    const input = {
      id: 'bad-string',
      title: 'Bad string',
      summary: 'One broken custom structure.',
      invitation: 'Question?',
      steps: [{ structureId: 'x-bad' }],
      structures: [broken],
    };
    expect(lsStringSchema.safeParse(input).success).toBe(false);
    expect(() => parseLsString(input)).toThrow();
    expect(() => plansFor(input as never)).toThrow();
    const okFile = toStringFile(customString());
    const tamperedFile = {
      ...okFile,
      string: { ...okFile.string, structures: [broken] },
    };
    expect(readStringFile(JSON.stringify(tamperedFile)).ok).toBe(false);
  });

  it('derives a custom plan from the inline definition even if the file plan was tampered', () => {
    const file = JSON.parse(JSON.stringify(toStringFile(customString()))) as {
      structures: Array<Record<string, unknown>>;
      string: Record<string, unknown>;
    };
    const plan = file.structures[0] as Record<string, unknown>;
    const steps = plan['steps'] as Array<Record<string, unknown>>;
    (steps[0] as Record<string, unknown>)['prompt'] = 'Tampered prompt';
    const read = readStringFile(JSON.stringify(file));
    expect(read.ok, read.ok ? '' : read.error).toBe(true);
    if (!read.ok) return;
    expect(read.file.structures[0]?.steps[0]?.prompt).toBe('Write a card and place it.');
  });

  it('checks a plan against the schema and refuses malformed plans', () => {
    const plan = summarizeStructure(structureDefinitionSchema.parse(customDefinition()));
    expect(structurePlanSchema.safeParse(plan).success).toBe(true);
    expect(structurePlanSchema.safeParse({ ...plan, steps: [] }).success).toBe(false);
    expect(
      structurePlanSchema.safeParse({
        ...plan,
        steps: [{ ...plan.steps[0], artifacts: [{ ...plan.steps[0]?.artifacts[0], scope: 'x' }] }],
      }).success,
    ).toBe(false);
  });
});
