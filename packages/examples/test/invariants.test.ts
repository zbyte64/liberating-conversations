/**
 * Every shipped structure's example frames (base and stress) must satisfy the pure data
 * invariants in `src/invariants.ts` for every viewer: notes persist in their author's view,
 * private values stay out of another viewer's view, anonymous answers are not attributed, no
 * raw placeholder text appears in a rendered field, and one note id appears once per list.
 *
 * The random-string property test beside this file exercises the same predicates over arbitrary
 * strings and command sequences, including the summary screens.
 */
import { describe, expect, it } from 'vitest';

import { projectView } from '@libcon/agent-peer';

import {
  EXAMPLE_VARIANTS,
  STRUCTURE_EXAMPLES,
  invariantViolations,
  runExample,
  type Frame,
  type ViewerProjection,
} from '../src/index.js';

function projectionsOf(frame: Frame): ViewerProjection[] {
  return frame.state.roster.map((member) => ({
    peer: member.peer,
    view: projectView(frame.state, { peer: member.peer, now: 0, hostOffset: 0, log: [] }),
  }));
}

describe('structure example frames satisfy the data invariants', () => {
  for (const example of STRUCTURE_EXAMPLES) {
    for (const variant of EXAMPLE_VARIANTS) {
      it(`${example.structureId} (${variant})`, () => {
        const frames = runExample(example, { variant });
        expect(frames.length).toBeGreaterThan(0);
        for (const frame of frames) {
          const violations = invariantViolations(frame.state, projectionsOf(frame));
          expect(
            violations,
            `${example.structureId} ${variant} frame ${frame.id}: ${violations
              .map((violation) => `[${violation.check}] ${violation.message}`)
              .join('\n')}`,
          ).toEqual([]);
        }
        // A full room projects every frame for forty viewers; wise-crowds alone takes seconds.
      }, 30_000);
    }
  }
});
