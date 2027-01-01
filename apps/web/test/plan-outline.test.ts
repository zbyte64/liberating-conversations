/** The plan on the frame, in the words a room reads before agreeing to it (ADR 0058). */
import { describe, expect, it } from 'vitest';

import type { FlowView } from '@libcon/agent-peer';

import { planOutline } from '#lib/room/plan-outline';

describe('the plan a room agrees, in words', () => {
  it('gives each structure its time and question, and each step who, what and how long', () => {
    const plan = {
      steps: [{ structureId: 'x-pairs', invitation: 'What next?' }],
      structures: [
        {
          id: 'x-pairs',
          title: 'Pairs',
          invitation: 'Unused',
          steps: [
            {
              id: 'meet',
              title: 'Meet',
              grouping: { kind: 'rotatePairs' },
              durationMs: 120_000,
              rounds: 3,
              artifacts: [{ id: 'notes', kind: 'notes' }],
              visibility: 'group',
            },
          ],
        },
      ],
    } as unknown as FlowView['stringPlan'];
    expect(planOutline(plan)).toEqual([
      {
        title: 'Pairs',
        custom: true,
        time: '6 min',
        question: 'What next?',
        steps: [{ title: 'Meet', facts: 'In pairs · write · 3 rounds of 2 min' }],
      },
    ]);
  });
});
