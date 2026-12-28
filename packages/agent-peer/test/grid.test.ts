/**
 * ADR 0043 in the agent-peer layer: the grid view resolves people rows and per-row
 * writability, `setCell` writes through the flow session, and the step contract states a grid
 * as pure data.
 */
import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';

import { FlowSession, stepContractOf, type ContractGridInput } from '../src/index.js';
import { agreeFrame } from './frame.js';

/** One session per peer; the host is the state host and everyone else a participant. */
function roomOf(people: number): Map<string, FlowSession> {
  const names = ['host', ...Array.from({ length: people }, (_, index) => `p${index + 1}`)];
  const sessions = new Map<string, FlowSession>();
  for (const peer of names) {
    sessions.set(
      peer,
      new FlowSession({
        role: peer === 'host' ? 'state-host' : 'participant',
        ownPeerId: peer,
        sessionId: 'grid-flow',
        transport: {
          send: (to: string, body: Record<string, unknown>) =>
            sessions.get(to)?.receive(peer, body),
          broadcast: (body: Record<string, unknown>) => {
            for (const [other, session] of sessions)
              if (other !== peer) session.receive(peer, body);
          },
        },
        now: () => 10_000,
      }),
    );
  }
  const host = sessions.get('host');
  if (host === undefined) throw new Error('no host');
  for (const peer of names.slice(1)) {
    host.admitPeer(peer, peer, ['observe', 'contribute']);
    sessions.get(peer)?.resync();
  }
  return sessions;
}

describe('grid views and the step contract (ADR 0043)', () => {
  it('resolves people rows, marks which are writable, and shows each author’s cells', () => {
    const sessions = roomOf(2);
    const host = sessions.get('host')!;
    const p1 = sessions.get('p1')!;
    const p2 = sessions.get('p2')!;
    host.start('peer-appreciation');
    agreeFrame(host);
    const grid = p2.view().grids[0];
    expect(grid?.write).toBe('others-rows');
    expect(grid?.rows.map((row) => row.id)).toEqual(['host', 'p1', 'p2']);
    expect(grid?.rows.find((row) => row.id === 'p2')?.writable).toBe(false);
    expect(grid?.rows.find((row) => row.id === 'p1')?.writable).toBe(true);
    expect(grid?.columns).toEqual([
      {
        id: 'value',
        label: 'What I value in you',
        prompt: 'One thing this person brings',
        cell: 'text',
      },
    ]);

    p1.command(build.setCell('appreciations', 'p2', 'value', 'you ask the good questions'));
    expect(p2.view().grids[0]?.cells['p2']?.['value']).toEqual([
      { owner: 'p1', ownerName: 'p1', value: 'you ask the good questions' },
    ]);
    expect(p1.view().grids[0]?.mine['p2']?.['value']).toBe('you ask the good questions');

    // Writing one's own row is refused under others-rows.
    p2.command(build.setCell('appreciations', 'p2', 'value', 'about me'));
    expect(p2.view().refusal).toBe('invalid');
    expect(p2.view().grids[0]?.mine['p2']).toBeUndefined();
  });

  it('states a grid as a contract input with its resolved rows and columns', () => {
    const sessions = roomOf(2);
    const host = sessions.get('host')!;
    host.start('peer-appreciation');
    agreeFrame(host);
    const contract = stepContractOf(host.state, host.view());
    expect(contract.unsupported).toBeUndefined();
    expect(contract.cost).toContain('grid of cells');
    const input = contract.inputs.find(
      (candidate): candidate is ContractGridInput =>
        candidate.kind === 'grid' && candidate.artifactId === 'appreciations',
    );
    expect(input).toMatchObject({
      kind: 'grid',
      artifactId: 'appreciations',
      label: 'Appreciations',
      write: 'others-rows',
      held: false,
      reveal: 'immediate',
      maxText: 140,
    });
    expect(input?.rows.map((row) => row.id)).toEqual(['host', 'p1', 'p2']);
    expect(input?.columns).toEqual([
      {
        id: 'value',
        label: 'What I value in you',
        prompt: 'One thing this person brings',
        cell: 'text',
      },
    ]);
  });
});
