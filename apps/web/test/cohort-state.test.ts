import { describe, expect, it } from 'vitest';

import {
  isWaitingForNext,
  nameList,
  nodeCountsLabel,
  nodeStateLabel,
  waitingLine,
  waitingSentence,
  type CohortView,
} from '#lib/room/cohort-state';

const cohort = (overrides: Partial<CohortView> = {}): CohortView => ({
  myNode: 'n2-1',
  waitingFor: ['Ada', 'Ben'],
  nodes: [
    {
      id: 'n2-1',
      stepId: 'pairs',
      stepTitle: 'Pairs',
      members: ['You', 'Cy'],
      state: 'closed',
      contributed: 2,
      done: 2,
    },
    {
      id: 'n2-2',
      stepId: 'pairs',
      stepTitle: 'Pairs',
      members: ['Ada', 'Ben'],
      state: 'open',
      contributed: 1,
      done: 0,
    },
  ],
  ...overrides,
});

describe('cohort waiting wording', () => {
  it('lists names in plain words', () => {
    expect(nameList(['Ada'])).toBe('Ada');
    expect(nameList(['Ada', 'Ben'])).toBe('Ada and Ben');
    expect(nameList(['Ada', 'Ben', 'Cy'])).toBe('Ada, Ben and Cy');
    expect(nameList([])).toBe('');
  });

  it('names the pair that has to finish first', () => {
    expect(waitingSentence(['Ada', 'Ben'])).toBe('Waiting for Ada and Ben to finish their pair.');
    expect(waitingSentence(['Ada', 'Ben', 'Cy'])).toBe(
      'Waiting for Ada, Ben and Cy to finish their group.',
    );
    expect(waitingSentence([])).toBe('');
  });

  it('is waiting only when my node is closed and others are still named', () => {
    expect(isWaitingForNext(cohort())).toBe(true);
    expect(waitingLine(cohort())).toBe('Waiting for Ada and Ben to finish their pair.');
    expect(isWaitingForNext(null)).toBe(false);
    expect(isWaitingForNext(cohort({ waitingFor: [] }))).toBe(false);
    expect(
      isWaitingForNext(
        cohort({
          nodes: [
            {
              id: 'n2-1',
              stepId: 'pairs',
              stepTitle: 'Pairs',
              members: ['You', 'Cy'],
              state: 'open',
              contributed: 0,
              done: 0,
            },
          ],
        }),
      ),
    ).toBe(false);
  });

  it('labels node states and counts without content', () => {
    expect(nodeStateLabel('waiting')).toBe('Waiting for its group');
    expect(nodeStateLabel('open')).toBe('Open');
    expect(nodeStateLabel('closed')).toBe('Closed');
    expect(nodeCountsLabel({ contributed: 3, done: 2, members: ['a', 'b', 'c', 'd'] })).toBe(
      '3 contributed · 2 of 4 done',
    );
  });
});
