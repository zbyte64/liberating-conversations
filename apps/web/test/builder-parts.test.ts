import { describe, expect, it } from 'vitest';

import { exportDraft, toStringInput } from '#lib/builder/build';
import {
  groupShapeOf,
  groupSizeOf,
  groupingWords,
  producesLabels,
  stepGroupingWords,
  structurePromise,
} from '#lib/builder/describe';
import { add, setBoardKeep, setDuration, setInvitation } from '#lib/builder/draft';
import { newBuilder, structureOf } from '#lib/builder/model';
import { cohortUnavailableReason, defaultAsyncTempo, tempoEquals } from '#lib/builder/tempo';

const ONE_TWO_FOUR_ALL = '1-2-4-all';

function draftOf(...ids: string[]) {
  return ids.reduce((draft, id) => add(draft, id), newBuilder());
}

describe('builder: structure descriptions', () => {
  it('draws each step’s group shape in order', () => {
    const structure = structureOf(ONE_TWO_FOUR_ALL);
    if (!structure) throw new Error('1-2-4-All is not in the library');
    expect(groupShapeOf(structure)).toEqual([
      { label: '1', dots: 1, kind: 'count' },
      { label: '2', dots: 2, kind: 'count' },
      { label: '4', dots: 4, kind: 'count' },
      { label: 'All', dots: 0, kind: 'all' },
    ]);
    expect(groupSizeOf(structure)).toBe('alone, pairs, groups of 4, everyone together');
    const shift = structureOf('shift-and-share');
    if (!shift) throw new Error('Shift & Share is not in the library');
    expect(groupShapeOf(shift).some((token) => token.kind === 'stations')).toBe(true);
  });

  it('puts every grouping rule into plain words, including rounds', () => {
    expect(groupingWords({ kind: 'solo', source: 'own' })).toBe('each person alone');
    expect(groupingWords({ kind: 'pairs', across: 'adjacent' })).toBe('in pairs');
    expect(groupingWords({ kind: 'rotatePairs', rotating: true, avoidRounds: 3 })).toBe(
      'in rotating pairs',
    );
    expect(groupingWords({ kind: 'rotatePairs', rotating: false, avoidRounds: 3 })).toBe(
      'in fresh pairs',
    );
    expect(groupingWords({ kind: 'groupsOf', min: 4, max: 4 })).toBe('in groups of 4');
    expect(groupingWords({ kind: 'groupsOf', min: 4, max: 6 })).toBe('in groups of 4–6');
    expect(groupingWords({ kind: 'merge', size: 4 })).toBe('merging into groups of 4');
    expect(groupingWords({ kind: 'fold', from: 'stance', size: 2 })).toBe(
      'folded into groups of 2',
    );
    expect(groupingWords({ kind: 'all' })).toBe('everyone together');
    expect(groupingWords({ kind: 'stations', from: 'stations', round: 1 })).toBe(
      'small groups at stations',
    );
    expect(
      stepGroupingWords({
        grouping: { kind: 'rotatePairs', rotating: true, avoidRounds: 3 },
        rounds: 3,
      }),
    ).toBe('3 rounds, in rotating pairs');
  });

  it('leads with the promise and falls back to the first summary sentence', () => {
    const structure = structureOf(ONE_TWO_FOUR_ALL);
    if (!structure) throw new Error('1-2-4-All is not in the library');
    expect(structurePromise(structure)).toBe(structure.promise);
    const { promise: _promise, ...withoutPromise } = structure;
    expect(
      structurePromise({ ...withoutPromise, summary: 'First sentence here. More text.' }),
    ).toBe('First sentence here.');
    expect(structurePromise({ ...withoutPromise, summary: 'No sentence end' })).toBe(
      'No sentence end',
    );
  });

  it('names what a structure leaves the room with in produces order', () => {
    const structure = structureOf(ONE_TWO_FOUR_ALL);
    if (!structure) throw new Error('1-2-4-All is not in the library');
    expect(producesLabels(structure)).toEqual(['Our idea', 'Harvest']);
  });
});

describe('builder: tempo helpers and draft shape', () => {
  it('treats a tempo with omitted gate defaults as equal to its explicit form', () => {
    expect(
      tempoEquals(
        { kind: 'async', gate: { silence: 'abstain', hand: false, whenAllDone: false } },
        { kind: 'async', gate: { silence: 'abstain' } },
      ),
    ).toBe(true);
    expect(
      tempoEquals(
        { kind: 'async', gate: { quorum: 2, silence: 'abstain' } },
        { kind: 'cohort', gate: { quorum: 2, silence: 'abstain' } },
      ),
    ).toBe(false);
    expect(
      tempoEquals({ kind: 'sync' }, { kind: 'async', gate: { hand: true, silence: 'abstain' } }),
    ).toBe(false);
    expect(defaultAsyncTempo()).toEqual({
      kind: 'async',
      gate: { whenAllDone: true, silence: 'abstain' },
    });
  });

  it('explains why a step with roles cannot run with cohort tempo', () => {
    expect(cohortUnavailableReason('troika-consulting', 'r1-present')).toMatch(
      /gives people roles/,
    );
  });

  it('marks and clears a side board as a ledger board', () => {
    let draft = draftOf(ONE_TWO_FOUR_ALL);
    draft = setBoardKeep(draft, 'agreements', true);
    expect(draft.boards?.find((board) => board.id === 'agreements')?.keep).toBe(true);
    draft = setBoardKeep(draft, 'agreements', false);
    expect(draft.boards?.find((board) => board.id === 'agreements')?.keep).toBeUndefined();
  });

  it('writes only the fields that differ into the string input', () => {
    expect(toStringInput(newBuilder())).toBeUndefined();
    const plain = toStringInput(draftOf(ONE_TWO_FOUR_ALL)) as {
      steps: Array<Record<string, unknown>>;
    };
    expect(plain.steps[0]).toMatchObject({
      structureId: ONE_TWO_FOUR_ALL,
      run: 'full',
      carryOver: [],
    });
    expect(plain.steps[0]).not.toHaveProperty('durationMs');
    expect(plain.steps[0]).not.toHaveProperty('invitation');

    let edited = add(newBuilder({ id: 'shaped' }), ONE_TWO_FOUR_ALL);
    edited = setDuration(edited, 0, 1500);
    edited = setInvitation(edited, 0, 'What matters now?');
    const shaped = toStringInput(edited) as { steps: Array<Record<string, unknown>> };
    expect(shaped.steps[0]).toMatchObject({
      structureId: ONE_TWO_FOUR_ALL,
      durationMs: 1500,
      invitation: 'What matters now?',
    });
    expect(JSON.parse(exportDraft(edited))).toMatchObject({ string: { id: 'shaped' } });
  });
});
