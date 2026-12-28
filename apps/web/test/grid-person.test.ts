/**
 * ADR 0050 in the web view layer: a person-valued grid column resolves the room's humans
 * (agents excluded), renders the chosen peer id in the cell view model, and names the picker
 * candidates in the step contract.
 */
import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';

import type { FlowTransport, LsStringPlan } from '@libcon/engine';
import { structureDefinitionSchema, summarizeStructure } from '@libcon/structures';

import { FlowSession, stepContractOf, type ContractGridInput } from '@libcon/agent-peer';
import { structureDefinitionFromPlan } from '#lib/plan-definition';
import { agreeFrame } from './frame.js';

function hostOf(): FlowSession {
  return new FlowSession({
    role: 'state-host',
    ownPeerId: 'host',
    sessionId: 'grid_person_00000001',
    transport: { send: () => undefined, broadcast: () => undefined } satisfies FlowTransport,
    now: () => 1_000,
  });
}

function personPlan(): LsStringPlan {
  const definition = structureDefinitionSchema.parse({
    id: 'x-person-grid',
    title: 'Person grid',
    summary: 'Pick a person from the roster.',
    attribution: { authors: 'Tests' },
    invitation: 'Who should lead?',
    steps: [
      {
        id: 'pick',
        title: 'Pick a person',
        prompt: 'Choose a human from the room.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'nominations',
            kind: {
              kind: 'grid',
              rows: { kind: 'people' },
              columns: [
                { id: 'nominee', label: 'Nominee', cell: 'person' },
                { id: 'why', label: 'Why', cell: 'text' },
              ],
              write: 'own-row',
            },
            scope: 'participant',
            carry: 'none',
            label: 'Nominations',
          },
        ],
        visibility: 'all',
      },
    ],
  });
  const structure = summarizeStructure(definition);
  return {
    id: 'person-string',
    title: 'Person string',
    summary: 'One person grid.',
    invitation: 'Who?',
    steps: [{ structureId: 'x-person-grid', run: 'full', carryOver: [] }],
    structures: [structure],
  };
}

describe('grid person cell view model (ADR 0050)', () => {
  it('lists eligible humans only, resolves a chosen person in the cell, and exposes the pick in the contract', () => {
    const host = hostOf();
    host.admitPeer('ada', 'Ada', ['contribute']);
    host.admitPeer('agent', 'Agent', ['observe', 'contribute'], { agent: true });
    host.command(build.startString(personPlan()));
    agreeFrame(host);

    host.command(build.setCell('nominations', 'host', 'nominee', 'ada'));

    const view = host.view();
    const grid = view.grids[0];
    if (!grid) throw new Error('expected the person grid');
    expect(grid.columns).toEqual([
      { id: 'nominee', label: 'Nominee', cell: 'person' },
      { id: 'why', label: 'Why', cell: 'text' },
    ]);
    expect(grid.people).toEqual([
      { id: 'host', name: 'host' },
      { id: 'ada', name: 'Ada' },
    ]);
    expect(grid.people.map((person) => person.id)).not.toContain('agent');
    expect(grid.cells['host']?.['nominee']).toEqual([
      { owner: 'host', ownerName: 'host', value: 'ada' },
    ]);
    expect(grid.mine['host']?.['nominee']).toBe('ada');

    const contract = stepContractOf(host.state, view);
    const input = contract.inputs.find(
      (candidate): candidate is ContractGridInput =>
        candidate.kind === 'grid' && candidate.artifactId === 'nominations',
    );
    expect(input?.columns[0]).toMatchObject({ id: 'nominee', cell: 'person' });
    expect(input?.people).toEqual([
      { id: 'host', label: 'host' },
      { id: 'ada', label: 'Ada' },
    ]);

    const rebuilt = structureDefinitionFromPlan(personPlan().structures[0]!);
    const kind = rebuilt?.steps[0]?.artifacts?.[0]?.kind;
    expect(kind?.kind).toBe('grid');
    if (kind?.kind !== 'grid') return;
    expect(kind.columns[0]).toMatchObject({ id: 'nominee', cell: 'person' });
  });
});
