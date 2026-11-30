/**
 * Test fixtures shared by the engine's unit tests.
 *
 * `lookup` resolves the real 1-2-4-All shipped in `@libcon/structures`, so the engine is
 * always tested against a real definition rather than a hand-rolled one. `testStructure`
 * adds a small structure with unusual steps (a non-skippable timer, a group-scoped artifact)
 * for the rules 1-2-4-All does not exercise.
 */
import {
  structureDefinitionSchema,
  STRUCTURES as SHIPPED_STRUCTURES,
  type StructureDefinition,
  type StructureInput,
} from '@libcon/structures';

export const STRUCTURES: readonly StructureDefinition[] = Object.freeze([
  // The real 1-2-4-All definition, as the app ships it.
  ...SHIPPED_STRUCTURES,
  structureDefinitionSchema.parse({
    id: 'engine-fixture',
    title: 'Engine fixture',
    summary: 'A structure shaped only to exercise engine rules.',
    attribution: { authors: 'Tests', url: 'https://example.test/engine-fixture' },
    invitation: 'What should the engine check?',
    steps: [
      {
        id: 'solo',
        title: 'Solo',
        prompt: 'Write one line.',
        grouping: { kind: 'solo' },
        durationMs: 60_000,
        timer: { pausable: true, extendable: true, skippable: false },
        artifacts: [
          { id: 'notes', kind: 'notes', label: 'My notes', scope: 'participant', carry: 'own' },
        ],
        visibility: 'agents-excluded',
      },
      {
        id: 'paired',
        title: 'Pairs',
        prompt: 'Share your line.',
        grouping: { kind: 'pairs' },
        durationMs: 120_000,
        artifacts: [
          {
            id: 'group-line',
            kind: 'notes',
            label: 'Our line',
            scope: 'group',
            carry: 'group',
          },
        ],
        visibility: 'group',
      },
      {
        id: 'harvest',
        title: 'All',
        prompt: 'Say one line each.',
        grouping: { kind: 'all' },
        durationMs: 30_000,
        artifacts: [
          { id: 'notes', kind: 'notes', label: 'My notes', scope: 'participant', carry: 'own' },
        ],
        visibility: 'all',
      },
    ],
  } satisfies StructureInput),
]);

export function lookup(id: string): StructureDefinition | undefined {
  return STRUCTURES.find((structure) => structure.id === id);
}

/** The id of the real structure the app ships (1-2-4-All). */
export const ONE_TWO_FOUR_ALL = '1-2-4-all';
/** The id of the fixture above. */
export const FIXTURE = 'engine-fixture';
