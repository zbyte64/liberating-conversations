/**
 * The step contract (`libcon://contract`): consent-round steps, an agents-excluded step
 * (pointer-only `over` lists) and an unsupported artifact kind. Also covers proxy authorship
 * through the flow layer: a sender holding `relay` may send a relayed write it lacks the
 * command's own capability for, and views carry `relayedBy` as the relayer's name.
 */
import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';

import { seatHash, type FlowTransport, type LsStringPlan } from '@libcon/engine';
import { structureDefinitionSchema, summarizeStructure } from '@libcon/structures';

import { stepContractOf } from '../src/contract.js';
import { FlowSession, planForStructure } from '../src/flow-session.js';
import type {
  ContractChooseInput,
  ContractPlaceInput,
  ContractTextInput,
} from '../src/contract.js';
import { agreeFrame } from './frame.js';

function hostSession(ownName = 'Steward'): FlowSession {
  return new FlowSession({
    role: 'state-host',
    ownPeerId: 'host',
    sessionId: 'contract-room',
    transport: { send: () => undefined, broadcast: () => undefined },
    ownName,
    now: () => 1_000,
  });
}

/** A one-step structure with the given visibility and artifacts, as an LsStringPlan. */
function oneStepPlan(
  id: string,
  visibility: 'all' | 'group' | 'agents-excluded',
  artifacts: readonly Record<string, unknown>[],
): LsStringPlan {
  const structure = summarizeStructure(
    structureDefinitionSchema.parse({
      id,
      title: 'Fixture',
      summary: 'A step-contract fixture.',
      attribution: { authors: 'Tests', url: 'https://example.test/fixture' },
      invitation: 'What are we doing?',
      steps: [
        {
          id: 'step',
          title: 'Step',
          prompt: 'Do the step.',
          grouping: { kind: 'all' },
          durationMs: 120_000,
          artifacts,
          visibility,
        },
      ],
    }),
  );
  return {
    id: `${id}-string`,
    title: 'Fixture string',
    summary: 'A step-contract fixture.',
    invitation: 'What are we doing?',
    steps: [{ structureId: id, run: 'full', carryOver: [] }],
    structures: [structure],
  };
}

describe('stepContractOf on consent-round', () => {
  it('states the propose step as one prefixed text input', () => {
    const host = hostSession();
    host.command(build.startString(planForStructure('consent-round')));
    agreeFrame(host);
    expect(host.view().stepId).toBe('propose');
    const contract = stepContractOf(host.state, host.view());
    expect(contract).toMatchObject({
      structureId: 'consent-round',
      structureName: 'Consent Round',
      stepId: 'propose',
      stepTitle: 'Compose proposals',
      visibility: 'group',
      tempo: 'sync',
      gate: null,
    });
    expect(contract.prompt).toContain('We propose that');
    expect(contract.reentry.length).toBeGreaterThanOrEqual(2);
    expect(contract.reentry.length).toBeLessThanOrEqual(3);
    expect(contract.cost).toContain('minutes');
    expect(contract.unsupported).toBeUndefined();
    const input = contract.inputs.find(
      (candidate): candidate is ContractTextInput =>
        candidate.kind === 'text' && candidate.artifactId === 'proposals',
    );
    expect(input).toEqual({
      kind: 'text',
      artifactId: 'proposals',
      label: 'Proposal',
      prefix: 'We propose that ',
      max: 2000,
      held: false,
      reveal: 'immediate',
    });
  });

  it('states the consent step over the carried proposal cards and seals the verdict', () => {
    const host = hostSession();
    host.admitPeer('ada', 'Ada', ['observe', 'contribute']);
    host.admitPeer('bo', 'Bo', ['observe', 'contribute']);
    host.command(build.startString(planForStructure('consent-round')));
    agreeFrame(host);
    host.command({
      type: 'postNote',
      artifactId: 'proposals',
      text: 'We propose that we publish on Friday',
      relayFor: 'ada',
    });
    host.command({
      type: 'postNote',
      artifactId: 'proposals',
      text: 'We propose that we keep a written agenda',
      relayFor: 'bo',
    });
    // propose -> clarify -> reactions -> consent
    host.command(build.advance());
    host.command(build.advance());
    host.command(build.advance());

    const contract = stepContractOf(host.state, host.view());
    expect(contract.stepId).toBe('consent');
    expect(contract.stepTitle).toBe('Consent round');
    expect(contract.visibility).toBe('all');
    expect(contract.unsupported).toBeUndefined();
    const choose = contract.inputs.find(
      (candidate): candidate is ContractChooseInput =>
        candidate.kind === 'choose' && candidate.artifactId === 'verdict',
    );
    expect(choose).toMatchObject({
      kind: 'choose',
      artifactId: 'verdict',
      label: 'Consent',
      held: true,
      reveal: 'step-end',
    });
    expect(choose?.options).toEqual([
      { id: 'agree', label: 'Agree' },
      { id: 'not-yet', label: 'Not yet' },
      { id: 'object', label: 'Object' },
    ]);
    expect(choose?.over.map((card) => [card.text, card.ownerName])).toEqual([
      ['We propose that we publish on Friday', 'Ada'],
      ['We propose that we keep a written agenda', 'Bo'],
    ]);
    for (const card of choose?.over ?? []) expect(card.noteId).not.toBe('');
  });

  it('states the resolve step with the verdict unsealed, amendments and the strategy choice', () => {
    const host = hostSession();
    host.command(build.startString(planForStructure('consent-round')));
    agreeFrame(host);
    host.command({
      type: 'postNote',
      artifactId: 'proposals',
      text: 'We propose that we meet monthly',
    });
    host.command(build.advance()); // clarify
    host.command(build.advance()); // reactions
    host.command(build.advance()); // consent
    // An objection leaves the proposal open, so the round goes to resolve rather than past it.
    const proposal = host.state.artifacts.find((value) => value.artifactId === 'proposals');
    if (proposal?.noteId === undefined) throw new Error('no proposal card');
    host.command({
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal.noteId,
      option: 'object',
    });
    host.command(build.advance()); // resolve
    expect(host.view().stepId).toBe('resolve');
    const contract = stepContractOf(host.state, host.view());
    expect(contract.stepId).toBe('resolve');
    expect(contract.unsupported).toBeUndefined();
    const verdict = contract.inputs.find(
      (candidate): candidate is ContractChooseInput =>
        candidate.kind === 'choose' && candidate.artifactId === 'verdict',
    );
    expect(verdict).toMatchObject({ held: false, reveal: 'immediate', consent: true });
    const amendments = contract.inputs.find(
      (candidate): candidate is ContractTextInput =>
        candidate.kind === 'text' && candidate.artifactId === 'amendments',
    );
    expect(amendments).toMatchObject({
      kind: 'text',
      artifactId: 'amendments',
      label: 'Amendment',
      max: 2000,
      held: false,
      reveal: 'immediate',
    });
    const strategy = contract.inputs.find(
      (candidate): candidate is ContractChooseInput =>
        candidate.kind === 'choose' && candidate.artifactId === 'strategy',
    );
    expect(strategy?.options.map((option) => option.id)).toEqual([
      'modify',
      'shorter-term',
      'measure',
      'defer',
    ]);
  });
});

describe('stepContractOf on a build round', () => {
  it('marks the card routed to the viewer on the build input', () => {
    const host = hostSession();
    const fixture = oneStepPlan('x-build-fixture', 'all', [
      { id: 'ideas', kind: { kind: 'notes' }, label: 'Ideas', carry: 'own' },
      { id: 'builds', kind: { kind: 'notes', attachTo: 'ideas' }, label: 'Builds' },
    ]);
    // Ideas are written first; the routed round deals them and takes no new ones.
    const plan: LsStringPlan = {
      ...fixture,
      structures: fixture.structures.map((structure) => ({
        ...structure,
        steps: structure.steps.flatMap((step) => [
          { ...step, id: 'write' },
          {
            ...step,
            id: 'build',
            routing: { of: 'ideas', round: 1, action: 'build', deal: 'rotate' } as const,
          },
        ]),
      })),
    };
    host.command(build.startString(plan));
    agreeFrame(host);
    host.command({ type: 'postNote', artifactId: 'ideas', text: 'an idea' });
    host.command({ type: 'advanceStep' });
    const routed = host.view().myCard;
    expect(routed?.text).toBe('an idea');
    const contract = stepContractOf(host.state, host.view());
    const builds = contract.inputs.find(
      (candidate): candidate is ContractTextInput =>
        candidate.kind === 'text' && candidate.artifactId === 'builds',
    );
    expect(builds?.routedToYou).toBe(routed?.noteId);
  });
});

describe('stepContractOf on an agents-excluded step', () => {
  it('keeps the ask and the choices but leaves every over list empty', () => {
    const host = hostSession();
    host.command(
      build.startString(
        oneStepPlan('x-excluded-fixture', 'agents-excluded', [
          { id: 'ideas', kind: { kind: 'notes' }, label: 'Ideas' },
          {
            id: 'verdict',
            kind: {
              kind: 'choice',
              of: 'ideas',
              options: [
                { id: 'agree', label: 'Agree' },
                { id: 'not-yet', label: 'Not yet' },
                { id: 'object', label: 'Object' },
              ],
              consent: true,
            },
            label: 'Consent',
          },
          {
            id: 'map',
            kind: { kind: 'placement', of: 'ideas', axes: ['x'] },
            label: 'Map',
            reveal: 'release',
          },
        ]),
      ),
    );
    agreeFrame(host);
    host.command({ type: 'postNote', artifactId: 'ideas', text: 'kept away from agents' });
    const contract = stepContractOf(host.state, host.view());
    expect(contract.visibility).toBe('agents-excluded');
    expect(contract.unsupported).toBeUndefined();
    const choose = contract.inputs.find(
      (candidate): candidate is ContractChooseInput => candidate.kind === 'choose',
    );
    expect(choose?.options.map((option) => option.id)).toEqual(['agree', 'not-yet', 'object']);
    expect(choose?.over).toEqual([]);
    const place = contract.inputs.find(
      (candidate): candidate is ContractPlaceInput => candidate.kind === 'place',
    );
    expect(place).toMatchObject({ axes: ['x'], range: { min: 0, max: 1 }, over: [] });
    const text = contract.inputs.find(
      (candidate): candidate is ContractTextInput => candidate.kind === 'text',
    );
    expect(text?.artifactId).toBe('ideas');
  });

  it('reports a step with an unsupported artifact kind as unsupported with no inputs', () => {
    const host = hostSession();
    host.command(
      build.startString(
        oneStepPlan('x-drawing-fixture', 'all', [
          { id: 'drawing', kind: { kind: 'drawing' }, label: 'My drawing', carry: 'none' },
        ]),
      ),
    );
    agreeFrame(host);
    const contract = stepContractOf(host.state, host.view());
    expect(contract.inputs).toEqual([]);
    expect(contract.unsupported).toContain('drawing');
  });
});

describe('proxy authorship through the flow layer', () => {
  it('lets a relay-only sender relay a note it lacks contribute for, and names the relayer', () => {
    let bridge: FlowSession | null = null;
    const toBridge: FlowTransport = {
      send: (_to, body) => bridge?.receive('host', body),
      broadcast: (body) => bridge?.receive('host', body),
    };
    const toHost: FlowTransport = {
      send: (_to, body) => host.receive('bridge', body),
      broadcast: (body) => host.receive('bridge', body),
    };
    const host = new FlowSession({
      role: 'state-host',
      ownPeerId: 'host',
      sessionId: 'relay-room',
      transport: toBridge,
      ownName: 'Steward',
      now: () => 1_000,
    });
    bridge = new FlowSession({
      role: 'participant',
      ownPeerId: 'bridge',
      sessionId: 'relay-room',
      transport: toHost,
      ownName: 'Bridge',
      now: () => 1_000,
    });
    host.admitPeer('ada', 'Ada', ['observe', 'contribute']);
    host.admitPeer('bridge', 'Bridge', ['observe', 'relay']);
    bridge.resync();
    host.command(
      build.startString(
        oneStepPlan('x-relay-fixture', 'all', [
          { id: 'notes', kind: { kind: 'notes' }, label: 'Notes' },
        ]),
      ),
    );
    agreeFrame(host);
    bridge.command({ type: 'postNote', artifactId: 'notes', text: 'without relay' });
    expect(bridge.view().refusal).toBe('missing-capability');

    bridge.command({
      type: 'postNote',
      artifactId: 'notes',
      text: 'Ada’s words, verbatim',
      relayFor: 'ada',
    });
    expect(bridge.view().refusal).toBe('');
    const value = host.state.artifacts.find(
      (artifact) => artifact.text === 'Ada’s words, verbatim',
    );
    expect(value).toMatchObject({ owner: 'ada', relayedBy: 'bridge' });
    const shown = host
      .view()
      .artifacts.find((artifact) => artifact.text === 'Ada’s words, verbatim');
    expect(shown).toMatchObject({ owner: 'ada', ownerName: 'Ada', relayedBy: 'Bridge' });
  });

  it('shows an invited-but-not-joined member on the roster', () => {
    const host = hostSession();
    const secret = 'ab'.repeat(32);
    host.command({ type: 'inviteMember', name: 'Cy', seat: seatHash(secret) });
    const invited = host.view().roster.find((member) => member.name === 'Cy');
    expect(invited?.invited).toBe(true);
    expect(invited?.peer).toBe(`m-${seatHash(secret).slice(0, 16)}`);
  });
});

describe('stepContractOf on declared artifact options', () => {
  it('states slots, zones, statuses and sources on text inputs', () => {
    const host = hostSession();
    host.command(
      build.startString(
        oneStepPlan('x-text-options-fixture', 'all', [
          {
            id: 'pieces',
            kind: {
              kind: 'notes',
              slots: [
                { id: 'who', label: 'Who' },
                { id: 'what', label: 'What' },
              ],
              sentence: '{who} will {what}',
              sources: 'required',
            },
            label: 'Pieces',
          },
          {
            id: 'feedback',
            kind: { kind: 'notes', zones: [{ id: 'keep', label: 'Keep doing', capacity: 3 }] },
            label: 'Feedback',
          },
          {
            id: 'shared',
            kind: { kind: 'notes', statuses: ['shared'], marker: 'group' },
            label: 'Shared',
          },
          { id: 'mine', kind: { kind: 'notes', statuses: ['done'] }, label: 'Mine' },
        ]),
      ),
    );
    agreeFrame(host);
    const contract = stepContractOf(host.state, host.view());
    expect(contract.inputs.find((input) => input.artifactId === 'pieces')).toMatchObject({
      kind: 'text',
      slots: [
        { id: 'who', label: 'Who' },
        { id: 'what', label: 'What' },
      ],
      slotRequired: true,
      sentence: '{who} will {what}',
      sources: 'required',
    });
    expect(contract.inputs.find((input) => input.artifactId === 'feedback')).toMatchObject({
      zones: [{ id: 'keep', label: 'Keep doing', capacity: 3 }],
    });
    expect(contract.inputs.find((input) => input.artifactId === 'shared')).toMatchObject({
      statuses: ['shared'],
      marker: 'group',
    });
    expect(contract.inputs.find((input) => input.artifactId === 'mine')).toMatchObject({
      statuses: ['done'],
      marker: 'author',
    });
  });

  it('states the cards a note may attach to, and that it must attach', () => {
    const host = hostSession();
    host.command(
      build.startString(
        oneStepPlan('x-attach-fixture', 'all', [
          { id: 'ideas', kind: { kind: 'notes' }, label: 'Ideas' },
          { id: 'builds', kind: { kind: 'notes', attachTo: 'ideas' }, label: 'Builds' },
        ]),
      ),
    );
    agreeFrame(host);
    host.command({ type: 'postNote', artifactId: 'ideas', text: 'Cards to build on' });
    const contract = stepContractOf(host.state, host.view());
    expect(contract.inputs.find((input) => input.artifactId === 'builds')).toMatchObject({
      kind: 'text',
      attachTo: 'ideas',
      attachRequired: true,
      attachOver: [{ text: 'Cards to build on' }],
    });
  });

  it('states othersOnly and the budget on a vote input', () => {
    const host = hostSession();
    host.command(
      build.startString(
        oneStepPlan('x-vote-fixture', 'all', [
          { id: 'ideas', kind: { kind: 'notes' }, label: 'Ideas' },
          {
            id: 'budget',
            kind: { kind: 'votes', allocation: 5, maxPerEntry: 2, othersOnly: true },
            label: 'Budget',
          },
        ]),
      ),
    );
    agreeFrame(host);
    const contract = stepContractOf(host.state, host.view());
    expect(contract.inputs.find((input) => input.artifactId === 'budget')).toMatchObject({
      kind: 'vote',
      budget: 5,
      maxPerEntry: 2,
      othersOnly: true,
    });
    expect(contract.cost).toContain(
      'up to 5 dots in all for “Budget” (at most 2 on one card; on other members’ cards only)',
    );
  });

  it('states the chip size and keeps the reader’s own cards off an others-only vote', () => {
    const host = hostSession();
    host.admitPeer('ada', 'Ada', ['observe', 'contribute']);
    host.command(
      build.startString(
        oneStepPlan('x-chip-fixture', 'all', [
          { id: 'ideas', kind: { kind: 'notes' }, label: 'Ideas' },
          {
            id: 'budget',
            kind: { kind: 'votes', allocation: 100, step: 10, maxPerEntry: 50, othersOnly: true },
            label: 'Budget',
          },
        ]),
      ),
    );
    agreeFrame(host);
    host.command({ type: 'postNote', artifactId: 'ideas', text: 'host idea' });
    host.command({ type: 'postNote', artifactId: 'ideas', text: 'ada idea', relayFor: 'ada' });
    const budget = stepContractOf(host.state, host.view(), 'host').inputs.find(
      (input) => input.artifactId === 'budget',
    );
    expect(budget).toMatchObject({ kind: 'vote', budget: 100, chip: 10 });
    expect(budget?.kind === 'vote' ? budget.over.map((card) => card.text) : []).toEqual([
      'ada idea',
    ]);
    expect(stepContractOf(host.state, host.view(), 'host').cost).toContain(
      'up to 100 points in all for “Budget” (in chips of 10, so each allocation is a multiple of 10; at most 50 on one card; on other members’ cards only)',
    );
  });

  it('lists only the zone’s cards as a zoned vote’s targets, never link records', () => {
    const host = hostSession();
    host.command(
      build.startString(
        oneStepPlan('x-zoned-vote-fixture', 'all', [
          {
            id: 'values',
            kind: {
              kind: 'notes',
              zones: [
                { id: 'offerings', label: 'Offerings' },
                { id: 'loose', label: 'Loose' },
              ],
            },
            label: 'Values',
          },
          {
            id: 'dots',
            kind: { kind: 'votes', allocation: 3, of: 'values', ofZone: 'offerings' },
            label: 'Dots',
          },
        ]),
      ),
    );
    agreeFrame(host);
    host.command({
      type: 'postNote',
      artifactId: 'values',
      text: 'an offering',
      zone: 'offerings',
    });
    host.command({ type: 'postNote', artifactId: 'values', text: 'a fragment' });
    const contract = stepContractOf(host.state, host.view());
    const vote = contract.inputs.find((input) => input.artifactId === 'dots');
    expect(vote).toMatchObject({ kind: 'vote', ofZone: 'offerings' });
    expect(vote?.kind === 'vote' ? vote.over.map((card) => card.text) : []).toEqual([
      'an offering',
    ]);
  });

  it('says a per-slot budget applies in each slot', () => {
    const host = hostSession();
    host.command(
      build.startString(
        oneStepPlan('x-slot-vote-fixture', 'all', [
          {
            id: 'pieces',
            kind: {
              kind: 'notes',
              slots: [
                { id: 'who', label: 'Who' },
                { id: 'what', label: 'What' },
              ],
            },
            label: 'Pieces',
          },
          { id: 'dots', kind: { kind: 'votes', allocation: 3, perSlot: true }, label: 'Slot dots' },
        ]),
      ),
    );
    agreeFrame(host);
    const contract = stepContractOf(host.state, host.view());
    expect(contract.inputs.find((input) => input.artifactId === 'dots')).toMatchObject({
      budget: 3,
      perSlot: true,
    });
    expect(contract.cost).toContain(
      'up to 3 dots in each slot for “Slot dots” (at most one on a card; your own cards count too)',
    );
  });

  it('states links between the cards of an artifact, over those cards', () => {
    const host = hostSession();
    host.command(
      build.startString(
        oneStepPlan('x-links-fixture', 'all', [
          { id: 'people', kind: { kind: 'notes' }, label: 'People' },
          {
            id: 'links',
            kind: { kind: 'links', between: 'people', relations: ['knows', 'advises'] },
            label: 'Links',
          },
        ]),
      ),
    );
    agreeFrame(host);
    host.command({ type: 'postNote', artifactId: 'people', text: 'Ada' });
    const contract = stepContractOf(host.state, host.view());
    expect(contract.unsupported).toBeUndefined();
    expect(contract.inputs.find((input) => input.artifactId === 'links')).toMatchObject({
      kind: 'link',
      between: 'people',
      relations: ['knows', 'advises'],
      over: [{ text: 'Ada' }],
    });
  });
});
