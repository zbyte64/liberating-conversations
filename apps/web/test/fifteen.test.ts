import type { FlowView } from '@libcon/agent-peer';
import { describe, expect, it } from 'vitest';

import {
  CONTROL_FLAG,
  flagsOf,
  keptBackCards,
  SHARED_STATUS,
  sharedCards,
} from '#lib/surfaces/fifteen';

type Rungs = FlowView['priorRungs'];
type Entry = Rungs[number]['entries'][number];
type EntryTags = FlowView['entryTags'];

const tag = (overrides: Partial<EntryTags[number]> = {}): EntryTags[number] => ({
  stepId: 'solo',
  artifactId: 'solo-notes',
  owner: 'ada',
  ownerName: 'Ada',
  entry: 'n1',
  tags: [CONTROL_FLAG],
  ...overrides,
});

const card = (overrides: Partial<Entry> = {}): Entry => ({
  owner: 'ada',
  ownerName: 'Ada',
  text: 'ask the team lead once',
  noteId: 'n1',
  status: SHARED_STATUS,
  ...overrides,
});

const rung = (overrides: Partial<Rungs[number]> = {}): Rungs[number] => ({
  stepId: 'solo',
  artifactId: 'solo-notes',
  label: 'My 15%',
  entries: [card()],
  ...overrides,
});

describe('flagsOf', () => {
  it('reads the flags on one card of one owner', () => {
    expect(flagsOf([tag()], 'solo-notes', 'ada', 'n1')).toEqual([CONTROL_FLAG]);
  });

  it('lets the last record for a card win, whichever step wrote it', () => {
    const tags = [
      tag({ stepId: 'solo', tags: [CONTROL_FLAG] }),
      tag({ stepId: 'consultation', tags: [] }),
    ];
    expect(flagsOf(tags, 'solo-notes', 'ada', 'n1')).toEqual([]);
  });

  it('ignores the same card id on another owner or artifact', () => {
    const tags = [tag({ owner: 'bo' }), tag({ artifactId: 'my-next-step' })];
    expect(flagsOf(tags, 'solo-notes', 'ada', 'n1')).toEqual([]);
  });

  it('keys by card id, not by the text of the card', () => {
    expect(flagsOf([tag({ entry: 'n1' })], 'solo-notes', 'ada', 'n2')).toEqual([]);
  });
});

describe('keptBackCards', () => {
  it('lists only my own cards not marked shared, ignoring the group and other artifacts', () => {
    const board: FlowView['myNotesBoard'] = [
      {
        artifactId: 'solo-notes',
        noteId: 'n1',
        owner: 'ada',
        ownerName: 'Ada',
        text: 'brought',
        stepId: 'solo',
        bornStepId: 'solo',
        held: false,
        status: SHARED_STATUS,
      },
      {
        artifactId: 'solo-notes',
        noteId: 'n2',
        owner: 'ada',
        ownerName: 'Ada',
        text: 'kept back',
        stepId: 'solo',
        bornStepId: 'solo',
        held: false,
      },
      {
        artifactId: 'solo-notes',
        noteId: 'n3',
        owner: 'bo',
        ownerName: 'Bo',
        text: 'someone else',
        stepId: 'solo',
        bornStepId: 'solo',
        held: false,
      },
      {
        artifactId: 'help',
        noteId: 'n4',
        owner: 'ada',
        ownerName: 'Ada',
        text: 'help offered',
        stepId: 'consultation',
        bornStepId: 'consultation',
        held: false,
      },
    ];
    expect(keptBackCards(board, 'solo-notes', 'ada').map((card) => card.noteId)).toEqual(['n2']);
  });

  it('lists a card kept from an earlier step but not one added on the running step', () => {
    const board: FlowView['myNotesBoard'] = [
      {
        artifactId: 'solo-notes',
        noteId: 'n2',
        owner: 'ada',
        ownerName: 'Ada',
        text: 'kept from solo',
        stepId: 'solo',
        bornStepId: 'solo',
        held: false,
      },
      {
        artifactId: 'solo-notes',
        noteId: 'n5',
        owner: 'ada',
        ownerName: 'Ada',
        text: 'added during consultation',
        stepId: 'consultation',
        bornStepId: 'consultation',
        held: false,
      },
    ];
    expect(
      keptBackCards(board, 'solo-notes', 'ada', 'consultation').map((card) => card.noteId),
    ).toEqual(['n2']);
  });
});

describe('sharedCards', () => {
  it('keeps only the cards their author brought to the group', () => {
    const rungs = [
      rung({
        entries: [
          card({ text: 'shared', noteId: 'n1' }),
          { owner: 'ada', ownerName: 'Ada', text: 'kept to myself', noteId: 'n2' },
        ],
      }),
    ];
    expect(sharedCards(rungs, 'solo-notes').map((shared) => shared.noteId)).toEqual(['n1']);
  });

  it('shows the newest text of a carried card and keeps the rung it was born on', () => {
    const rungs = [
      rung({ stepId: 'solo', entries: [card({ text: 'draft' })] }),
      rung({ stepId: 'consultation', entries: [card({ text: 'sharper' })] }),
    ];
    const [shared] = sharedCards(rungs, 'solo-notes');
    expect(shared).toMatchObject({ text: 'sharper', stepId: 'consultation', bornStepId: 'solo' });
  });

  it('reads only the artifact it is asked about', () => {
    expect(sharedCards([rung({ artifactId: 'my-next-step' })], 'solo-notes')).toEqual([]);
  });

  it('drops a card its author took back in a later rung', () => {
    const rungs = [
      rung({ stepId: 'solo' }),
      rung({
        stepId: 'consultation',
        entries: [{ owner: 'ada', ownerName: 'Ada', text: 'ask the team lead once', noteId: 'n1' }],
      }),
    ];
    expect(sharedCards(rungs, 'solo-notes')).toEqual([]);
  });
});
