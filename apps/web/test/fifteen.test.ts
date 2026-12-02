import type { FlowView } from '@libcon/agent-peer';
import { describe, expect, it } from 'vitest';

import { flagsOf, permittedEntries } from '#lib/surfaces/fifteen';

type Rungs = FlowView['priorRungs'];
type EntryTags = FlowView['entryTags'];

const rung = (overrides: Partial<Rungs[number]> = {}): Rungs[number] => ({
  stepId: 'solo',
  artifactId: 'solo-notes',
  label: 'My 15%',
  entries: [{ owner: 'ada', ownerName: 'Ada', text: 'ask the team lead once' }],
  ...overrides,
});

const flag = (overrides: Partial<EntryTags[number]> = {}): EntryTags[number] => ({
  stepId: 'solo',
  artifactId: 'solo-notes',
  owner: 'ada',
  ownerName: 'Ada',
  entry: 'ask the team lead once',
  tags: ['share'],
  ...overrides,
});

describe('the permitted harvest of a 15% session', () => {
  it('shows an entry its author marked as shareable', () => {
    expect(permittedEntries([rung()], [flag()], 'solo-notes')).toEqual([
      { stepId: 'solo', owner: 'ada', ownerName: 'Ada', text: 'ask the team lead once' },
    ]);
  });

  it('leaves out an entry with no flags at all', () => {
    expect(permittedEntries([rung()], [], 'solo-notes')).toEqual([]);
  });

  it('leaves out an entry flagged only as within its author’s control', () => {
    expect(permittedEntries([rung()], [flag({ tags: ['control'] })], 'solo-notes')).toEqual([]);
  });

  it('leaves out a shared entry written for a different artifact', () => {
    expect(permittedEntries([rung()], [flag({ artifactId: 'commitments' })], 'solo-notes')).toEqual(
      [],
    );
  });

  it('leaves out a line somebody else flagged as shared', () => {
    expect(permittedEntries([rung()], [flag({ owner: 'bea' })], 'solo-notes')).toEqual([]);
  });

  it('never shares when the surface names no artifact', () => {
    expect(permittedEntries([rung()], [flag()], undefined)).toEqual([]);
  });

  it('shares each person’s own line and nothing else in a room of several', () => {
    const rungs: Rungs = [
      rung({
        entries: [
          { owner: 'ada', ownerName: 'Ada', text: 'ask once' },
          { owner: 'bea', ownerName: 'Bea', text: 'write it down' },
        ],
      }),
    ];
    const tags: EntryTags = [
      flag({ entry: 'ask once' }),
      flag({ owner: 'bea', ownerName: 'Bea', entry: 'write it down', tags: ['control'] }),
    ];
    expect(permittedEntries(rungs, tags, 'solo-notes').map((entry) => entry.text)).toEqual([
      'ask once',
    ]);
  });
});

describe('the flags on one entry', () => {
  it('reads the flags this author set', () => {
    expect(
      flagsOf(
        [flag({ tags: ['control', 'share'] })],
        'solo-notes',
        'ada',
        'ask the team lead once',
      ),
    ).toEqual(['control', 'share']);
  });

  it('reads no flags for an entry nobody flagged', () => {
    expect(flagsOf([], 'solo-notes', 'ada', 'ask the team lead once')).toEqual([]);
  });
});
