/**
 * Cadence (ADR 0048): recurring runs seeded from the ledger, per-run resets, the rotating asker,
 * nextRunAt for every interval (month-end clamped), and the state host's automatic start.
 */
import { describe, expect, it } from 'vitest';

import {
  cadenceStatusOf,
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  HOST_CAPABILITIES,
  nextRunAtOf,
  runDueAt,
  SessionHost,
  type Cadence,
  type Command,
  type LsStringPlan,
  type SessionMember,
  type StructurePlan,
} from '../src/index.js';
import { agreeFrame, oneStep } from './fixtures.js';

const HOST_SCOPES = [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES];
const DAY_MS = 24 * 60 * 60 * 1000;

const plan: StructurePlan = oneStep({
  id: 'cadence-fixture',
  steps: [
    {
      id: 'promise',
      title: 'Promise',
      prompt: 'Say one thing you will do.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      tempo: { kind: 'async', gate: { hand: true, silence: 'abstain' } },
      artifacts: [
        {
          id: 'notes',
          kind: { kind: 'notes' },
          label: 'Notes',
          scope: 'participant',
          carry: 'none',
        },
        {
          id: 'promises',
          kind: { kind: 'commitment', due: true, joinable: true },
          label: 'My next step',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
  ],
});

function stringOf(cadence?: Cadence): LsStringPlan {
  return {
    id: 'cadence-string',
    title: 'Cadence fixture',
    summary: plan.summary,
    invitation: plan.invitation,
    ...(cadence !== undefined ? { cadence } : {}),
    boards: [{ id: 'decisions', label: 'Decisions', prompt: 'What we decided', keep: true }],
    steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
    structures: [plan],
  };
}

function member(
  peer: string,
  name: string,
  joinedAt: number,
  extra: Partial<SessionMember> = {},
): SessionMember {
  return {
    peer,
    name,
    capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
    agent: false,
    joinedAt,
    ...extra,
  };
}

function newHost(
  options: { readonly at?: number; readonly roster?: readonly SessionMember[] } = {},
) {
  const clock = fixedClock(options.at ?? 10_000);
  const host = new SessionHost({
    sessionId: 'cadence-room',
    stateHost: 'alice',
    clock,
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember({
    peer: 'alice',
    name: 'Alice',
    capabilities: HOST_SCOPES,
    agent: false,
    joinedAt: 0,
  });
  const roster = options.roster ?? [member('bo', 'Bo', 1), member('cy', 'Cy', 2)];
  for (const entry of roster) host.addMember(entry);
  return { host, clock };
}

function accept(host: SessionHost, from: string, command: Command) {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} — ${result.detail}`);
  return result.events;
}

function refused(host: SessionHost, from: string, command: Command): string {
  const result = host.run(from, command);
  expect(result.accepted, `${command.type} should be refused`).toBe(false);
  return result.accepted ? '' : result.reason;
}

function finish(host: SessionHost): void {
  accept(host, 'alice', { type: 'finishStructure' });
  expect(host.state.stopped).toBe(true);
}

describe('startNextRun: refusals', () => {
  it('refuses a string without cadence', () => {
    const { host } = newHost();
    accept(host, 'alice', { type: 'start', string: stringOf() });
    agreeFrame(host);
    finish(host);
    expect(refused(host, 'alice', { type: 'startNextRun' })).toBe('no-cadence');
  });

  it('refuses while the run is unfinished and when the sender lacks facilitate', () => {
    const { host } = newHost();
    accept(host, 'alice', {
      type: 'start',
      string: stringOf({ every: 'week', start: 'hand' }),
    });
    agreeFrame(host);
    expect(refused(host, 'alice', { type: 'startNextRun' })).toBe('run-not-finished');
    expect(refused(host, 'bo', { type: 'startNextRun' })).toBe('missing-capability');
    finish(host);
    expect(refused(host, 'bo', { type: 'startNextRun' })).toBe('missing-capability');
    accept(host, 'alice', { type: 'startNextRun' });
    agreeFrame(host);
    expect(host.state.run).toBe(2);
    expect(refused(host, 'alice', { type: 'startNextRun' })).toBe('run-not-finished');
  });
});

describe('startNextRun: carried ledger and per-run reset', () => {
  it('keeps kept board entries with owners and open commitments, drops other outputs, resets reach nudges but keeps lastDigestAt', () => {
    const { host, clock } = newHost();
    accept(host, 'alice', {
      type: 'start',
      string: stringOf({ every: 'week', start: 'hand' }),
    });
    agreeFrame(host);
    accept(host, 'alice', { type: 'recordReach', peer: 'bo', kind: 'nudge' });
    accept(host, 'alice', { type: 'recordReach', peer: 'bo', kind: 'digest' });
    accept(host, 'alice', { type: 'postBoardNote', boardId: 'decisions', text: 'Adopt Mondays' });
    accept(host, 'bo', { type: 'postBoardNote', boardId: 'decisions', text: 'Not kept' });
    const kept = host.state.artifacts.find((value) => value.text === 'Adopt Mondays');
    if (!kept?.noteId) throw new Error('kept board note missing');
    accept(host, 'alice', {
      type: 'keepBoardNote',
      boardId: 'decisions',
      noteId: kept.noteId,
      keep: true,
    });
    accept(host, 'alice', { type: 'postNote', artifactId: 'promises', text: 'Alice will ask' });
    accept(host, 'bo', { type: 'postNote', artifactId: 'promises', text: 'Bo will ask' });
    accept(host, 'bo', { type: 'postNote', artifactId: 'notes', text: 'ordinary output' });
    accept(host, 'bo', {
      type: 'markCommitment',
      stepId: 'promise',
      artifactId: 'promises',
      status: 'done',
    });
    clock.advance(5_000);
    finish(host);
    const ended = host.state.updatedAt;
    clock.advance(10_000);
    accept(host, 'alice', { type: 'startNextRun' });
    agreeFrame(host);

    expect(host.state.run).toBe(2);
    expect(host.state.runs).toEqual([
      { run: 1, startedAt: 10_000, endedAt: ended },
      { run: 2, startedAt: 25_000 },
    ]);
    expect(host.state.roster.map((entry) => entry.peer)).toEqual(['alice', 'bo', 'cy']);
    expect(host.state.roster.find((entry) => entry.peer === 'bo')?.nudgedSteps).toBeUndefined();
    expect(host.state.roster.find((entry) => entry.peer === 'bo')?.lastDigestAt).toBe(10_000);
    expect(host.state.outputs.map((value) => value.text)).not.toContain('Not kept');
    expect(host.state.outputs.map((value) => value.text)).not.toContain('ordinary output');
    expect(host.state.outputs.map((value) => value.text)).not.toContain('Bo will ask');
    const carried = host.state.artifacts.find((value) => value.text === 'Adopt Mondays');
    expect(carried).toMatchObject({
      stepId: '@board',
      artifactId: 'decisions',
      owner: 'alice',
      kept: true,
      ledger: { kind: 'board', by: { name: 'Alice', peer: 'alice' } },
    });
    const commitment = host.state.artifacts.find((value) => value.text === 'Alice will ask');
    expect(commitment).toMatchObject({
      stepId: '@board',
      owner: 'alice',
      ledger: { kind: 'commitment', by: { name: 'Alice', peer: 'alice' } },
    });
    expect(
      host.state.outputs.some(
        (value) =>
          value.stepId === 'promise' || value.text === 'Not kept' || value.text === 'Bo will ask',
      ),
    ).toBe(false);
    expect(host.state.cohorts).toBeNull();
    expect(host.state.gate).not.toBeNull();
    expect(host.state.summary).toBeNull();
    expect(host.state.stopped).toBe(false);
  });

  it('keeps a carried entry’s owner after the author rekeys during run 2', () => {
    const { host } = newHost();
    accept(host, 'alice', {
      type: 'start',
      string: stringOf({ every: 'week', start: 'hand' }),
    });
    agreeFrame(host);
    accept(host, 'bo', { type: 'postBoardNote', boardId: 'decisions', text: 'Bo keeps this' });
    const card = host.state.artifacts.find((value) => value.text === 'Bo keeps this');
    if (!card?.noteId) throw new Error('board note missing');
    accept(host, 'bo', {
      type: 'keepBoardNote',
      boardId: 'decisions',
      noteId: card.noteId,
      keep: true,
    });
    finish(host);
    accept(host, 'alice', { type: 'startNextRun' });
    agreeFrame(host);
    expect(host.state.artifacts.find((value) => value.text === 'Bo keeps this')?.owner).toBe('bo');

    host.rekey('bo', 'bo-next', 'Bo');
    const rekeyed = host.state.artifacts.find((value) => value.text === 'Bo keeps this');
    expect(rekeyed?.owner).toBe('bo-next');
    expect(rekeyed?.ledger?.by.peer).toBe('bo-next');
    expect(
      host.state.outputs.find((value) => value.text === 'Bo keeps this')?.ledger?.by.peer,
    ).toBe('bo-next');

    finish(host);
    accept(host, 'alice', { type: 'startNextRun' });
    agreeFrame(host);
    expect(host.state.run).toBe(3);
    const carried = host.state.artifacts.find((value) => value.text === 'Bo keeps this');
    expect(carried?.owner).toBe('bo-next');
    expect(carried?.ledger?.by.peer).toBe('bo-next');
  });
});

describe('rotating asker and setAsker', () => {
  it('names the next human in join order, skips agents and guests, includes invited members and wraps', () => {
    const { host } = newHost({
      roster: [
        member('bot', 'Bot', 1, { agent: true }),
        member('gale', 'Gale', 2, {
          capabilities: [],
          kind: 'guest',
          guest: { stepId: 'promise', artifactId: 'notes' },
        }),
        member('ivy', 'Ivy', 3, { invited: true }),
        member('bo', 'Bo', 4),
        member('cy', 'Cy', 5),
      ],
    });
    const cadence: Cadence = { every: 'week', start: 'hand', asker: 'rotate' };
    accept(host, 'alice', { type: 'start', string: stringOf(cadence) });
    agreeFrame(host);
    expect(host.state.asker).toBe('alice');
    expect(cadenceStatusOf(host.state)?.asker).toBe('alice');

    finish(host);
    accept(host, 'alice', { type: 'startNextRun' });
    agreeFrame(host);
    expect(host.state.asker).toBe('ivy');
    finish(host);
    accept(host, 'alice', { type: 'startNextRun' });
    agreeFrame(host);
    expect(host.state.asker).toBe('bo');
    finish(host);
    accept(host, 'alice', { type: 'startNextRun' });
    agreeFrame(host);
    expect(host.state.asker).toBe('cy');
    finish(host);
    accept(host, 'alice', { type: 'startNextRun' });
    agreeFrame(host);
    expect(host.state.asker).toBe('alice');
  });

  it('lets a facilitator set a human asker and refuses unknown or non-human peers', () => {
    const { host } = newHost({
      roster: [
        member('bot', 'Bot', 1, { agent: true }),
        member('gale', 'Gale', 2, {
          capabilities: [],
          kind: 'guest',
          guest: { stepId: 'promise', artifactId: 'notes' },
        }),
        member('bo', 'Bo', 3),
      ],
    });
    accept(host, 'alice', {
      type: 'start',
      string: stringOf({ every: 'week', start: 'hand', asker: 'rotate' }),
    });
    agreeFrame(host);
    accept(host, 'alice', { type: 'setAsker', peer: 'bo' });
    expect(host.state.asker).toBe('bo');
    expect(refused(host, 'alice', { type: 'setAsker', peer: 'bot' })).toBe('invalid');
    expect(refused(host, 'alice', { type: 'setAsker', peer: 'gale' })).toBe('invalid');
    expect(refused(host, 'alice', { type: 'setAsker', peer: 'nobody' })).toBe('unknown-peer');
    expect(refused(host, 'bo', { type: 'setAsker', peer: 'alice' })).toBe('missing-capability');
  });

  it('clears the asker when they are kicked', () => {
    const { host } = newHost();
    accept(host, 'alice', {
      type: 'start',
      string: stringOf({ every: 'week', start: 'hand', asker: 'rotate' }),
    });
    agreeFrame(host);
    accept(host, 'alice', { type: 'setAsker', peer: 'bo' });
    accept(host, 'alice', { type: 'kick', peer: 'bo' });
    expect(host.state.asker).toBeUndefined();
  });

  it('refuses setAsker when the string has no cadence or does not rotate', () => {
    const { host } = newHost();
    accept(host, 'alice', { type: 'start', string: stringOf() });
    agreeFrame(host);
    expect(refused(host, 'alice', { type: 'setAsker', peer: 'bo' })).toBe('no-cadence');
    const second = newHost();
    accept(second.host, 'alice', {
      type: 'start',
      string: stringOf({ every: 'week', start: 'hand' }),
    });
    agreeFrame(second.host);
    expect(refused(second.host, 'alice', { type: 'setAsker', peer: 'bo' })).toBe('invalid');
  });
});

describe('nextRunAt', () => {
  it('computes each interval, clamping a month-end start to the next month’s last day', () => {
    expect(runDueAt(1_000, 'day')).toBe(1_000 + DAY_MS);
    expect(runDueAt(1_000, 'week')).toBe(1_000 + 7 * DAY_MS);
    expect(runDueAt(1_000, 'fortnight')).toBe(1_000 + 14 * DAY_MS);
    const jan31 = Date.UTC(2024, 0, 31, 12, 30, 0);
    expect(runDueAt(jan31, 'month')).toBe(Date.UTC(2024, 1, 29, 12, 30, 0));
    const jan31NonLeap = Date.UTC(2023, 0, 31, 12, 30, 0);
    expect(runDueAt(jan31NonLeap, 'month')).toBe(Date.UTC(2023, 1, 28, 12, 30, 0));
    const dec31 = Date.UTC(2024, 11, 31, 23, 59, 59, 999);
    expect(runDueAt(dec31, 'month')).toBe(Date.UTC(2025, 0, 31, 23, 59, 59, 999));
  });

  it('is exposed only while the current run is finished, from its startedAt', () => {
    const started = Date.UTC(2024, 0, 31, 9, 0, 0);
    const { host } = newHost({ at: started });
    accept(host, 'alice', {
      type: 'start',
      string: stringOf({ every: 'month', start: 'hand' }),
    });
    agreeFrame(host);
    expect(nextRunAtOf(host.state)).toBeNull();
    expect(cadenceStatusOf(host.state)).toEqual({
      every: 'month',
      start: 'hand',
      run: 1,
      nextRunAt: null,
      asker: null,
    });
    finish(host);
    const due = Date.UTC(2024, 1, 29, 9, 0, 0);
    expect(nextRunAtOf(host.state)).toBe(due);
    expect(cadenceStatusOf(host.state)?.nextRunAt).toBe(due);
  });

  it('anchors later months on the first run start so a month-end clamp does not drift', () => {
    const started = Date.UTC(2023, 0, 31, 9, 0, 0);
    const { host, clock } = newHost({ at: started });
    accept(host, 'alice', {
      type: 'start',
      string: stringOf({ every: 'month', start: 'hand' }),
    });
    agreeFrame(host);
    finish(host);
    const february = Date.UTC(2023, 1, 28, 9, 0, 0);
    expect(nextRunAtOf(host.state)).toBe(february);
    clock.advance(february - started);
    accept(host, 'alice', { type: 'startNextRun' });
    agreeFrame(host);
    expect(host.state.runs?.[1]?.startedAt).toBe(february);
    finish(host);
    expect(nextRunAtOf(host.state)).toBe(Date.UTC(2023, 2, 31, 9, 0, 0));
    expect(runDueAt(Date.UTC(2024, 0, 31, 9, 0, 0), 'month', 2)).toBe(
      Date.UTC(2024, 2, 31, 9, 0, 0),
    );
  });

  it('anchors later weeks on the first run start, not on a late run’s start', () => {
    const started = 1_000_000;
    const { host, clock } = newHost({ at: started });
    accept(host, 'alice', {
      type: 'start',
      string: stringOf({ every: 'week', start: 'hand' }),
    });
    agreeFrame(host);
    finish(host);
    clock.advance(10 * DAY_MS);
    accept(host, 'alice', { type: 'startNextRun' });
    agreeFrame(host);
    expect(host.state.runs?.[1]?.startedAt).toBe(started + 10 * DAY_MS);
    finish(host);
    expect(nextRunAtOf(host.state)).toBe(started + 14 * DAY_MS);
  });
});

describe('automatic start on the state host tick', () => {
  it('starts once the due instant arrives, not before and not while a hand cadence is set', () => {
    const { host, clock } = newHost();
    accept(host, 'alice', {
      type: 'start',
      string: stringOf({ every: 'week', start: 'auto', asker: 'rotate' }),
    });
    agreeFrame(host);
    finish(host);
    const due = 10_000 + 7 * DAY_MS;

    clock.advance(7 * DAY_MS - 1);
    expect(host.tick()).toEqual([]);
    expect(host.state.run).toBe(1);

    clock.advance(1);
    const events = host.tick();
    expect(events.map((entry) => entry.event.type)).toContain('sessionStarted');
    expect(host.state.run).toBe(2);
    expect(host.state.stopped).toBe(false);
    expect(host.state.runs?.map((record) => record.run)).toEqual([1, 2]);
    expect(host.state.runs?.[1]?.startedAt).toBe(due);
    expect(host.state.asker).toBe('bo');
    expect(host.tick()).toEqual([]);
  });

  it('waits the quiet period after a run that ended past its due instant', () => {
    const { host, clock } = newHost();
    accept(host, 'alice', {
      type: 'start',
      string: stringOf({ every: 'day', start: 'auto' }),
    });
    agreeFrame(host);
    clock.advance(2 * DAY_MS);
    finish(host);
    const ended = host.state.updatedAt;
    const quiet = 12 * 60 * 60 * 1000;
    expect(nextRunAtOf(host.state)).toBe(ended + quiet);
    expect(host.tick()).toEqual([]);
    clock.advance(quiet - 1);
    expect(host.tick()).toEqual([]);
    clock.advance(1);
    expect(host.tick().map((entry) => entry.event.type)).toContain('sessionStarted');
    expect(host.state.run).toBe(2);
    expect(host.state.runs?.[1]?.startedAt).toBe(ended + quiet);
  });

  it('does not start while the previous run is unfinished', () => {
    const { host, clock } = newHost();
    accept(host, 'alice', {
      type: 'start',
      string: stringOf({ every: 'day', start: 'auto' }),
    });
    agreeFrame(host);
    clock.advance(7 * DAY_MS);
    expect(host.tick()).toEqual([]);
    expect(host.state.run).toBe(1);
    expect(host.state.current).not.toBeNull();
  });

  it('does not start by itself when start is hand', () => {
    const { host, clock } = newHost();
    accept(host, 'alice', {
      type: 'start',
      string: stringOf({ every: 'day', start: 'hand' }),
    });
    agreeFrame(host);
    finish(host);
    clock.advance(30 * DAY_MS);
    expect(host.tick()).toEqual([]);
    expect(host.state.run).toBe(1);
    expect(host.state.stopped).toBe(true);
  });
});
