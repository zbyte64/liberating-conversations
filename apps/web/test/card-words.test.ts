import { describe, expect, it } from 'vitest';
import type { ArtifactView } from '@libcon/agent-peer';

import { takesDot, votables } from '../src/lib/artifact-panels/helpers';
import { datePieces } from '../src/lib/notes/whole-dates';
import { attachedNoun, attachedWords } from '../src/lib/room/attached-words';

const view = (over: Partial<ArtifactView>): ArtifactView =>
  ({
    artifactId: 'tests',
    kind: 'notes',
    owner: 'ada',
    label: 'First tests',
    declarationLabel: 'First tests',
    text: 'try it by hand',
    entries: [],
    ...over,
  }) as ArtifactView;

describe('whole dates', () => {
  it('cuts a text at its dates and loses nothing', () => {
    const text = 'Sign by 2027-01-22: then 2027-02-01.';
    expect(datePieces(text).filter((piece) => piece.date)).toEqual([
      { text: '2027-01-22', date: true },
      { text: '2027-02-01', date: true },
    ]);
    expect(
      datePieces(text)
        .map((piece) => piece.text)
        .join(''),
    ).toBe(text);
  });

  it('leaves a longer number with hyphens alone', () => {
    expect(datePieces('part 12-2027-01-22-9').some((piece) => piece.date)).toBe(false);
  });
});

describe('a group of hung cards without cards', () => {
  it('uses the word of its own declaration', () => {
    expect(attachedNoun(view({}))).toBe('first test');
    expect(attachedWords(view({})).empty).toBe('No first tests here yet.');
  });

  it('says what is kept back, and that a count would be partial', () => {
    expect(attachedWords(view({ reveal: 'step-end' }))).toEqual({
      empty: 'What others write here opens when this step ends.',
      partial: true,
    });
  });

  it('says the writing is over', () => {
    expect(attachedWords(view({ readOnly: true, reveal: 'step-end' }))).toEqual({
      empty: 'Nobody wrote a first test here.',
      partial: false,
    });
  });
});

describe('what a vote is about', () => {
  const votes = view({ artifactId: 'dots', kind: 'votes', of: 'tests', othersOnly: true });
  const mine = view({ noteId: 'n1' });
  const option = view({ artifactId: 'options', noteId: 'n2' });

  it('lists every card on the ballot and no other', () => {
    expect(votables([mine, option, votes], votes)).toEqual([mine]);
  });

  it('takes no dot from an author on an others-only vote', () => {
    expect(takesDot(votes, mine, 'ada')).toBe(false);
    expect(takesDot(votes, mine, 'bo')).toBe(true);
    expect(takesDot(votes, option, 'bo')).toBe(false);
  });
});
