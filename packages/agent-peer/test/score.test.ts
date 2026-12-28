/**
 * ADR 0042 score views, contracts and command path in the agent-peer layer: the spread per
 * criterion after the reveal, a total used only as a sort key, anonymous survey totals without
 * per-person answers, and the `score` step-contract inputs.
 */
import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';

import { redactForAgent, type LsStringPlan } from '@libcon/engine';
import { structureDefinitionSchema, summarizeStructure } from '@libcon/structures';

import { stepContractOf } from '../src/contract.js';
import { FlowSession, planForStructure } from '../src/flow-session.js';
import { agreeFrame } from './frame.js';

/** One session per peer; broadcast reaches every other peer. */
function hub(peers: readonly string[]): Map<string, FlowSession> {
  const sessions = new Map<string, FlowSession>();
  for (const peer of peers) {
    sessions.set(
      peer,
      new FlowSession({
        role: peer === 'host' ? 'state-host' : 'participant',
        ownPeerId: peer,
        sessionId: 'score-views',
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
  return sessions;
}

function roomOf(peers: readonly string[]): Map<string, FlowSession> {
  const sessions = hub(peers);
  const host = sessions.get('host');
  if (!host) throw new Error('no host');
  for (const peer of peers) {
    if (peer === 'host') continue;
    host.admitPeer(peer, peer, peer === 'agent' ? ['observe', 'contribute'] : ['contribute'], {
      agent: peer === 'agent',
    });
    sessions.get(peer)?.resync();
  }
  return sessions;
}

function session(sessions: Map<string, FlowSession>, peer: string): FlowSession {
  const found = sessions.get(peer);
  if (!found) throw new Error(`no session ${peer}`);
  return found;
}

function stringOf(steps: readonly Record<string, unknown>[], id: string): LsStringPlan {
  const plan = summarizeStructure(
    structureDefinitionSchema.parse({
      id,
      title: 'Score fixture',
      summary: 'A scoring fixture.',
      attribution: { authors: 'Tests', url: 'https://example.test/score' },
      invitation: 'What do we score?',
      steps,
    }),
  );
  return {
    id: `${id}-string`,
    title: 'Score string',
    summary: 'A scoring fixture.',
    invitation: 'What do we score?',
    steps: [{ structureId: id, run: 'full', carryOver: [] }],
    structures: [plan],
  };
}

const QUESTIONS = [
  { id: 'direction', label: 'The team shares a clear direction' },
  { id: 'support', label: 'People can ask for help when they need it' },
];

const surveyString = () =>
  stringOf(
    [
      {
        id: 'respond',
        title: 'Respond',
        prompt: 'Answer the pulse.',
        grouping: { kind: 'solo', source: 'own' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'pulse',
            kind: { kind: 'score', questions: QUESTIONS, scale: 'rag', anonymous: true },
            label: 'Pulse',
            scope: 'participant',
            carry: 'own',
          },
        ],
        visibility: 'all',
        surface: { component: 'score-board', artifacts: ['pulse'] },
      },
      {
        id: 'read',
        title: 'Read',
        prompt: 'Read the totals.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'pulse',
            kind: { kind: 'score', questions: QUESTIONS, scale: 'rag', anonymous: true },
            label: 'Pulse',
            scope: 'participant',
            carry: 'own',
            held: false,
          },
        ],
        visibility: 'all',
        surface: { component: 'score-board', artifacts: ['pulse'] },
      },
    ],
    'x-survey-fixture',
  );

const scoringString = () =>
  stringOf(
    [
      {
        id: 'write',
        title: 'Write',
        prompt: 'Write options.',
        grouping: { kind: 'solo', source: 'own' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'ideas',
            kind: { kind: 'notes' },
            label: 'Ideas',
            scope: 'participant',
            carry: 'group',
            multiple: true,
          },
        ],
        visibility: 'all',
      },
      {
        id: 'score',
        title: 'Score',
        prompt: 'Score every option.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'ideas',
            kind: { kind: 'notes' },
            label: 'Ideas',
            scope: 'participant',
            carry: 'group',
            multiple: true,
          },
          {
            id: 'scores',
            kind: {
              kind: 'score',
              of: 'ideas',
              criteria: [
                { id: 'impact', label: 'Impact' },
                { id: 'effort', label: 'Effort' },
              ],
              scale: '1-5',
              total: 'difference',
            },
            label: 'Scores',
            scope: 'participant',
            carry: 'own',
          },
        ],
        visibility: 'all',
        surface: { component: 'score-board', artifacts: ['ideas', 'scores'] },
      },
      {
        id: 'review',
        title: 'Review',
        prompt: 'See the spread.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'ideas',
            kind: { kind: 'notes' },
            label: 'Ideas',
            scope: 'participant',
            carry: 'group',
            multiple: true,
          },
          {
            id: 'scores',
            kind: {
              kind: 'score',
              of: 'ideas',
              criteria: [
                { id: 'impact', label: 'Impact' },
                { id: 'effort', label: 'Effort' },
              ],
              scale: '1-5',
              total: 'difference',
            },
            label: 'Scores',
            scope: 'participant',
            carry: 'own',
            held: false,
          },
        ],
        visibility: 'all',
        surface: { component: 'score-board', artifacts: ['ideas', 'scores'] },
      },
    ],
    'x-scoring-fixture',
  );

describe('score views and contract (ADR 0042)', () => {
  it('reveals an anonymous survey as spreads only, with no per-person values in views or snapshots', () => {
    const sessions = roomOf(['host', 'p1', 'p2', 'p3', 'agent']);
    const host = session(sessions, 'host');
    host.command(build.startString(surveyString()));
    agreeFrame(host);

    const contract = stepContractOf(host.state, host.view());
    expect(contract.unsupported).toBeUndefined();
    expect(contract.inputs[0]).toMatchObject({
      kind: 'score',
      artifactId: 'pulse',
      form: 'questions',
      scale: 'rag',
      anonymous: true,
      held: true,
      reveal: 'step-end',
      questions: QUESTIONS,
      over: [],
    });

    session(sessions, 'p1').command(
      build.score({
        artifactId: 'pulse',
        question: 'direction',
        value: 'green',
      }),
    );
    session(sessions, 'p2').command(
      build.score({
        artifactId: 'pulse',
        question: 'direction',
        value: 'amber',
      }),
    );
    session(sessions, 'p1').command(
      build.score({
        artifactId: 'pulse',
        question: 'support',
        value: 'red',
      }),
    );
    session(sessions, 'p2').command(
      build.score({
        artifactId: 'pulse',
        question: 'support',
        value: 'red',
      }),
    );
    session(sessions, 'p3').command(
      build.score({
        artifactId: 'pulse',
        question: 'direction',
        value: 'green',
      }),
    );
    session(sessions, 'p3').command(
      build.score({
        artifactId: 'pulse',
        question: 'support',
        value: 'amber',
      }),
    );

    const before = host.view();
    expect(before.scores[0]).toMatchObject({
      artifactId: 'pulse',
      anonymous: true,
      revealed: false,
    });
    expect(before.scores[0]?.items[0]?.spreads).toEqual([]);
    expect(before.sealed.find((entry) => entry.artifactId === 'pulse')?.cast).toBe(3);
    expect(before.artifacts.some((artifact) => artifact.artifactId === 'pulse')).toBe(false);
    expect(session(sessions, 'p1').view().scores[0]?.items[0]?.mine).toEqual({
      direction: 'green',
    });

    host.command(build.advance());
    expect(host.view().stepId).toBe('read');
    const after = host.view();
    expect(after.scores[0]?.revealed).toBe(true);
    const direction = after.scores[0]?.items.find((item) => item.key === 'direction');
    expect(direction?.spreads[0]?.distribution.map((entry) => [entry.label, entry.count])).toEqual([
      ['Amber', 1],
      ['Green', 2],
    ]);
    // An anonymous release hides even the viewer's own answer; only the aggregate is shown.
    expect(after.scores[0]?.items[0]?.mine).toEqual({});
    expect(after.sealed.find((entry) => entry.artifactId === 'pulse')).toBeUndefined();
    expect(after.artifacts.some((artifact) => artifact.artifactId === 'pulse')).toBe(false);
    expect(after.harvest.some((entry) => entry.text.includes('direction'))).toBe(false);

    const agentView = session(sessions, 'agent').view();
    expect(agentView.scores[0]?.items[0]?.spreads[0]?.distribution.length).toBeGreaterThan(0);
    expect(JSON.stringify(agentView.scores)).not.toMatch(/"owner":"p1"|"owner":"p2"|"owner":"p3"/);

    const agentSnapshot = redactForAgent(host.state, 'agent');
    const pulse = agentSnapshot.outputs.filter((artifact) => artifact.artifactId === 'pulse');
    expect(pulse).toHaveLength(1);
    expect(pulse[0]?.owner).toBe('anonymous');
    expect(pulse[0]?.text).not.toMatch(/p1|p2|p3/);
  });

  it('hides anonymous totals until three people answered a question', () => {
    const sessions = roomOf(['host', 'p1', 'p2']);
    const host = session(sessions, 'host');
    host.start('team-pulse');
    agreeFrame(host);
    session(sessions, 'p1').command(
      build.score({
        artifactId: 'pulse',
        question: 'direction',
        value: 'green',
      }),
    );
    session(sessions, 'p2').command(
      build.score({
        artifactId: 'pulse',
        question: 'direction',
        value: 'amber',
      }),
    );
    host.command(build.advance());
    const direction = host.view().scores[0]?.items.find((item) => item.key === 'direction');
    expect(direction?.spreads[0]?.suppressed).toBe(true);
    expect(direction?.spreads[0]?.count).toBe(0);
    expect(direction?.spreads[0]?.distribution).toEqual([]);
    const snapshot = redactForAgent(host.state, 'p1');
    const pulse = snapshot.outputs.find((artifact) => artifact.artifactId === 'pulse');
    expect(pulse?.text).not.toMatch(/Green|Amber|Red|green|amber|red/);
  });

  it('runs the shipped Scored Options and Team Pulse Check structures end to end', () => {
    const scored = roomOf(['host', 'p1', 'p2']);
    const scoredHost = session(scored, 'host');
    scoredHost.start('scored-options');
    agreeFrame(scoredHost);
    expect(scoredHost.view().structureId).toBe('scored-options');
    session(scored, 'p1').saveNote('options', 'Ship');
    session(scored, 'p2').saveNote('options', 'Park');
    scoredHost.command(build.advance());
    const card = (text: string): string => {
      const found = scoredHost
        .view()
        .artifacts.find((artifact) => artifact.noteId !== undefined && artifact.text === text);
      if (found?.noteId === undefined) throw new Error(`missing ${text}`);
      return found.noteId;
    };
    const ship = card('Ship');
    session(scored, 'p1').command(
      build.score({
        artifactId: 'scores',
        noteId: ship,
        criterion: 'impact',
        value: 5,
      }),
    );
    session(scored, 'p2').command(
      build.score({
        artifactId: 'scores',
        noteId: ship,
        criterion: 'impact',
        value: 4,
      }),
    );
    scoredHost.command(build.advance());
    expect(scoredHost.view().stepId).toBe('review');
    expect(scoredHost.view().scores[0]?.revealed).toBe(true);
    expect(scoredHost.view().scores[0]?.items[0]?.total).toBe(9);
    expect(
      scoredHost.view().scores[0]?.items[0]?.spreads.find((spread) => spread.id === 'impact')
        ?.count,
    ).toBe(2);

    const survey = roomOf(['host', 'p1', 'p2', 'p3']);
    const surveyHost = session(survey, 'host');
    surveyHost.start('team-pulse');
    agreeFrame(surveyHost);
    expect(surveyHost.view().scores[0]?.anonymous).toBe(true);
    session(survey, 'p1').command(
      build.score({
        artifactId: 'pulse',
        question: 'direction',
        value: 'green',
      }),
    );
    session(survey, 'p2').command(
      build.score({
        artifactId: 'pulse',
        question: 'direction',
        value: 'amber',
      }),
    );
    session(survey, 'p3').command(
      build.score({
        artifactId: 'pulse',
        question: 'direction',
        value: 'amber',
      }),
    );
    surveyHost.command(build.advance());
    expect(surveyHost.view().stepId).toBe('read');
    const read = surveyHost.view().scores[0];
    expect(read?.revealed).toBe(true);
    const direction = read?.items.find((item) => item.key === 'direction');
    expect(direction?.spreads[0]?.distribution.map((entry) => [entry.label, entry.count])).toEqual([
      ['Amber', 2],
      ['Green', 1],
    ]);
    surveyHost.command(build.finishStructure());
    const summaryLines = surveyHost
      .view()
      .summary?.artifacts.flatMap((artifact) => artifact.items)
      .join('\n');
    expect(summaryLines).toContain('The team shares a clear direction');
    expect(summaryLines).not.toMatch(/p1|p2|p3/);
    // The built-in structures stay in the shipped plan form.
    expect(planForStructure('scored-options').structures[0]?.steps[0]?.artifacts[0]?.kind).toBe(
      'notes',
    );
  });

  it('renders card scores as per-criterion spreads and orders by the total sort key only', () => {
    const sessions = roomOf(['host', 'p1', 'p2']);
    const host = session(sessions, 'host');
    host.command(build.startString(scoringString()));
    agreeFrame(host);
    session(sessions, 'p1').saveNote('ideas', 'Ship');
    session(sessions, 'p2').saveNote('ideas', 'Park');
    host.command(build.advance());
    const hostView = host.view();
    const ship = hostView.artifacts.find(
      (artifact) => artifact.noteId !== undefined && artifact.text === 'Ship',
    )?.noteId;
    const park = hostView.artifacts.find(
      (artifact) => artifact.noteId !== undefined && artifact.text === 'Park',
    )?.noteId;
    if (ship === undefined || park === undefined) throw new Error('missing cards');

    const scoreContract = stepContractOf(host.state, host.view());
    expect(scoreContract.unsupported).toBeUndefined();
    expect(scoreContract.inputs.find((input) => input.kind === 'score')).toMatchObject({
      kind: 'score',
      artifactId: 'scores',
      form: 'cards',
      scale: '1-5',
      total: 'difference',
      anonymous: false,
      held: true,
      reveal: 'step-end',
      over: expect.arrayContaining([
        expect.objectContaining({ noteId: ship, text: 'Ship' }),
        expect.objectContaining({ noteId: park, text: 'Park' }),
      ]),
    });

    const score = (peer: string, noteId: string, impact: number, effort: number) => {
      session(sessions, peer).command(
        build.score({
          artifactId: 'scores',
          noteId,
          criterion: 'impact',
          value: impact,
        }),
      );
      session(sessions, peer).command(
        build.score({
          artifactId: 'scores',
          noteId,
          criterion: 'effort',
          value: effort,
        }),
      );
    };
    score('p1', ship, 5, 1);
    score('p2', ship, 4, 2);
    score('p1', park, 2, 4);
    score('p2', park, 3, 2);
    expect(session(sessions, 'p1').view().scores[0]?.revealed).toBe(false);
    expect(
      session(sessions, 'p1')
        .view()
        .scores[0]?.items.find((item) => item.key === ship)?.spreads,
    ).toEqual([]);

    host.command(build.advance());
    expect(host.view().stepId).toBe('review');
    const view = host.view().scores[0];
    expect(view?.revealed).toBe(true);
    expect(view?.items.map((item) => item.key)).toEqual([ship, park]);
    expect(view?.items.map((item) => item.rank)).toEqual([1, 2]);
    expect(view?.items[0]?.total).toBe(6);
    expect(view?.items[1]?.total).toBe(-1);
    const impact = view?.items[0]?.spreads.find((spread) => spread.id === 'impact');
    expect(impact?.distribution.map((entry) => [entry.label, entry.count])).toEqual([
      ['4', 1],
      ['5', 1],
    ]);
    expect(host.view().artifacts.some((artifact) => artifact.artifactId === 'scores')).toBe(false);
  });
});
