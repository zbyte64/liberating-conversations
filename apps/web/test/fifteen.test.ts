import type { FlowView } from '@libcon/agent-peer';
import { describe, expect, it } from 'vitest';

import { CONTROL_FLAG, flagsOf, SHARE_FLAG, sharedCards } from '#lib/surfaces/fifteen';

type Rungs = FlowView['priorRungs'];
type EntryTags = FlowView['entryTags'];

const tag = (overrides: Partial<EntryTags[number]> = {}): EntryTags[number] => ({
  stepId: 'solo',
  artifactId: 'solo-notes',
  owner: 'ada',
  ownerName: 'Ada',
  entry: 'n1',
  tags: [SHARE_FLAG],
  ...overrides,
});

const rung = (overrides: Partial<Rungs[number]> = {}): Rungs[number] => ({
  stepId: 'solo',
  artifactId: 'solo-notes',
  label: 'My 15%',
  entries: [{ owner: 'ada', ownerName: 'Ada', text: 'ask the team lead once', noteId: 'n1' }],
  ...overrides,
});

describe('flagsOf', () => {
  it('reads the flags on one card of one owner', () => {
    const tags = [tag({ tags: [CONTROL_FLAG, SHARE_FLAG] })];
    expect(flagsOf(tags, 'solo-notes', 'ada', 'n1')).toEqual([CONTROL_FLAG, SHARE_FLAG]);
  });

  it('lets the last record for a card win, whichever step wrote it', () => {
    const tags = [
      tag({ stepId: 'solo', tags: [SHARE_FLAG] }),
      tag({ stepId: 'consultation', tags: [CONTROL_FLAG] }),
    ];
    expect(flagsOf(tags, 'solo-notes', 'ada', 'n1')).toEqual([CONTROL_FLAG]);
  });

  it('ignores the same card id on another owner or artifact', () => {
    const tags = [
      tag({ owner: 'bo', tags: [SHARE_FLAG] }),
      tag({ artifactId: 'my-next-step', tags: [SHARE_FLAG] }),
    ];
    expect(flagsOf(tags, 'solo-notes', 'ada', 'n1')).toEqual([]);
  });

  it('keys by card id, not by the text of the card', () => {
    const tags = [tag({ entry: 'n1', tags: [SHARE_FLAG] })];
    expect(flagsOf(tags, 'solo-notes', 'ada', 'n2')).toEqual([]);
  });
});

describe('sharedCards', () => {
  it('keeps only the cards their author brought to the group', () => {
    const rungs = [
      rung({
        entries: [
          { owner: 'ada', ownerName: 'Ada', text: 'shared', noteId: 'n1' },
          { owner: 'ada', ownerName: 'Ada', text: 'kept to myself', noteId: 'n2' },
        ],
      }),
    ];
    const tags = [tag({ entry: 'n1', tags: [SHARE_FLAG] }), tag({ entry: 'n2', tags: [] })];
    expect(sharedCards(rungs, tags, 'solo-notes').map((card) => card.noteId)).toEqual(['n1']);
  });

  it('does not count a card marked only "no permission needed"', () => {
    const rungs = [rung()];
    const tags = [tag({ tags: [CONTROL_FLAG] })];
    expect(sharedCards(rungs, tags, 'solo-notes')).toEqual([]);
  });

  it('shows the newest text of a carried card and keeps the rung it was born on', () => {
    const rungs = [
      rung({
        stepId: 'solo',
        entries: [{ owner: 'ada', ownerName: 'Ada', text: 'draft', noteId: 'n1' }],
      }),
      rung({
        stepId: 'consultation',
        entries: [{ owner: 'ada', ownerName: 'Ada', text: 'sharper', noteId: 'n1' }],
      }),
    ];
    const tags = [tag({ tags: [SHARE_FLAG] })];
    const [card] = sharedCards(rungs, tags, 'solo-notes');
    expect(card).toMatchObject({ text: 'sharper', stepId: 'consultation', bornStepId: 'solo' });
  });

  it('reads only the artifact it is asked about', () => {
    const rungs = [rung({ artifactId: 'my-next-step' })];
    const tags = [tag({ artifactId: 'my-next-step', tags: [SHARE_FLAG] })];
    expect(sharedCards(rungs, tags, 'solo-notes')).toEqual([]);
  });

  it('drops a card whose latest flags no longer share it', () => {
    const rungs = [rung()];
    const tags = [
      tag({ stepId: 'solo', tags: [SHARE_FLAG] }),
      tag({ stepId: 'consultation', tags: [] }),
    ];
    expect(sharedCards(rungs, tags, 'solo-notes')).toEqual([]);
  });
});
