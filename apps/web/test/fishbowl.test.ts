import { describe, expect, it } from 'vitest';

import type { BoardCard } from '#lib/surfaces/board';
import { carriedLabel, fishbowlQuestionOf } from '#lib/surfaces/fishbowl';

const STEPS = ['frame', 'circle', 'harvest'];

const card = (overrides: Partial<BoardCard>): BoardCard => ({
  artifactId: 'question',
  noteId: 'n1',
  owner: 'pat',
  ownerName: 'Pat',
  text: 'What do we want to understand?',
  stepId: 'frame',
  bornStepId: 'frame',
  held: false,
  ...overrides,
});

describe('the Fishbowl question selection', () => {
  it('keeps the newest question born in this structure run and treats carried cards as material', () => {
    const carried = card({
      noteId: 'root',
      text: 'PAT ROOT statement',
      stepId: 'frame',
      bornStepId: 'purpose',
      bornStructure: 'Nine Whys',
    });
    const older = card({ noteId: 'q0', text: 'An older question', bornStepId: 'frame' });
    const current = card({
      noteId: 'q1',
      text: 'What makes releases slip?',
      stepId: 'circle',
      bornStepId: 'frame',
    });
    const selected = fishbowlQuestionOf([carried, older, current], STEPS);
    expect(selected.current?.noteId).toBe('q1');
    expect(selected.current?.text).toBe('What makes releases slip?');
    expect(selected.carried.map((entry) => entry.noteId)).toEqual(['root', 'q0']);
  });

  it('never treats a carried card as the current question when none was written here', () => {
    const carried = card({
      noteId: 'root',
      text: 'PAT ROOT statement',
      bornStepId: 'purpose',
      bornStructure: 'Nine Whys',
    });
    const selected = fishbowlQuestionOf([carried], STEPS);
    expect(selected.current).toBeUndefined();
    expect(selected.carried).toEqual([carried]);
  });

  it('does not mistake a same-named step from another structure for this run’s question', () => {
    const foreign = card({
      noteId: 'foreign',
      text: 'Elsewhere question',
      bornStepId: 'frame',
      bornStructure: 'Another structure',
    });
    const selected = fishbowlQuestionOf([foreign], STEPS);
    expect(selected.current).toBeUndefined();
    expect(selected.carried).toEqual([foreign]);
  });

  it('labels carried material by its origin structure when all cards came from one', () => {
    const first = card({ noteId: 'a', bornStructure: 'Nine Whys', bornStepId: 'purpose' });
    const second = card({ noteId: 'b', bornStructure: 'Nine Whys', bornStepId: 'why-chain' });
    expect(carriedLabel([first, second])).toBe('Brought from Nine Whys (2)');
    expect(carriedLabel([first, card({ noteId: 'c', bornStructure: 'Other' })])).toBe(
      'Brought in (2)',
    );
    expect(carriedLabel([card({ noteId: 'd', bornStepId: 'frame' })])).toBe('Brought in (1)');
  });
});
