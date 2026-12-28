import { describe, expect, it } from 'vitest';

import {
  DEFAULT_AGENT_CAPABILITIES,
  DEFAULT_MEMBER_CAPABILITIES,
  HOST_CAPABILITIES,
  SessionHost,
  fixedClock,
  processChangeCost,
  processChangeLabel,
  processChangeLines,
  processChangeNameOf,
  processChangeTallyOf,
  type Command,
  type LsStringPlan,
} from '../src/index.js';
import {
  agreeFrame,
  FIXTURE,
  FIFTEEN_PERCENT_SOLUTIONS,
  ONE_TWO_FOUR_ALL,
  engineFixture,
  lookup,
  oneStep,
} from './fixtures.js';

function plan(id: string) {
  const structure = lookup(id);
  if (!structure) throw new Error(`no structure ${id}`);
  return structure;
}

const STRING: LsStringPlan = {
  id: 'process-change',
  title: 'Process change',
  summary: 'A short string for testing process changes.',
  invitation: 'What shall we work on?',
  steps: [
    { structureId: FIXTURE, run: 'full', carryOver: [] },
    { structureId: ONE_TWO_FOUR_ALL, run: 'full', carryOver: [] },
  ],
  structures: [engineFixture, plan(ONE_TWO_FOUR_ALL), plan(FIFTEEN_PERCENT_SOLUTIONS)],
};

function must(host: SessionHost, from: string, command: Command) {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} ${result.detail}`);
  return result;
}

function refusal(host: SessionHost, from: string, command: Command): string {
  const result = host.run(from, command);
  return result.accepted ? 'accepted' : result.reason;
}

/** A room of two eligible people plus a visible agent, on the fixture's first step. */
function room(): SessionHost {
  const host = new SessionHost({
    sessionId: 'process-change',
    stateHost: 'host',
    clock: fixedClock(5_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember({
    peer: 'host',
    name: 'Host',
    capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
    agent: false,
    joinedAt: 0,
  });
  host.knock({ peer: 'ada', name: 'Ada' });
  host.knock({ peer: 'bo', name: 'Bo' });
  host.addMember({
    peer: 'claude',
    name: 'Claude',
    capabilities: [...DEFAULT_AGENT_CAPABILITIES, 'contribute'],
    agent: true,
    joinedAt: 1,
  });
  must(host, 'host', { type: 'admit', peer: 'ada' });
  must(host, 'host', { type: 'admit', peer: 'bo' });
  must(host, 'host', { type: 'start', string: STRING });
  agreeFrame(host);
  return host;
}

function changeIdOf(host: SessionHost): string {
  const change = host.state.processChanges?.at(-1);
  if (!change) throw new Error('no process change was proposed');
  return change.id;
}

/** A room of two eligible humans (host and Ada) on a string the test supplies. */
function twoRoom(string: LsStringPlan): SessionHost {
  const host = new SessionHost({
    sessionId: 'process-change-two',
    stateHost: 'host',
    clock: fixedClock(5_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember({
    peer: 'host',
    name: 'Host',
    capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
    agent: false,
    joinedAt: 0,
  });
  host.knock({ peer: 'ada', name: 'Ada' });
  must(host, 'host', { type: 'admit', peer: 'ada' });
  must(host, 'host', { type: 'start', string });
  agreeFrame(host);
  return host;
}

function allAgree(host: SessionHost, changeId: string, peers: readonly string[]): void {
  for (const peer of peers) {
    must(host, peer, { type: 'answerProcessChange', changeId, option: 'agree' });
  }
}

describe('process changes by consent (ADR 0054)', () => {
  it('extends the timer only when every eligible human agrees, attributed to the room’s agreement', () => {
    const host = room();
    const before = host.state.timer?.endsAt;
    expect(before).toBe(65_000);
    must(host, 'ada', { type: 'proposeProcessChange', kind: 'extend', minutes: 5 });
    const changeId = changeIdOf(host);
    expect(host.state.processChanges?.[0]).toMatchObject({
      id: changeId,
      by: 'ada',
      kind: 'extend',
      minutes: 5,
      status: 'open',
      where: 'step',
    });

    // One agreement is not enough: the timer is untouched.
    must(host, 'host', { type: 'answerProcessChange', changeId, option: 'agree' });
    must(host, 'ada', { type: 'answerProcessChange', changeId, option: 'agree' });
    expect(host.state.timer?.endsAt).toBe(before);

    const last = must(host, 'bo', { type: 'answerProcessChange', changeId, option: 'agree' });
    expect(last.events.map((entry) => entry.event.type)).toEqual([
      'processAnswered',
      'processApplied',
      'timerChanged',
    ]);
    expect(host.state.timer?.endsAt).toBe(365_000);
    expect(host.state.processChanges?.[0]).toMatchObject({
      status: 'applied',
      appliedBy: 'room-agreement',
      agreedBy: ['host', 'ada', 'bo'],
    });
    const applied = last.events.find((entry) => entry.event.type === 'processApplied');
    expect(applied?.event).toMatchObject({
      type: 'processApplied',
      changeId,
      agreedBy: ['host', 'ada', 'bo'],
    });
    expect(processChangeLabel(host.state, host.state.processChanges![0]!)).toBe(
      'Extend this step by 5 minutes',
    );
    expect(processChangeCost(host.state.processChanges![0]!)).toContain('5 minutes');
    expect(processChangeLines(host.state)).toEqual([
      expect.stringContaining(
        "Applied by the room's agreement (Host, Ada, Bo).",
      ) as unknown as string,
    ]);
  });

  it('keeps the plan on an objection or a not-yet, lets the proposer withdraw, and expires on a step change', () => {
    const host = room();
    must(host, 'ada', { type: 'proposeProcessChange', kind: 'skip' });
    const skipId = changeIdOf(host);
    must(host, 'host', { type: 'answerProcessChange', changeId: skipId, option: 'object' });
    must(host, 'bo', { type: 'answerProcessChange', changeId: skipId, option: 'agree' });
    expect(host.state.current?.stepIndex).toBe(0);
    expect(processChangeTallyOf(host.state, host.state.processChanges![0]!).status).toBe(
      'objected',
    );
    // The proposer may withdraw; nobody else may.
    expect(refusal(host, 'host', { type: 'withdrawProcessChange', changeId: skipId })).toBe(
      'not-owner',
    );
    must(host, 'ada', { type: 'withdrawProcessChange', changeId: skipId });
    expect(host.state.processChanges?.[0]?.status).toBe('withdrawn');
    expect(host.state.current?.stepIndex).toBe(0);

    must(host, 'ada', { type: 'proposeProcessChange', kind: 'extend', minutes: 3 });
    const openId = changeIdOf(host);
    must(host, 'host', { type: 'answerProcessChange', changeId: openId, option: 'not-yet' });
    expect(host.state.timer?.endsAt).toBe(65_000);

    must(host, 'host', { type: 'advanceStep' });
    const expired = host.state.processChanges?.find((change) => change.id === openId);
    expect(expired?.status).toBe('expired');
    expect(
      refusal(host, 'ada', { type: 'answerProcessChange', changeId: openId, option: 'agree' }),
    ).toBe('invalid');
  });

  it('lets an agent propose but never answer, and records other free text without applying anything', () => {
    const host = room();
    must(host, 'claude', {
      type: 'proposeProcessChange',
      kind: 'other',
      text: 'Take five minutes to stretch before the next round.',
    });
    const changeId = changeIdOf(host);
    expect(
      refusal(host, 'claude', { type: 'answerProcessChange', changeId, option: 'agree' }),
    ).toBe('invalid');
    expect(host.state.processChanges?.[0]?.status).toBe('open');

    const before = host.state.timer;
    const first = must(host, 'host', { type: 'answerProcessChange', changeId, option: 'agree' });
    expect(first.events.map((entry) => entry.event.type)).toEqual(['processAnswered']);
    must(host, 'ada', { type: 'answerProcessChange', changeId, option: 'agree' });
    const last = must(host, 'bo', { type: 'answerProcessChange', changeId, option: 'agree' });
    expect(last.events.map((entry) => entry.event.type)).toEqual([
      'processAnswered',
      'processApplied',
    ]);
    expect(host.state.timer).toEqual(before);
    expect(host.state.processChanges?.[0]).toMatchObject({
      status: 'applied',
      text: 'Take five minutes to stretch before the next round.',
    });
  });

  it('skips the current step and repeats it, keeping collected work and starting a fresh clock', () => {
    const host = room();
    must(host, 'ada', { type: 'postNote', artifactId: 'notes', text: 'keep this line' });
    must(host, 'ada', { type: 'proposeProcessChange', kind: 'repeat' });
    let changeId = changeIdOf(host);
    must(host, 'host', { type: 'answerProcessChange', changeId, option: 'agree' });
    must(host, 'ada', { type: 'answerProcessChange', changeId, option: 'agree' });
    must(host, 'bo', { type: 'answerProcessChange', changeId, option: 'agree' });
    expect(host.state.current?.stepIndex).toBe(0);
    expect(host.state.artifacts.some((artifact) => artifact.text === 'keep this line')).toBe(true);
    const repeated = host.state.timer;
    expect(repeated?.round).toBe(1);
    expect(repeated?.endsAt).toBeGreaterThan(5_000);

    must(host, 'ada', { type: 'proposeProcessChange', kind: 'skip' });
    changeId = changeIdOf(host);
    for (const peer of ['host', 'ada', 'bo']) {
      must(host, peer, { type: 'answerProcessChange', changeId, option: 'agree' });
    }
    expect(host.state.current?.stepIndex).toBe(1);
    expect(host.state.processChanges?.at(-1)?.status).toBe('applied');
  });

  it('skips the last step by finishing the structure', () => {
    const host = room();
    for (let guard = 0; guard < 8 && host.state.current?.stepIndex !== 3; guard += 1) {
      must(host, 'host', { type: 'advanceStep' });
    }
    expect(host.state.current?.stepIndex).toBe(3);
    must(host, 'ada', { type: 'proposeProcessChange', kind: 'skip' });
    const changeId = changeIdOf(host);
    for (const peer of ['host', 'ada', 'bo']) {
      must(host, peer, { type: 'answerProcessChange', changeId, option: 'agree' });
    }
    expect(host.state.summary?.stringIndex).toBe(0);
    expect(host.state.current).toBeNull();
    expect(host.state.processChanges?.at(-1)?.status).toBe('applied');
  });

  it('carries the proposer, answers and agreedBy across a rekey', () => {
    const host = room();
    must(host, 'ada', { type: 'proposeProcessChange', kind: 'extend', minutes: 5 });
    const changeId = changeIdOf(host);
    must(host, 'ada', { type: 'answerProcessChange', changeId, option: 'agree' });
    expect(host.rekey('ada', 'ada2', 'Ada')).not.toBeNull();
    const moved = host.state.processChanges?.[0];
    expect(moved?.by).toBe('ada2');
    expect(moved?.answers).toEqual([expect.objectContaining({ peer: 'ada2', option: 'agree' })]);
    expect(processChangeNameOf(host.state, 'ada2')).toBe('Ada');
    must(host, 'host', { type: 'answerProcessChange', changeId, option: 'agree' });
    must(host, 'bo', { type: 'answerProcessChange', changeId, option: 'agree' });
    expect(host.state.processChanges?.[0]).toMatchObject({
      status: 'applied',
      appliedBy: 'room-agreement',
    });
    expect(host.state.processChanges?.[0]?.agreedBy).toEqual(
      expect.arrayContaining(['host', 'ada2', 'bo']),
    );

    expect(host.rekey('ada2', 'ada3', 'Ada')).not.toBeNull();
    expect(host.state.processChanges?.[0]?.agreedBy).toEqual(
      expect.arrayContaining(['host', 'ada3', 'bo']),
    );
    expect(host.state.processChanges?.[0]?.agreedBy).not.toContain('ada2');

    must(host, 'ada3', { type: 'proposeProcessChange', kind: 'other', text: 'break' });
    const secondId = changeIdOf(host);
    expect(host.rekey('ada3', 'ada4', 'Ada')).not.toBeNull();
    must(host, 'ada4', { type: 'withdrawProcessChange', changeId: secondId });
    expect(host.state.processChanges?.at(-1)?.status).toBe('withdrawn');
  });

  it('applies an agreed change in the same command when a roster or capability change completes it', () => {
    const host = room();
    must(host, 'ada', { type: 'proposeProcessChange', kind: 'extend', minutes: 5 });
    let changeId = changeIdOf(host);
    must(host, 'host', { type: 'answerProcessChange', changeId, option: 'agree' });
    must(host, 'ada', { type: 'answerProcessChange', changeId, option: 'agree' });
    expect(host.state.timer?.endsAt).toBe(65_000);
    const kicked = must(host, 'host', { type: 'kick', peer: 'bo' });
    expect(kicked.events.map((entry) => entry.event.type)).toEqual([
      'kicked',
      'processApplied',
      'timerChanged',
    ]);
    expect(host.state.timer?.endsAt).toBe(365_000);
    expect(host.state.processChanges?.[0]).toMatchObject({
      status: 'applied',
      agreedBy: ['host', 'ada'],
    });

    const other = room();
    must(other, 'ada', { type: 'proposeProcessChange', kind: 'extend', minutes: 5 });
    changeId = changeIdOf(other);
    must(other, 'host', { type: 'answerProcessChange', changeId, option: 'agree' });
    must(other, 'ada', { type: 'answerProcessChange', changeId, option: 'agree' });
    const revoked = must(other, 'host', {
      type: 'revoke',
      peer: 'bo',
      capabilities: ['contribute'],
    });
    expect(revoked.events.map((entry) => entry.event.type)).toEqual([
      'capabilitiesRevoked',
      'processApplied',
      'timerChanged',
    ]);
    expect(other.state.processChanges?.[0]?.status).toBe('applied');
  });

  it('keeps an objection cast while eligible blocking after the objector is removed', () => {
    const host = room();
    must(host, 'ada', { type: 'proposeProcessChange', kind: 'extend', minutes: 5 });
    const changeId = changeIdOf(host);
    must(host, 'host', { type: 'answerProcessChange', changeId, option: 'agree' });
    must(host, 'ada', { type: 'answerProcessChange', changeId, option: 'agree' });
    must(host, 'bo', { type: 'answerProcessChange', changeId, option: 'object' });
    const kicked = must(host, 'host', { type: 'kick', peer: 'bo' });
    expect(kicked.events.map((entry) => entry.event.type)).toEqual(['kicked']);
    expect(host.state.timer?.endsAt).toBe(65_000);
    const change = host.state.processChanges?.[0];
    expect(change?.status).toBe('open');
    const tally = processChangeTallyOf(host.state, change!);
    expect(tally.status).toBe('objected');
    expect(tally.objects).toContain('bo');
  });

  it('skips the whole step on a multi-round step and on a consent loop, not just one round', () => {
    const host = room();
    while ((host.state.current?.stepIndex ?? 0) < 2) must(host, 'host', { type: 'advanceStep' });
    expect(host.state.current?.stepIndex).toBe(2);
    must(host, 'ada', { type: 'proposeProcessChange', kind: 'skip' });
    const changeId = changeIdOf(host);
    allAgree(host, changeId, ['host', 'ada', 'bo']);
    expect(host.state.current?.stepIndex).toBe(3);
    expect(host.state.processChanges?.at(-1)?.status).toBe('applied');

    const agenda = plan('agenda');
    const agendaString: LsStringPlan = {
      id: 'agenda-skip',
      title: 'Agenda skip',
      summary: 'An agenda whose consent step loops back to clarification.',
      invitation: 'What should we discuss?',
      steps: [
        { structureId: 'agenda', run: 'full', carryOver: [] },
        { structureId: 'check-in', run: 'full', carryOver: [] },
      ],
      structures: [
        agenda,
        plan('check-in'),
        plan('read-back'),
        plan('1-2-4-all'),
        plan('consent-round'),
      ],
    };
    const loopHost = twoRoom(agendaString);
    must(loopHost, 'ada', { type: 'postNote', artifactId: 'topics', text: 'Hiring plan' });
    const topicId = loopHost.state.artifacts.find(
      (artifact) => artifact.artifactId === 'topics' && artifact.text === 'Hiring plan',
    )?.noteId;
    must(loopHost, 'host', { type: 'advanceStep' });
    must(loopHost, 'host', { type: 'advanceStep' });
    must(loopHost, 'ada', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: topicId ?? '',
      option: 'object',
    });
    must(loopHost, 'ada', { type: 'proposeProcessChange', kind: 'skip' });
    const loopChange = changeIdOf(loopHost);
    allAgree(loopHost, loopChange, ['host', 'ada']);
    expect(loopHost.state.summary?.stringIndex).toBe(0);
    expect(loopHost.state.current).toBeNull();
    expect(loopHost.state.processChanges?.at(-1)?.status).toBe('applied');
  });

  it('keeps the last agree and the change open when the effect cannot run, surfacing the reason', () => {
    const stationsPlan = oneStep({
      id: 'stations-skip-fixture',
      steps: [
        {
          id: 'cards',
          title: 'Cards',
          prompt: 'Write a station card.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'stations',
              kind: { kind: 'notes' },
              label: 'Station',
              scope: 'participant',
              carry: 'own',
            },
          ],
          visibility: 'all',
        },
        {
          id: 'visit',
          title: 'Visit',
          prompt: 'Visit the stations.',
          grouping: { kind: 'stations', from: 'stations', round: 1 },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'stations',
              kind: { kind: 'notes' },
              label: 'Station',
              scope: 'participant',
              carry: 'own',
            },
          ],
          visibility: 'all',
        },
      ],
    });
    const string: LsStringPlan = {
      id: 'stations-skip',
      title: 'Stations skip',
      summary: 'A structure whose stations step cannot open without a station card.',
      invitation: 'What station will you host?',
      steps: [{ structureId: stationsPlan.id, run: 'full', carryOver: [] }],
      structures: [stationsPlan],
    };
    const host = twoRoom(string);
    must(host, 'ada', { type: 'proposeProcessChange', kind: 'skip' });
    const changeId = changeIdOf(host);
    must(host, 'host', { type: 'answerProcessChange', changeId, option: 'agree' });
    const last = must(host, 'ada', { type: 'answerProcessChange', changeId, option: 'agree' });
    expect(last.events.map((entry) => entry.event.type)).toEqual([
      'processAnswered',
      'processBlocked',
    ]);
    expect(host.state.current?.stepIndex).toBe(0);
    const change = host.state.processChanges?.[0];
    expect(change?.status).toBe('open');
    expect(change?.appliedBy).toBeUndefined();
    expect(change?.blocked).toMatchObject({ reason: 'stations-unseated' });
    expect(change?.blocked?.detail).toContain('Nobody has set up a station yet');
    expect(processChangeTallyOf(host.state, change!).status).toBe('agreed');
    expect(processChangeLines(host.state).join('\n')).toContain(
      'Blocked: Nobody has set up a station yet',
    );
  });

  it('changes the next structure on a summary only, composed with changeNext', () => {
    const host = room();
    expect(
      refusal(host, 'ada', {
        type: 'proposeProcessChange',
        kind: 'next-structure',
        entry: { structureId: FIFTEEN_PERCENT_SOLUTIONS, run: 'full', carryOver: [] },
        structure: plan(FIFTEEN_PERCENT_SOLUTIONS),
      }),
    ).toBe('invalid');
    must(host, 'host', { type: 'finishStructure' });
    expect(host.state.summary?.stringIndex).toBe(0);
    must(host, 'ada', {
      type: 'proposeProcessChange',
      kind: 'next-structure',
      entry: { structureId: FIFTEEN_PERCENT_SOLUTIONS, run: 'full', carryOver: [] },
      structure: plan(FIFTEEN_PERCENT_SOLUTIONS),
    });
    const changeId = changeIdOf(host);
    expect(host.state.string.steps[1]?.structureId).toBe(ONE_TWO_FOUR_ALL);
    for (const peer of ['host', 'ada', 'bo']) {
      must(host, peer, { type: 'answerProcessChange', changeId, option: 'agree' });
    }
    expect(host.state.string.steps[1]?.structureId).toBe(FIFTEEN_PERCENT_SOLUTIONS);
    expect(host.state.processChanges?.at(-1)?.status).toBe('applied');
    expect(host.state.summary?.prompt).toContain('15% Solutions');
  });

  it('applies a change completed by relayed answers, crediting each person and naming the relayer (ADR 0062)', () => {
    const host = room();
    must(host, 'host', { type: 'proposeProcessChange', kind: 'extend', minutes: 3 });
    const changeId = changeIdOf(host);
    const relayed: Command = {
      type: 'answerProcessChange',
      changeId,
      option: 'agree',
      relayFor: 'ada',
    };
    expect(refusal(host, 'claude', relayed)).toBe('missing-capability');
    must(host, 'host', { type: 'grant', peer: 'claude', capabilities: ['relay'] });
    expect(
      refusal(host, 'claude', { type: 'answerProcessChange', changeId, option: 'agree' }),
    ).toBe('invalid');
    expect(refusal(host, 'claude', { ...relayed, relayFor: 'claude' } as Command)).toBe('invalid');

    const first = must(host, 'claude', relayed);
    expect(first.events[0]?.event).toMatchObject({
      type: 'processAnswered',
      peer: 'ada',
      option: 'agree',
      relayedBy: 'claude',
    });
    must(host, 'host', { type: 'answerProcessChange', changeId, option: 'agree' });
    const last = must(host, 'claude', { ...relayed, relayFor: 'bo' } as Command);
    expect(last.events.map((entry) => entry.event.type)).toContain('processApplied');
    const change = host.state.processChanges?.find((candidate) => candidate.id === changeId);
    expect(change?.status).toBe('applied');
    expect(change?.answers.find((answer) => answer.peer === 'ada')?.relayedBy).toBe('claude');
    expect(change?.answers.find((answer) => answer.peer === 'host')?.relayedBy).toBeUndefined();
    expect(processChangeLines(host.state)[0]).toContain('Ada (relayed by Claude)');
  });
});
