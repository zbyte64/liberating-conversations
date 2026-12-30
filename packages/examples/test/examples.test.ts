/**
 * Every shipped structure's example is a real session: it must run through the engine with
 * no refused command, produce one frame per step and round the room runs, be deterministic,
 * and have every person in the room post something. Both the base example and its generated
 * stress variant (twelve people, long text) are checked.
 */
import { describe, expect, it } from 'vitest';

import { groupsOf } from '@libcon/engine';
import { STRUCTURES, type StructureDefinition } from '@libcon/structures';

import { STRUCTURE_EXAMPLES, runExample, type Frame } from '../src/index.js';

interface Slice {
  readonly stepIndex: number;
  readonly round: number;
}

function humanPeers(frames: readonly Frame[]): string[] {
  const roster = frames[0]?.state.roster ?? [];
  return roster.filter((member) => !member.agent).map((member) => member.peer);
}

/**
 * The step×round slices a room of this size actually runs: the engine skips a station round
 * past the walk's stations and a rotating Troika round no group has a client for.
 */
function expectedSlices(structure: StructureDefinition, frames: readonly Frame[]): Slice[] {
  const people = humanPeers(frames);
  const stationStep = structure.steps.find((step) => step.grouping.kind === 'stations');
  const stationArtifact =
    stationStep?.grouping.kind === 'stations' ? stationStep.grouping.from : undefined;
  const stationCount =
    stationArtifact === undefined
      ? 0
      : new Set(
          (frames[0]?.state.artifacts ?? [])
            .filter(
              (artifact) => artifact.artifactId === stationArtifact && artifact.deleted !== true,
            )
            .map((artifact) => artifact.owner),
        ).size;

  const slices: Slice[] = [];
  for (const [stepIndex, step] of structure.steps.entries()) {
    if (step.grouping.kind === 'stations' && (step.grouping.round ?? 0) > stationCount) {
      continue;
    }
    // A step with nothing left to settle is skipped by rule (a rework round after an all-green
    // fit check); the engine tests pin that rule, and the example takes the settled path.
    if (
      step.skipWhenSettled !== undefined &&
      !frames.some((frame) => frame.stepIndex === stepIndex)
    ) {
      continue;
    }
    if (step.roles?.pick === 'rotate') {
      const min = step.grouping.kind === 'groupsOf' ? step.grouping.min : 2;
      const max = step.grouping.kind === 'groupsOf' ? step.grouping.max : people.length;
      const groups = groupsOf(people, min, max);
      const largest = Math.max(...groups.map((group) => group.length));
      if (largest < step.roles.round) continue;
    }
    for (let round = 1; round <= (step.rounds ?? 1); round += 1) {
      slices.push({ stepIndex, round });
    }
  }
  return slices;
}

function assertFrames(structure: StructureDefinition, frames: readonly Frame[]): void {
  const expected = expectedSlices(structure, frames);
  expect(frames.map((frame) => frame.id)).toEqual(
    expected.map(({ stepIndex, round }) => `${structure.id}/${stepIndex}.${round}`),
  );
  for (const frame of frames) {
    expect(frame.state.summary).toBeNull();
    expect(frame.state.current).toEqual({
      structureId: structure.id,
      stepIndex: frame.stepIndex,
    });
    expect(frame.state.stepRound ?? frame.state.timer?.round ?? 1).toBe(frame.round);
  }
  const posted = new Set<string>();
  for (const frame of frames) {
    for (const artifact of [...frame.state.artifacts, ...frame.state.outputs]) {
      if (artifact.deleted === true || artifact.held === true) continue;
      posted.add(artifact.owner);
    }
  }
  for (const peer of humanPeers(frames)) {
    expect(posted.has(peer), `${peer} posted nothing in ${structure.id}`).toBe(true);
  }
}

describe('structure examples cover the catalog', () => {
  it('has one example per shipped structure, in the catalog order', () => {
    expect(STRUCTURE_EXAMPLES.map((example) => example.structureId)).toEqual(
      STRUCTURES.map((structure) => structure.id),
    );
  });
});

for (const structure of STRUCTURES) {
  describe(structure.id, () => {
    const example = STRUCTURE_EXAMPLES.find((candidate) => candidate.structureId === structure.id);
    if (!example) throw new Error(`${structure.id}: missing example`);

    it('runs the base example deterministically with one frame per step and round', () => {
      const first = runExample(example, { variant: 'base' });
      const second = runExample(example, { variant: 'base' });
      assertFrames(structure, first);
      expect(second).toEqual(first);
    });

    it('runs the stress variant deterministically and every persona posts', () => {
      const first = runExample(example, { variant: 'stress' });
      const second = runExample(example, { variant: 'stress' });
      assertFrames(structure, first);
      expect(second).toEqual(first);
    });
  });
}
