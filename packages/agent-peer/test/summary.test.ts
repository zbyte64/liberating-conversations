/**
 * The summary leads with what the structure came to: the counted cards strongest first, one card
 * per note, a build under the card it extends, and the session's decisions on the closing screen.
 */
import { createSession, type Artifact, type SessionState } from '@libcon/engine';
import { structureDefinitionSchema, summarizeStructure } from '@libcon/structures';
import { describe, expect, it } from 'vitest';

import { earlierVotesOf } from '../src/view/earlier-votes.js';
import { projectDecided, projectSummaryOutputs } from '../src/view/summary.js';

const plan = summarizeStructure(
  structureDefinitionSchema.parse({
    id: 'x-build-and-count',
    title: 'Build and count',
    summary: 'Write, build, then count.',
    invitation: 'What could we do?',
    attribution: { authors: 'Tests', url: 'https://example.test/build-and-count' },
    steps: [
      {
        id: 'write',
        title: 'Write',
        prompt: 'Write one idea.',
        durationMs: 60_000,
        grouping: { kind: 'all' },
        visibility: 'all',
        artifacts: [
          {
            id: 'ideas',
            kind: { kind: 'notes' },
            scope: 'participant',
            carry: 'group',
            multiple: true,
            label: 'Idea',
          },
        ],
      },
      {
        id: 'build',
        title: 'Build',
        prompt: 'Build on one, then dot.',
        durationMs: 60_000,
        grouping: { kind: 'all' },
        visibility: 'all',
        artifacts: [
          {
            id: 'builds',
            kind: { kind: 'notes', attachTo: 'ideas' },
            scope: 'participant',
            carry: 'none',
            multiple: true,
            label: 'Build',
          },
          {
            id: 'dots',
            kind: { kind: 'votes', allocation: 3, of: 'ideas' },
            scope: 'participant',
            carry: 'none',
            label: 'Dots',
          },
          {
            id: 'ideas',
            kind: { kind: 'notes' },
            scope: 'participant',
            carry: 'group',
            multiple: true,
            label: 'Idea',
          },
        ],
      },
    ],
  }),
);

let clock = 0;
const card = (fields: Partial<Artifact>): Artifact => ({
  stepId: 'write',
  artifactId: 'ideas',
  owner: 'ada',
  scope: 'participant',
  text: '',
  entry: 0,
  updatedAt: (clock += 1),
  ...fields,
});

function stateWith(outputs: readonly Artifact[]): SessionState {
  const base = createSession({ sessionId: 'room-summary', stateHost: 'ada' });
  return {
    ...base,
    roster: ['ada', 'bo'].map((peer) => ({
      peer,
      name: peer === 'ada' ? 'Ada' : 'Bo',
      capabilities: [],
      agent: false,
      joinedAt: 1,
    })),
    string: {
      id: 'one',
      title: 'One',
      summary: '',
      invitation: '',
      steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
      structures: [plan],
      boards: [{ id: 'decisions', label: 'Decisions' }],
    },
    summary: { stringIndex: 0, structureId: plan.id },
    outputs,
  } as unknown as SessionState;
}

const names = (peer: string): string => (peer === 'ada' ? 'Ada' : 'Bo');

describe('what an earlier vote gave a card', () => {
  const ballot = (fields: Partial<Artifact>): Artifact =>
    card({
      stepId: 'build',
      artifactId: 'dots',
      text: JSON.stringify([{ for: 'ada', entry: 'ideas', note: 'n1', side: 'yes' }]),
      ...fields,
    });
  const after = { entry: 0, stepId: 'later' };

  it('counts the open ballots on it', () => {
    const votes = earlierVotesOf(
      stateWith([ballot({ owner: 'ada' }), ballot({ owner: 'bo' })]),
      after,
    );
    expect([...votes]).toEqual([['n1', { dots: 2 }]]);
  });

  it('says nothing of a ballot still held, or of the running step', () => {
    expect(earlierVotesOf(stateWith([ballot({ held: true })]), after).size).toBe(0);
    expect(earlierVotesOf(stateWith([ballot({})]), { entry: 0, stepId: 'build' }).size).toBe(0);
  });
});

describe('what a summary leads with', () => {
  it('puts the counted cards first, one card per note, and a build under its idea', () => {
    const dots = (owner: string, notes: readonly string[]): Artifact =>
      card({
        stepId: 'build',
        artifactId: 'dots',
        owner,
        text: JSON.stringify(
          notes.map((note) => ({ for: 'ada', entry: 'ideas', note, side: 'yes' })),
        ),
      });
    const { artifacts } = projectSummaryOutputs(
      stateWith([
        card({ noteId: 'n1', text: 'Nobody picked this' }),
        card({ noteId: 'n2', text: 'Picked once' }),
        card({
          noteId: 'n3',
          text: 'Picked twice',
          folded: [{ owner: 'bo', noteId: 'n0', text: 'The same, in my words' }],
        }),
        card({
          stepId: 'build',
          artifactId: 'builds',
          noteId: 'n4',
          attachedTo: 'n1',
          owner: 'bo',
          text: 'A way to make it smaller',
        }),
        dots('ada', ['n3', 'n2']),
        dots('bo', ['n3']),
      ]),
      { peer: 'bo', meAgent: false, visibilityOf: () => 'all', nameOfOwner: names },
    );
    expect(artifacts.map((entry) => [entry.label, entry.items[0], entry.badge])).toEqual([
      ['Idea', 'Picked twice', '2 dots'],
      ['Idea', 'Picked once', '1 dot'],
      ...artifacts.slice(2).map((entry) => [entry.label, entry.items[0], undefined]),
    ]);
    // Counting a card keeps its co-authors, and names them apart from its own words.
    expect(artifacts[0]).toMatchObject({
      items: ['Picked twice'],
      details: [{ label: 'Also written by Bo', text: 'The same, in my words', folded: true }],
    });
    expect(artifacts[1]?.details).toBeUndefined();
    expect(artifacts.slice(2).map((entry) => entry.items[0])).toEqual(
      expect.arrayContaining(['Nobody picked this', 'A way to make it smaller']),
    );
    const ids = artifacts.map((entry) => entry.noteId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(artifacts.find((entry) => entry.noteId === 'n4')?.replyTo).toBe('n1');
  });

  it('lists what this session decided, with why and who follows it up, never earlier or retired entries', () => {
    const decision = (fields: Partial<Artifact>): Artifact =>
      card({
        stepId: '@board',
        artifactId: 'decisions',
        decision: { proposal: 'n9', version: 1 },
        ...fields,
      });
    const decided = projectDecided(
      stateWith([
        decision({
          noteId: 'd1',
          text: 'We agreed that we start on time',
          driver: 'Half of us wait.',
          followUp: 'Bo',
          followUpBy: 'bo',
          raised: {
            by: [{ name: 'Cy', option: 'not-yet', reason: 'When is on time?' }],
            changed: true,
          },
          review: '2027-02-01',
        }),
        decision({ noteId: 'd2', text: 'Retired', status: 'retired' }),
        decision({ noteId: 'd3', text: 'Earlier', ledger: { by: { name: 'Cy' } } as never }),
        card({ stepId: '@board', artifactId: 'decisions', noteId: 'd4', text: 'Only a note' }),
      ]),
      'bo',
      names,
    );
    expect(decided).toHaveLength(1);
    expect(decided[0]).toMatchObject({
      ownerName: 'Ada',
      headline: true,
      items: ['We agreed that we start on time'],
      details: [
        { label: 'Why', text: 'Half of us wait.' },
        { label: 'Follow-up', text: 'Bo, set later by Bo' },
        { label: 'Review', text: '2027-02-01' },
        {
          label: 'Raised before it was agreed',
          text: 'Cy said not yet: “When is on time?”. The proposal was changed, then agreed.',
        },
      ],
    });
  });
});
