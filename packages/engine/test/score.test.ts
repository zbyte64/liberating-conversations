/**
 * ADR 0042 scoring and surveys in the engine: resolving a card score or survey answer, replacing
 * an earlier value, holding until release, the spread per criterion before the derived total,
 * and the aggregate-only readable view of an anonymous survey (with per-person values never in
 * readable output, redacted snapshots or event payloads).
 */
import { describe, expect, it } from 'vitest';

import {
  fixedClock,
  linesOf,
  redactEventForViewer,
  redactForAgent,
  redactStateForViewer,
  SessionHost,
  type Command,
  type LsStringPlan,
  type ScoreValue,
  type SequencedEvent,
  type SessionMember,
  type StructurePlan,
  questionLine,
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

const ALICE: SessionMember = {
  peer: 'alice',
  name: 'Alice',
  capabilities: HOST_CAPS,
  agent: false,
  joinedAt: 0,
};

function started(
  plan: StructurePlan,
  options: { readonly peers?: readonly string[]; readonly agents?: readonly string[] } = {},
): SessionHost {
  const host = new SessionHost({
    sessionId: `score-${plan.id}`,
    stateHost: 'alice',
    clock: fixedClock(5_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember(ALICE);
  for (const peer of options.peers ?? ['bob', 'carol']) {
    host.knock({ peer, name: peer });
    const admitted = host.run('alice', { type: 'admit', peer, capabilities: ['contribute'] });
    if (!admitted.accepted) throw new Error(admitted.reason);
  }
  for (const peer of options.agents ?? []) {
    host.knock({ peer, name: peer, agent: true });
    const admitted = host.run('alice', {
      type: 'admit',
      peer,
      capabilities: ['observe', 'contribute'],
    });
    if (!admitted.accepted) throw new Error(admitted.reason);
  }
  const string: LsStringPlan = {
    id: `${plan.id}-string`,
    title: plan.title,
    summary: plan.summary,
    invitation: plan.invitation,
    steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
    structures: [plan],
  };
  const result = host.run('alice', { type: 'start', string });
  agreeFrame(host);
  if (!result.accepted) throw new Error(`start: ${result.reason}`);
  return host;
}

function plan(steps: readonly StepInputLike[], id = 'score-fixture'): StructurePlan {
  return oneStep({ id, steps });
}

function accept(host: SessionHost, from: string, command: Command): readonly SequencedEvent[] {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`expected accept, got ${result.reason}: ${command.type}`);
  return result.events;
}

function refuse(host: SessionHost, from: string, command: Command, reason: string): void {
  const result = host.run(from, command);
  expect(result.accepted, `expected ${reason} for ${command.type}`).toBe(false);
  if (!result.accepted) expect(result.reason).toBe(reason);
}

function post(host: SessionHost, peer: string, artifactId: string, text: string): string {
  const result = host.run(peer, { type: 'postNote', artifactId, text });
  if (!result.accepted) throw new Error(`post: ${result.reason}`);
  const posted = host.state.artifacts.find(
    (artifact) =>
      artifact.artifactId === artifactId && artifact.owner === peer && artifact.text === text,
  );
  if (!posted?.noteId) throw new Error('no posted card');
  return posted.noteId;
}

function artifactOf(host: SessionHost, artifactId: string, owner?: string) {
  return host.state.artifacts.find(
    (artifact) =>
      artifact.artifactId === artifactId && (owner === undefined || artifact.owner === owner),
  );
}

const CRITERIA = [
  { id: 'impact', label: 'Impact' },
  { id: 'effort', label: 'Effort' },
];

const scoringPlan = (reveal: 'release' | undefined = 'release') =>
  plan([
    {
      id: 'board',
      title: 'Board',
      prompt: 'Score the options.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'ideas',
          kind: { kind: 'notes' },
          label: 'Ideas',
          scope: 'participant',
          carry: 'none',
          multiple: true,
        },
        {
          id: 'scores',
          kind: {
            kind: 'score',
            of: 'ideas',
            criteria: CRITERIA,
            scale: '1-5',
            total: 'difference',
          },
          label: 'Scores',
          scope: 'participant',
          carry: 'none',
          ...(reveal !== undefined ? { reveal } : {}),
        },
      ],
      visibility: 'all',
    },
  ]);

const SURVEY_QUESTIONS = [
  { id: 'direction', label: 'The team shares a clear direction' },
  { id: 'support', label: 'People can ask for help when they need it' },
];

const surveyPlan = (anonymous: boolean) =>
  plan(
    [
      {
        id: 'board',
        title: 'Survey',
        prompt: 'Answer the questions.',
        grouping: { kind: 'solo' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'pulse',
            kind: {
              kind: 'score',
              questions: SURVEY_QUESTIONS,
              scale: 'rag',
              ...(anonymous ? { anonymous: true } : {}),
            },
            label: 'Pulse',
            scope: 'participant',
            carry: 'none',
            reveal: 'release',
          },
        ],
        visibility: 'all',
      },
    ],
    anonymous ? 'anonymous-survey' : 'named-survey',
  );

describe('score command (ADR 0042)', () => {
  it('scores each card on each criterion once, replaces a re-score, and stays held by default', () => {
    const host = started(scoringPlan());
    const first = post(host, 'bob', 'ideas', 'Ship it');
    const second = post(host, 'bob', 'ideas', 'Park it');

    accept(host, 'bob', {
      type: 'score',
      artifactId: 'scores',
      noteId: first,
      criterion: 'impact',
      value: 4,
    });
    accept(host, 'bob', {
      type: 'score',
      artifactId: 'scores',
      noteId: first,
      criterion: 'impact',
      value: 5,
    });
    accept(host, 'bob', {
      type: 'score',
      artifactId: 'scores',
      noteId: second,
      criterion: 'effort',
      value: 2,
    });
    const record = artifactOf(host, 'scores', 'bob');
    expect(record?.held).toBe(true);
    expect(JSON.parse(record?.text ?? '{}')).toEqual({
      scores: { [first]: { impact: 5 }, [second]: { effort: 2 } },
    });
  });

  it('refuses unknown cards and criteria, out-of-range values, notes written with score and wrong forms', () => {
    const host = started(scoringPlan());
    const idea = post(host, 'bob', 'ideas', 'Ship it');
    refuse(
      host,
      'bob',
      {
        type: 'score',
        artifactId: 'scores',
        noteId: 'n999',
        criterion: 'impact',
        value: 3,
      },
      'unknown-note',
    );
    refuse(
      host,
      'bob',
      { type: 'score', artifactId: 'scores', noteId: idea, criterion: 'vibes', value: 3 },
      'invalid',
    );
    refuse(
      host,
      'bob',
      { type: 'score', artifactId: 'scores', noteId: idea, criterion: 'impact', value: 6 },
      'invalid',
    );
    refuse(
      host,
      'bob',
      { type: 'score', artifactId: 'scores', noteId: idea, criterion: 'impact', value: 2.5 },
      'invalid',
    );
    refuse(
      host,
      'bob',
      { type: 'score', artifactId: 'scores', question: 'direction', value: 'amber' },
      'invalid',
    );
    refuse(host, 'bob', { type: 'postNote', artifactId: 'scores', text: 'hello' }, 'invalid');
  });

  it('answers each survey question once on the declared scale, replaces a re-answer and rejects wrong values', () => {
    const host = started(surveyPlan(true));
    accept(host, 'bob', {
      type: 'score',
      artifactId: 'pulse',
      question: 'direction',
      value: 'amber',
    });
    accept(host, 'bob', {
      type: 'score',
      artifactId: 'pulse',
      question: 'direction',
      value: 'green',
    });
    accept(host, 'bob', {
      type: 'score',
      artifactId: 'pulse',
      question: 'support',
      value: 'red',
    });
    const record = artifactOf(host, 'pulse', 'bob');
    expect(record?.held).toBe(true);
    expect(JSON.parse(record?.text ?? '{}')).toEqual({
      answers: { direction: 'green', support: 'red' },
    });
    refuse(
      host,
      'bob',
      {
        type: 'score',
        artifactId: 'pulse',
        question: 'direction',
        value: 'blue' as unknown as ScoreValue,
      },
      'invalid',
    );
    refuse(
      host,
      'bob',
      { type: 'score', artifactId: 'pulse', question: 'direction', value: 3 },
      'invalid',
    );
    refuse(
      host,
      'bob',
      { type: 'score', artifactId: 'pulse', question: 'missing', value: 'green' },
      'invalid',
    );
    refuse(
      host,
      'bob',
      {
        type: 'score',
        artifactId: 'pulse',
        noteId: 'n1',
        criterion: 'impact',
        value: 'green',
      },
      'invalid',
    );
  });
});

describe('score spread, total sort key and hold (ADR 0042)', () => {
  it('holds values until release, then reads the spread per criterion before the total sort key', () => {
    const host = started(scoringPlan('release'));
    const ship = post(host, 'bob', 'ideas', 'Ship it');
    post(host, 'bob', 'ideas', 'Park it');

    const rate = (peer: string, impact: number, effort: number) => {
      accept(host, peer, {
        type: 'score',
        artifactId: 'scores',
        noteId: ship,
        criterion: 'impact',
        value: impact,
      });
      accept(host, peer, {
        type: 'score',
        artifactId: 'scores',
        noteId: ship,
        criterion: 'effort',
        value: effort,
      });
    };
    rate('bob', 5, 2);
    rate('carol', 4, 2);
    rate('alice', 2, 4);

    const declared = host.state.string.structures[0]?.steps[0]?.artifacts.find(
      (artifact) => artifact.id === 'scores',
    );
    if (!declared) throw new Error('no score declaration');
    const bobOnly = host.state.outputs.filter(
      (artifact) => artifact.artifactId === 'scores' && artifact.owner === 'bob',
    );
    // Before reveal the held scores publish no spread or per-person line.
    const before = linesOf(
      host.state,
      declared,
      bobOnly,
      host.state.outputs,
      [],
      host.state.outputs,
    );
    expect(before).toEqual([]);

    const released = host.run('alice', { type: 'release', artifactId: 'scores' });
    expect(released.accepted).toBe(true);
    const all = host.state.outputs.filter((artifact) => artifact.artifactId === 'scores');
    expect(all.every((artifact) => artifact.held === false)).toBe(true);
    const lines = linesOf(host.state, declared, all, host.state.outputs, [], host.state.outputs);
    const impactLine = lines.find((line) => line.includes('“Ship it” — Impact:'));
    const effortLine = lines.find((line) => line.includes('“Ship it” — Effort:'));
    expect(impactLine).toContain('range 2–5 (3 answers: 2×1, 4×1, 5×1)');
    expect(effortLine).toContain('range 2–4 (3 answers: 2×2, 4×1)');
    const totalLine = lines.find((line) => line.includes('total (sort key)'));
    expect(totalLine).toContain('3');
    // Spreads come before the total, and per-person lines only after the release and when named.
    expect(lines.indexOf(impactLine as string)).toBeLessThan(lines.indexOf(totalLine as string));
    expect(lines.indexOf(totalLine as string)).toBeLessThan(
      lines.findIndex((line) => line.startsWith('Alice — ')),
    );
  });
});

describe('anonymous survey reveal (ADR 0042)', () => {
  it('reveals aggregates only in readable lines, redacted state and redacted events', () => {
    const host = started(surveyPlan(true), { agents: ['agent'] });
    accept(host, 'bob', {
      type: 'score',
      artifactId: 'pulse',
      question: 'direction',
      value: 'green',
    });
    accept(host, 'carol', {
      type: 'score',
      artifactId: 'pulse',
      question: 'direction',
      value: 'amber',
    });
    const scoredEvents = accept(host, 'bob', {
      type: 'score',
      artifactId: 'pulse',
      question: 'support',
      value: 'red',
    });
    accept(host, 'carol', {
      type: 'score',
      artifactId: 'pulse',
      question: 'support',
      value: 'red',
    });
    accept(host, 'alice', {
      type: 'score',
      artifactId: 'pulse',
      question: 'direction',
      value: 'green',
    });
    accept(host, 'alice', {
      type: 'score',
      artifactId: 'pulse',
      question: 'support',
      value: 'amber',
    });

    // While held, another viewer cannot read anyone else's answers.
    const bobRecords = host.state.outputs.filter(
      (artifact) => artifact.artifactId === 'pulse' && artifact.owner === 'bob',
    );
    expect(bobRecords).toHaveLength(1);
    expect(bobRecords[0]?.held).toBe(true);

    accept(host, 'alice', { type: 'release', artifactId: 'pulse' });
    const declared = host.state.string.structures[0]?.steps[0]?.artifacts.find(
      (artifact) => artifact.id === 'pulse',
    );
    if (!declared) throw new Error('no survey declaration');
    const all = host.state.outputs.filter((artifact) => artifact.artifactId === 'pulse');
    const lines = linesOf(host.state, declared, all, host.state.outputs, [], host.state.outputs);
    expect(lines).toEqual([
      'The team shares a clear direction: Amber×1, Green×2 (3 answers)',
      'People can ask for help when they need it: Red×2, Amber×1 (3 answers)',
    ]);
    // A question that ends in its own mark takes no colon after it.
    expect(questionLine('Does it fit?', 'Green×1 (1 answer)')).toBe(
      'Does it fit? Green×1 (1 answer)',
    );
    for (const line of lines) {
      expect(line).not.toMatch(/Alice|Bob|Carol|bob|carol|alice/);
    }

    // A member's redacted state keeps their own answer beside one aggregate of the others.
    const redacted = redactStateForViewer(host.state, 'alice');
    const aggregated = redacted.outputs.filter((artifact) => artifact.artifactId === 'pulse');
    expect(aggregated.map((artifact) => artifact.owner).sort()).toEqual(['alice', 'anonymous']);
    const own = aggregated.find((artifact) => artifact.owner === 'alice');
    expect(own?.text).toContain('green');
    const aggregate = aggregated.find((artifact) => artifact.owner === 'anonymous');
    expect(aggregate?.text).not.toMatch(/alice|bob|carol/);
    expect(aggregate?.text).toContain('aggregate');
    expect(aggregate?.text).not.toContain('"alice"');
    // A late answer after the reveal is refused: an anonymous survey is closed once open.
    refuse(
      host,
      'bob',
      { type: 'score', artifactId: 'pulse', question: 'direction', value: 'red' },
      'anonymous-closed',
    );

    const agentState = redactForAgent(host.state, 'agent');
    const agentPulse = agentState.outputs.filter((artifact) => artifact.artifactId === 'pulse');
    expect(agentPulse).toHaveLength(1);
    expect(agentPulse[0]?.owner).toBe('anonymous');

    // Another viewer's scored event carries only the aggregate of the others, never Bob's record.
    const scored = scoredEvents.find((entry) => entry.event.type === 'scored');
    if (scored === undefined) throw new Error('no scored event');
    const redactedEvent = redactEventForViewer(host.state, scored.event, 'alice');
    expect(redactedEvent.type).toBe('scored');
    if (redactedEvent.type === 'scored') {
      expect(redactedEvent.artifact.owner).toBe('anonymous');
      expect(redactedEvent.artifact.text).toContain('aggregate');
      expect(redactedEvent.artifact.text).not.toMatch(/alice|bob|carol/);
    }
    // Alice's own scored event stays hers (her answer selection can still be edited).
    const aliceScored: SequencedEvent = {
      seq: 1,
      at: 1,
      by: 'alice',
      event: {
        type: 'scored',
        artifact: {
          stepId: 'board',
          artifactId: 'pulse',
          owner: 'alice',
          scope: 'participant',
          text: JSON.stringify({ answers: { direction: 'green' } }),
          updatedAt: 1,
        },
      },
    };
    expect(redactEventForViewer(host.state, aliceScored.event, 'alice')).toEqual(aliceScored.event);
  });

  it('hides totals below three answers and refuses answers to an unheld anonymous survey', () => {
    const host = started(surveyPlan(true));
    accept(host, 'bob', {
      type: 'score',
      artifactId: 'pulse',
      question: 'direction',
      value: 'green',
    });
    accept(host, 'carol', {
      type: 'score',
      artifactId: 'pulse',
      question: 'direction',
      value: 'amber',
    });
    accept(host, 'bob', {
      type: 'score',
      artifactId: 'pulse',
      question: 'support',
      value: 'red',
    });
    accept(host, 'carol', {
      type: 'score',
      artifactId: 'pulse',
      question: 'support',
      value: 'red',
    });
    accept(host, 'alice', { type: 'release', artifactId: 'pulse' });
    const declared = host.state.string.structures[0]?.steps[0]?.artifacts.find(
      (artifact) => artifact.id === 'pulse',
    );
    if (!declared) throw new Error('no survey declaration');
    const all = host.state.outputs.filter((artifact) => artifact.artifactId === 'pulse');
    const lines = linesOf(host.state, declared, all, host.state.outputs, [], host.state.outputs);
    const hidden = 'Fewer than 3 answers; totals stay hidden so nobody is singled out.';
    expect(lines).toEqual([
      `The team shares a clear direction: ${hidden}`,
      `People can ask for help when they need it: ${hidden}`,
    ]);

    const redacted = redactStateForViewer(host.state, 'alice');
    const aggregate = redacted.outputs.find((artifact) => artifact.artifactId === 'pulse');
    expect(aggregate?.text).toContain('aggregate');
    expect(aggregate?.text).not.toMatch(/Green|Amber|Red|green|amber|red/);

    // A survey declared unheld in the running step is read-only for anonymous answers.
    const unheld = started(
      plan(
        [
          {
            id: 'board',
            title: 'Survey',
            prompt: 'Answer the questions.',
            grouping: { kind: 'all' },
            durationMs: 60_000,
            artifacts: [
              {
                id: 'pulse',
                kind: {
                  kind: 'score',
                  questions: SURVEY_QUESTIONS,
                  scale: 'rag',
                  anonymous: true,
                },
                label: 'Pulse',
                scope: 'participant',
                carry: 'none',
                held: false,
              },
            ],
            visibility: 'all',
          },
        ],
        'anonymous-unheld',
      ),
    );
    refuse(
      unheld,
      'bob',
      { type: 'score', artifactId: 'pulse', question: 'direction', value: 'green' },
      'anonymous-closed',
    );
  });

  it('keeps the same questions available to a named survey and has no total on a survey', () => {
    const host = started(surveyPlan(false));
    accept(host, 'bob', {
      type: 'score',
      artifactId: 'pulse',
      question: 'direction',
      value: 'green',
    });
    accept(host, 'alice', { type: 'release', artifactId: 'pulse' });
    const declared = host.state.string.structures[0]?.steps[0]?.artifacts.find(
      (artifact) => artifact.id === 'pulse',
    );
    if (!declared) throw new Error('no survey declaration');
    const all = host.state.outputs.filter((artifact) => artifact.artifactId === 'pulse');
    const lines = linesOf(host.state, declared, all, host.state.outputs, [], host.state.outputs);
    expect(lines).toEqual(['The team shares a clear direction: Green×1 (1 answer)']);
  });
});

describe('score gate reactivity (ADR 0042)', () => {
  it('closes an async quorum when the last required score answer lands', () => {
    const host = started(
      plan(
        [
          {
            id: 'board',
            title: 'Board',
            prompt: 'Score before the gate closes.',
            grouping: { kind: 'all' },
            durationMs: 60_000,
            tempo: { kind: 'async', gate: { quorum: 2, hand: true, silence: 'abstain' } },
            artifacts: [
              {
                id: 'ideas',
                kind: { kind: 'notes' },
                label: 'Ideas',
                scope: 'participant',
                carry: 'none',
                multiple: true,
              },
              {
                id: 'scores',
                kind: {
                  kind: 'score',
                  of: 'ideas',
                  criteria: CRITERIA,
                  scale: '1-5',
                },
                label: 'Scores',
                scope: 'participant',
                carry: 'none',
              },
            ],
            visibility: 'all',
          },
        ],
        'score-gate',
      ),
    );
    const idea = post(host, 'bob', 'ideas', 'Ship it');
    accept(host, 'bob', {
      type: 'score',
      artifactId: 'scores',
      noteId: idea,
      criterion: 'impact',
      value: 4,
    });
    expect(host.state.gate?.closed).toBeNull();
    const events = accept(host, 'carol', {
      type: 'score',
      artifactId: 'scores',
      noteId: idea,
      criterion: 'impact',
      value: 5,
    });
    expect(events.map((entry) => entry.event.type)).toEqual(['scored', 'gateClosed']);
    expect(host.state.gate?.closed?.reason).toBe('quorum');
  });
});
