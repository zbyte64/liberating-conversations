/**
 * Cross-structure carry: an unreleased wall stays behind, a facilitator can edit or clear a
 * framing card that arrived carried from somebody else's output, and a released card travels.
 */
import { describe, expect, it } from 'vitest';

import {
  fixedClock,
  HOST_CAPABILITIES,
  DEFAULT_MEMBER_CAPABILITIES,
  SessionHost,
  carryArtifacts,
  linesOf,
  valuesAt,
  type LsStringPlan,
  type SessionMember,
} from '../src/index.js';
import { agreeFrame, oneStep, type StepInputLike } from './fixtures.js';

const HOST_CAPS = [
  'observe',
  'contribute',
  'organize',
  'facilitate',
  'design',
  'host:admit',
  'host:grant',
  'host:kick',
  'host:settings',
];

const noteStep = (id: string, artifactId: string, extra = {}): StepInputLike => ({
  id,
  title: id,
  prompt: 'Write one line.',
  grouping: { kind: 'solo' },
  durationMs: 60_000,
  visibility: 'all',
  artifacts: [
    {
      id: artifactId,
      kind: { kind: 'notes' },
      scope: 'participant',
      carry: 'own',
      label: artifactId,
      ...extra,
    },
  ],
});

function hostOf(carries: LsStringPlan['steps'][number]['carryOver']): SessionHost {
  const clock = fixedClock(10_000);
  const host = new SessionHost({
    sessionId: 'carry-framing',
    stateHost: 'host',
    clock,
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  const member = (peer: string, name: string, capabilities: string[]): SessionMember => ({
    peer,
    name,
    capabilities,
    agent: false,
    joinedAt: 0,
  });
  host.addMember(member('host', 'Hosty', [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES]));
  host.knock({ peer: 'p1', name: 'Ada' });
  host.run('host', { type: 'admit', peer: 'p1' });

  const source = oneStep({ id: 'source', steps: [noteStep('write', 'notes')] });
  const target = oneStep({
    id: 'target',
    steps: [
      noteStep('frame', 'purpose', { writer: 'facilitator' }),
      noteStep('after', 'purpose', { writer: 'facilitator' }),
    ],
  });
  const string: LsStringPlan = {
    id: 'carry-framing-string',
    title: 'Carry framing',
    summary: 'Two structures.',
    invitation: 'What now?',
    steps: [
      { structureId: 'source', run: 'full', carryOver: [] },
      { structureId: 'target', run: 'full', carryOver: carries },
    ],
    structures: [source, target],
  };
  const started = host.run('host', { type: 'start', string });
  agreeFrame(host);
  if (!started.accepted) throw new Error(started.reason);
  return host;
}

describe('carried framing cards are the facilitator’s to edit or clear', () => {
  it('lets a facilitator edit or delete a purpose carried from another person’s note', () => {
    const host = hostOf([{ fromArtifact: 'notes', toArtifact: 'purpose', scope: 'own' }]);
    host.run('p1', { type: 'postNote', artifactId: 'notes', text: 'not the purpose' });
    host.run('host', { type: 'finishStructure' });
    host.run('host', { type: 'nextStructure' });
    const carried = host.state.artifacts.find((value) => value.artifactId === 'purpose');
    expect(carried?.text).toBe('not the purpose');
    expect(carried?.owner).toBe('p1');
    if (carried?.noteId === undefined) throw new Error('the carried card has an id');

    // p1 does not hold facilitate, so it still cannot rewrite the facilitator's statement.
    expect(
      host.run('p1', {
        type: 'editNote',
        artifactId: 'purpose',
        noteId: carried.noteId,
        text: 'not yours',
      }),
    ).toMatchObject({ accepted: false, reason: 'missing-capability' });

    const edited = host.run('host', {
      type: 'editNote',
      artifactId: 'purpose',
      noteId: carried.noteId,
      text: 'Ship the release safely',
    });
    expect(edited.accepted).toBe(true);
    expect(host.state.artifacts.find((value) => value.noteId === carried.noteId)?.text).toBe(
      'Ship the release safely',
    );

    const cleared = host.run('host', {
      type: 'deleteNote',
      artifactId: 'purpose',
      noteId: carried.noteId,
    });
    expect(cleared.accepted).toBe(true);
    expect(host.state.artifacts.some((value) => value.noteId === carried.noteId)).toBe(false);
    // The torn card never returns at the next step of the structure.
    host.run('host', { type: 'advanceStep' });
    expect(host.state.artifacts.filter((value) => value.artifactId === 'purpose')).toEqual([]);
  });
});

describe('an unreleased wall does not leak into the next structure', () => {
  it('skips a held card that was never released', () => {
    const source = oneStep({
      id: 'held-source',
      steps: [noteStep('write', 'notes', { held: true })],
    });
    const target = oneStep({ id: 'plain-target', steps: [noteStep('take', 'notes')] });
    const host = new SessionHost({
      sessionId: 'held-carry',
      stateHost: 'host',
      clock: fixedClock(10_000),
      rateLimit: { burst: 1000, perSecond: 1000 },
    });
    host.addMember({
      peer: 'host',
      name: 'Hosty',
      capabilities: [...HOST_CAPS],
      agent: false,
      joinedAt: 0,
    });
    host.knock({ peer: 'p1', name: 'Ada' });
    host.run('host', { type: 'admit', peer: 'p1' });
    const started = host.run('host', {
      type: 'start',
      string: {
        id: 'held-carry-string',
        title: 'Held carry',
        summary: 'One held wall, then a notes board.',
        invitation: 'What now?',
        steps: [
          { structureId: 'held-source', run: 'full', carryOver: [] },
          {
            structureId: 'plain-target',
            run: 'full',
            carryOver: [{ fromArtifact: 'notes', toArtifact: 'notes', scope: 'own' }],
          },
        ],
        structures: [source, target],
      },
    });
    agreeFrame(host);
    if (!started.accepted) throw new Error(started.reason);
    host.run('p1', { type: 'postNote', artifactId: 'notes', text: 'secret held idea' });
    host.run('host', { type: 'finishStructure' });
    host.run('host', { type: 'nextStructure' });
    expect(host.state.artifacts.filter((value) => value.artifactId === 'notes')).toEqual([]);
  });

  it('carries the wall once it has been released', () => {
    const source = oneStep({
      id: 'held-source',
      steps: [noteStep('write', 'notes', { held: true })],
    });
    const target = oneStep({ id: 'plain-target', steps: [noteStep('take', 'notes')] });
    const host = new SessionHost({
      sessionId: 'released-carry',
      stateHost: 'host',
      clock: fixedClock(10_000),
      rateLimit: { burst: 1000, perSecond: 1000 },
    });
    host.addMember({
      peer: 'host',
      name: 'Hosty',
      capabilities: [...HOST_CAPS],
      agent: false,
      joinedAt: 0,
    });
    host.knock({ peer: 'p1', name: 'Ada' });
    host.run('host', { type: 'admit', peer: 'p1' });
    const started = host.run('host', {
      type: 'start',
      string: {
        id: 'released-carry-string',
        title: 'Released carry',
        summary: 'One released wall, then a notes board.',
        invitation: 'What now?',
        steps: [
          { structureId: 'held-source', run: 'full', carryOver: [] },
          {
            structureId: 'plain-target',
            run: 'full',
            carryOver: [{ fromArtifact: 'notes', toArtifact: 'notes', scope: 'own' }],
          },
        ],
        structures: [source, target],
      },
    });
    agreeFrame(host);
    if (!started.accepted) throw new Error(started.reason);
    host.run('p1', { type: 'postNote', artifactId: 'notes', text: 'released idea' });
    host.run('host', { type: 'release', artifactId: 'notes' });
    host.run('host', { type: 'finishStructure' });
    host.run('host', { type: 'nextStructure' });
    expect(
      host.state.artifacts
        .filter((value) => value.artifactId === 'notes')
        .map((value) => value.text),
    ).toEqual(['released idea']);
  });
});

describe('a step id another structure also uses', () => {
  it('does not pull the previous structure’s cards in when no carry-over asks for them', () => {
    const [step] = oneStep({ id: 'star', steps: [noteStep('actions', 'actions')] }).steps;
    if (!step) throw new Error('fixture has no step');
    // Ecocycle's last step is also `actions`, with an `actions` board: same ids, other structure.
    const ecocycleCard = {
      stepId: 'actions',
      artifactId: 'actions',
      owner: 'p2',
      scope: 'participant' as const,
      text: 'Recruit two volunteers',
      noteId: 'n1',
      updatedAt: 1,
    };
    const started = carryArtifacts(
      step,
      [ecocycleCard],
      [],
      1,
      [{ ...ecocycleCard, entry: 0 }],
      new Set(['actions']),
      false,
    );
    expect(started).toEqual([]);
    // A carry-over that names the artifact still moves it.
    const carried = carryArtifacts(
      step,
      [ecocycleCard],
      [{ fromArtifact: 'actions', toArtifact: 'actions', scope: 'own' }],
      1,
      [{ ...ecocycleCard, entry: 0 }],
      new Set(['actions']),
      false,
    );
    expect(carried.map((card) => card.text)).toEqual(['Recruit two volunteers']);
  });
});

describe('a carry-over reads the previous entry’s record and respects slots', () => {
  function hostOfString(string: LsStringPlan): SessionHost {
    const host = new SessionHost({
      sessionId: 'carry-record',
      stateHost: 'host',
      clock: fixedClock(10_000),
      rateLimit: { burst: 1000, perSecond: 1000 },
    });
    host.addMember({
      peer: 'host',
      name: 'Hosty',
      capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
      joinedAt: 0,
    });
    host.knock({ peer: 'p1', name: 'Ada' });
    host.run('host', { type: 'admit', peer: 'p1' });
    const started = host.run('host', { type: 'start', string });
    agreeFrame(host);
    if (!started.accepted) throw new Error(started.reason);
    return host;
  }

  it('carries a card written in an earlier step of the previous structure', () => {
    const source = oneStep({
      id: 'source-early',
      steps: [noteStep('first', 'early'), noteStep('second', 'late', { carry: 'none' })],
    });
    const target = oneStep({ id: 'target-plain', steps: [noteStep('receive', 'notes')] });
    const host = hostOfString({
      id: 'early-carry-string',
      title: 'Early carry',
      summary: 'Carry from the first step of the previous structure.',
      invitation: 'What now?',
      steps: [
        { structureId: 'source-early', run: 'full', carryOver: [] },
        {
          structureId: 'target-plain',
          run: 'full',
          carryOver: [{ fromArtifact: 'early', toArtifact: 'notes', scope: 'own' }],
        },
      ],
      structures: [source, target],
    });
    host.run('p1', { type: 'postNote', artifactId: 'early', text: 'written in the first step' });
    host.run('host', { type: 'advanceStep' });
    host.run('host', { type: 'finishStructure' });
    host.run('host', { type: 'nextStructure' });
    expect(
      host.state.artifacts
        .filter((value) => value.artifactId === 'notes')
        .map((value) => value.text),
    ).toEqual(['written in the first step']);
  });

  it('drops slotless cards when carrying into a slotted artifact, keeping matching slots', () => {
    const source = oneStep({ id: 'source-plain', steps: [noteStep('write', 'options')] });
    const target = oneStep({
      id: 'target-slotted',
      steps: [
        {
          id: 'draft',
          title: 'Draft',
          prompt: 'Write the pieces.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          visibility: 'all',
          artifacts: [
            {
              id: 'pieces',
              kind: {
                kind: 'notes',
                slots: [
                  { id: 'who', label: 'Who' },
                  { id: 'what', label: 'What' },
                ],
              },
              scope: 'participant',
              carry: 'own',
              label: 'Piece',
            },
          ],
        },
      ],
    });
    const host = hostOfString({
      id: 'slotted-carry-string',
      title: 'Slotted carry',
      summary: 'A plain notes board into a slotted artifact.',
      invitation: 'What now?',
      steps: [
        { structureId: 'source-plain', run: 'full', carryOver: [] },
        {
          structureId: 'target-slotted',
          run: 'full',
          carryOver: [{ fromArtifact: 'options', toArtifact: 'pieces', scope: 'own' }],
        },
      ],
      structures: [source, target],
    });
    host.run('p1', { type: 'postNote', artifactId: 'options', text: 'no slot to fill' });
    host.run('host', { type: 'finishStructure' });
    host.run('host', { type: 'nextStructure' });
    expect(host.state.artifacts.filter((value) => value.artifactId === 'pieces')).toEqual([]);

    const [draft] = target.steps;
    if (!draft) throw new Error('the slotted target has a step');
    const slotted = {
      stepId: 'other',
      artifactId: 'pieces',
      owner: 'p1',
      scope: 'participant' as const,
      text: 'Ada',
      noteId: 'n2',
      slot: 'who',
      updatedAt: 1,
    };
    const carried = carryArtifacts(
      draft,
      [slotted],
      [{ fromArtifact: 'pieces', toArtifact: 'pieces', scope: 'own' }],
      1,
      [{ ...slotted, entry: 0 }],
      new Set(['draft']),
      false,
    );
    expect(carried.map((card) => [card.text, card.slot])).toEqual([['Ada', 'who']]);
  });

  it('names a carried card by its text in placement and vote lines, never “a card”', () => {
    const source = oneStep({ id: 'source-labels', steps: [noteStep('write', 'ideas')] });
    const target = oneStep({
      id: 'target-labels',
      steps: [
        {
          id: 'place',
          title: 'Place',
          prompt: 'Place and dot the options.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          visibility: 'all',
          artifacts: [
            {
              id: 'options',
              kind: { kind: 'notes' },
              scope: 'participant',
              carry: 'own',
              label: 'Option',
            },
            {
              id: 'map',
              kind: { kind: 'placement', of: 'options', axes: ['effort', 'impact'] },
              scope: 'participant',
              carry: 'own',
              label: 'Map',
            },
            {
              id: 'picks',
              kind: { kind: 'votes', allocation: 3 },
              scope: 'participant',
              carry: 'none',
              label: 'Picks',
            },
          ],
        },
      ],
    });
    const host = hostOfString({
      id: 'label-carry-string',
      title: 'Label carry',
      summary: 'Carried cards keep their words in readable lines.',
      invitation: 'What next?',
      steps: [
        { structureId: 'source-labels', run: 'full', carryOver: [] },
        {
          structureId: 'target-labels',
          run: 'full',
          carryOver: [{ fromArtifact: 'ideas', toArtifact: 'options', scope: 'own' }],
        },
      ],
      structures: [source, target],
    });
    host.run('p1', { type: 'postNote', artifactId: 'ideas', text: 'Carried label' });
    host.run('host', { type: 'finishStructure' });
    host.run('host', { type: 'nextStructure' });
    const option = host.state.artifacts.find((value) => value.artifactId === 'options');
    if (option?.noteId === undefined) throw new Error('the option was carried in');
    expect(
      host.run('p1', {
        type: 'placeCard',
        artifactId: 'map',
        noteId: option.noteId,
        values: { effort: 0.2, impact: 0.8 },
      }).accepted,
    ).toBe(true);
    expect(
      host.run('p1', {
        type: 'vote',
        artifactId: 'picks',
        forOwner: 'p1',
        forId: 'options',
        noteFor: option.noteId,
        side: 'yes',
      }).accepted,
    ).toBe(true);
    const [step] = target.steps;
    if (step === undefined) throw new Error('the target has a step');
    const instance = host.state.outputs.filter((value) => value.entry === 1);
    const map = step.artifacts.find((declared) => declared.id === 'map');
    const picks = step.artifacts.find((declared) => declared.id === 'picks');
    if (map === undefined || picks === undefined) throw new Error('the target declares both');
    const mapLines = linesOf(
      host.state,
      map,
      valuesAt(host.state.outputs, 1, 'place', 'map'),
      instance,
      step.artifacts,
      host.state.outputs,
    );
    const pickLines = linesOf(
      host.state,
      picks,
      valuesAt(host.state.outputs, 1, 'place', 'picks'),
      instance,
      step.artifacts,
      host.state.outputs,
    );
    expect(mapLines).toEqual(['“Carried label” — effort: 20%', '“Carried label” — impact: 80%']);
    expect(pickLines.some((line) => line.includes('“Carried label”'))).toBe(true);
    expect([...mapLines, ...pickLines].join('\n')).not.toContain('a card');
  });
});
