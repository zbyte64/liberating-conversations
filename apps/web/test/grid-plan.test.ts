import { describe, expect, it } from 'vitest';

import { structureDefinitionSchema, summarizeStructure } from '@libcon/structures';

import { structureDefinitionFromPlan } from '#lib/plan-definition';

describe('grid in resolved plans (ADR 0043)', () => {
  it('rebuilds a custom structure’s grid declaration from its resolved plan', () => {
    const definition = structureDefinitionSchema.parse({
      id: 'x-grid-demo',
      title: 'Grid demo',
      summary: 'A custom structure with a grid.',
      attribution: { authors: 'Ada' },
      invitation: 'What should the grid hold?',
      steps: [
        {
          id: 'fill',
          title: 'Fill',
          prompt: 'Fill the grid.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'sheet',
              kind: {
                kind: 'grid',
                rows: { kind: 'labels', labels: [{ id: 'alpha', label: 'Alpha' }] },
                columns: [{ id: 'value', label: 'Value', cell: 'text' }],
                write: 'any',
              },
              label: 'Sheet',
              carry: 'none',
            },
          ],
        },
      ],
    });
    const plan = summarizeStructure(definition);
    const rebuilt = structureDefinitionFromPlan(plan);
    if (rebuilt === undefined) throw new Error('expected the plan to rebuild');
    expect(rebuilt.id).toBe('x-grid-demo');
    const step = rebuilt.steps[0];
    const artifact = step?.artifacts?.[0];
    expect(artifact?.kind).toEqual({
      kind: 'grid',
      rows: { kind: 'labels', labels: [{ id: 'alpha', label: 'Alpha' }] },
      columns: [{ id: 'value', label: 'Value', cell: 'text' }],
      write: 'any',
    });
    expect(structureDefinitionSchema.safeParse(rebuilt).success).toBe(true);
  });
});
