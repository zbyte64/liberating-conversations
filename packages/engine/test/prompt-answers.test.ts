/**
 * One-tap prompt answers (ADR 0056): one answer per person per prompt card, changeable and
 * withdrawable; the step card's scoped to the running step instance, a note's following the
 * note; counts shown to the room, never names.
 */
import { describe, expect, it } from 'vitest';

import {
  applyEvent,
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  HOST_CAPABILITIES,
  redactEventForViewer,
  redactForAgent,
  redactStateForViewer,
  SessionHost,
  type Command,
  type LsStringPlan,
  type SessionMember,
  type StructurePlan,
} from '../src/index.js';
import { agreeFrame, lookup, oneStep, ONE_TWO_FOUR_ALL } from './fixtures.js';

const HOST_SCOPES = [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES];

function member(peer: string, name: string, joinedAt: number, extra: Partial<SessionMember> = {}) {
  return {
    peer,
    name,
    capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
    agent: false,
    joinedAt,
    ...extra,
  } satisfies SessionMember;
}

function stringOf(plan: StructurePlan, entries = 1): LsStringPlan {
  return {
    id: `${plan.id}-string`,
    title: plan.title,
    summary: plan.summary,
    invitation: plan.invitation,
    steps: Array.from({ length: entries }, () => ({
      structureId: plan.id,
      run: 'full' as const,
      carryOver: [],
    })),
    structures: [plan],
  };
}

function openPlan(id = 'open-prompt', rounds = 1): StructurePlan {
  return oneStep({
    id,
    steps: [
      {
        id: 'talk',
        title: 'Talk',
        prompt: 'Say how you are.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        rounds,
        artifacts: [
          { id: 'notes', kind: { kind: 'notes' }, label: 'Notes', scope: 'participant' },
          { id: 'ideas', kind: { kind: 'list' }, label: 'Ideas', scope: 'participant' },
        ],
        visibility: 'all',
      },
      {
        id: 'more',
        title: 'More',
        prompt: 'Say more.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [],
        visibility: 'all',
      },
    ],
  });
}

function hostFor(plan: StructurePlan = openPlan(), entries = 1) {
  const clock = fixedClock(10_000);
  const host = new SessionHost({
    sessionId: 'prompt-answers',
    stateHost: 'alice',
    clock,
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember(member('alice', 'Alice', 0, { capabilities: [...HOST_SCOPES] }));
  host.addMember(member('bo', 'Bo', 1));
  host.addMember(member('cy', 'Cy', 2));
  host.addMember(member('bot', 'Bot', 3, { agent: true, capabilities: ['observe', 'contribute'] }));
  host.knock({ peer: 'plain', name: 'Plain' });
  host.run('alice', { type: 'admit', peer: 'plain', capabilities: [] });
  return {
    host,
    clock,
    start() {
      const result = host.run('alice', { type: 'start', string: stringOf(plan, entries) });
      agreeFrame(host);
      if (!result.accepted) throw new Error(`${result.reason}: ${result.detail}`);
    },
  };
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

/** Post one note card as `from` and return its id. */
function noteOf(host: SessionHost, from: string, text: string): string {
  accept(host, from, { type: 'postNote', artifactId: 'notes', text });
  const noteId = host.state.artifacts.find(
    (value) => value.owner === from && value.text === text,
  )?.noteId;
  if (noteId === undefined) throw new Error('the note is on the board');
  return noteId;
}

function countsOf(host: SessionHost, target: string) {
  return host.state.promptAnswers?.find((card) => card.target === target)?.counts;
}

describe('answerPrompt: answer, change and withdraw', () => {
  it('keeps one answer per peer per card, replaces it and withdraws with null', () => {
    const { host, start } = hostFor();
    start();
    const events = accept(host, 'bo', { type: 'answerPrompt', target: 'step', answer: 'agree' });
    expect(events[0]?.event).toMatchObject({
      type: 'promptAnswered',
      entry: 0,
      stepId: 'talk',
      round: 1,
      target: 'step',
      peer: 'bo',
      answer: 'agree',
      counts: { agree: 1, unsure: 0, disagree: 0, heart: 0 },
    });
    accept(host, 'cy', { type: 'answerPrompt', target: 'step', answer: 'agree' });
    expect(host.state.promptAnswers).toEqual([
      {
        entry: 0,
        stepId: 'talk',
        round: 1,
        target: 'step',
        counts: { agree: 2, unsure: 0, disagree: 0, heart: 0 },
        answers: { bo: 'agree', cy: 'agree' },
      },
    ]);

    // A new answer replaces the same person's old one.
    accept(host, 'bo', { type: 'answerPrompt', target: 'step', answer: 'unsure' });
    expect(host.state.promptAnswers?.[0]?.counts).toEqual({
      agree: 1,
      unsure: 1,
      disagree: 0,
      heart: 0,
    });
    expect(host.state.promptAnswers?.[0]?.answers).toEqual({ bo: 'unsure', cy: 'agree' });

    // Withdrawing removes the person and the last withdrawal removes the card.
    accept(host, 'bo', { type: 'answerPrompt', target: 'step', answer: null });
    expect(host.state.promptAnswers?.[0]?.counts).toEqual({
      agree: 1,
      unsure: 0,
      disagree: 0,
      heart: 0,
    });
    expect(host.state.promptAnswers?.[0]?.answers).toEqual({ cy: 'agree' });
    accept(host, 'cy', { type: 'answerPrompt', target: 'step', answer: null });
    expect(host.state.promptAnswers).toBeUndefined();

    // Repeating an answer or withdrawing none changes nothing and emits no event.
    expect(accept(host, 'bo', { type: 'answerPrompt', target: 'step', answer: null })).toEqual([]);
    accept(host, 'bo', { type: 'answerPrompt', target: 'step', answer: 'heart' });
    expect(accept(host, 'bo', { type: 'answerPrompt', target: 'step', answer: 'heart' })).toEqual(
      [],
    );
  });

  it('keeps targets apart and clears the step card when the step instance changes', () => {
    const { host, start } = hostFor(openPlan('rounds-prompt', 2));
    start();
    accept(host, 'bo', { type: 'answerPrompt', target: 'step', answer: 'agree' });
    expect(host.state.promptAnswers).toHaveLength(1);

    // The next round of the same step is a fresh instance; so is the next step.
    accept(host, 'alice', { type: 'advanceStep' });
    expect(host.state.promptAnswers).toBeUndefined();
    accept(host, 'bo', { type: 'answerPrompt', target: 'step', answer: 'disagree' });
    expect(host.state.promptAnswers?.[0]).toMatchObject({ round: 2, target: 'step' });
    accept(host, 'alice', { type: 'advanceStep' });
    expect(host.state.promptAnswers).toBeUndefined();
    accept(host, 'bo', { type: 'answerPrompt', target: 'step', answer: 'unsure' });
    expect(host.state.promptAnswers?.[0]).toMatchObject({ stepId: 'more', round: 1 });
  });

  it('keeps one card per note, whichever step it is answered in, across structures', () => {
    const { host, start } = hostFor(openPlan('note-prompt', 2), 2);
    start();
    const first = noteOf(host, 'bo', 'first idea');
    const second = noteOf(host, 'cy', 'second idea');
    accept(host, 'bo', { type: 'answerPrompt', target: 'step', answer: 'agree' });
    accept(host, 'cy', { type: 'answerPrompt', target: `note:${first}`, answer: 'heart' });
    accept(host, 'bo', { type: 'answerPrompt', target: `note:${second}`, answer: 'unsure' });
    expect(host.state.promptAnswers?.map((card) => card.target)).toEqual([
      'step',
      `note:${first}`,
      `note:${second}`,
    ]);

    // A new round, a new step, the summary and the next structure keep the note's card.
    accept(host, 'alice', { type: 'advanceStep' });
    expect(host.state.promptAnswers?.map((card) => card.target)).toEqual([
      `note:${first}`,
      `note:${second}`,
    ]);
    // Answering again in a later step changes the same card, not a new one.
    accept(host, 'alice', { type: 'answerPrompt', target: `note:${first}`, answer: 'heart' });
    expect(countsOf(host, `note:${first}`)).toEqual({
      agree: 0,
      unsure: 0,
      disagree: 0,
      heart: 2,
    });
    accept(host, 'alice', { type: 'advanceStep' });
    accept(host, 'cy', { type: 'answerPrompt', target: `note:${first}`, answer: 'agree' });
    expect(countsOf(host, `note:${first}`)).toEqual({
      agree: 1,
      unsure: 0,
      disagree: 0,
      heart: 1,
    });
    accept(host, 'alice', { type: 'finishStructure' });
    expect(countsOf(host, `note:${first}`)).toEqual({
      agree: 1,
      unsure: 0,
      disagree: 0,
      heart: 1,
    });
    accept(host, 'alice', { type: 'nextStructure' });
    expect(host.state.promptAnswers?.map((card) => card.target)).toEqual([
      `note:${first}`,
      `note:${second}`,
    ]);
  });

  it('keeps a value’s card for its structure entry and follows its owner’s new socket', () => {
    const { host, start } = hostFor(openPlan('value-prompt'), 2);
    start();
    accept(host, 'bo', { type: 'postNote', artifactId: 'ideas', text: 'one line' });
    accept(host, 'cy', { type: 'answerPrompt', target: 'note:ideas@bo', answer: 'agree' });
    accept(host, 'alice', { type: 'advanceStep' });
    accept(host, 'alice', { type: 'answerPrompt', target: 'note:ideas@bo', answer: 'agree' });
    expect(countsOf(host, 'note:ideas@bo')).toEqual({
      agree: 2,
      unsure: 0,
      disagree: 0,
      heart: 0,
    });
    // One entry of a list is its own card, kept apart from the value as a whole.
    accept(host, 'cy', { type: 'answerPrompt', target: 'note:ideas@bo#0', answer: 'heart' });
    expect(
      refused(host, 'cy', { type: 'answerPrompt', target: 'note:ideas@bo#1', answer: 'heart' }),
    ).toBe('unknown-note');
    host.rekey('bo', 'bo2');
    expect(host.state.promptAnswers?.map((card) => card.target)).toEqual([
      'note:ideas@bo2',
      'note:ideas@bo2#0',
    ]);
    accept(host, 'alice', { type: 'finishStructure' });
    expect(host.state.promptAnswers).toHaveLength(2);
    // The next entry's `ideas` is another value: the card ends with its entry.
    accept(host, 'alice', { type: 'nextStructure' });
    expect(host.state.promptAnswers).toBeUndefined();
  });

  it('refuses answers outside a running step and bad targets or answers', () => {
    const { host, start } = hostFor();
    expect(refused(host, 'bo', { type: 'answerPrompt', target: 'step', answer: 'agree' })).toBe(
      'no-session',
    );
    start();
    expect(refused(host, 'bo', { type: 'answerPrompt', target: '', answer: 'agree' })).toBe(
      'invalid',
    );
    expect(
      refused(host, 'bo', {
        type: 'answerPrompt',
        target: `note:${'x'.repeat(160)}`,
        answer: 'agree',
      }),
    ).toBe('invalid');
    expect(refused(host, 'bo', { type: 'answerPrompt', target: 'note:', answer: 'agree' })).toBe(
      'invalid',
    );
    // Zone cards are gone: a reaction names one card.
    expect(
      refused(host, 'bo', { type: 'answerPrompt', target: 'zone:round-1', answer: 'agree' }),
    ).toBe('invalid');
    expect(
      refused(host, 'bo', { type: 'answerPrompt', target: 'note:n404', answer: 'agree' }),
    ).toBe('unknown-note');
    expect(
      refused(host, 'bo', { type: 'answerPrompt', target: 'note:ideas@cy', answer: 'agree' }),
    ).toBe('unknown-note');
    expect(
      refused(host, 'bo', {
        type: 'answerPrompt',
        target: 'elsewhere',
        answer: 'agree',
      }),
    ).toBe('invalid');
    expect(
      refused(host, 'bo', {
        type: 'answerPrompt',
        target: 'step',
        answer: 'maybe' as never,
      }),
    ).toBe('invalid');
    accept(host, 'alice', { type: 'finishStructure' });
    expect(refused(host, 'bo', { type: 'answerPrompt', target: 'step', answer: 'agree' })).toBe(
      'invalid',
    );
  });

  it('admits any contributor, refuses a member without contribute and an excluded agent', () => {
    const { host, start } = hostFor();
    start();
    expect(refused(host, 'plain', { type: 'answerPrompt', target: 'step', answer: 'agree' })).toBe(
      'missing-capability',
    );
    accept(host, 'bot', { type: 'answerPrompt', target: 'step', answer: 'heart' });
    expect(host.state.promptAnswers?.[0]?.answers).toEqual({ bot: 'heart' });

    const excluded = hostFor(
      oneStep({
        id: 'excluded-prompt',
        steps: [
          {
            id: 'private',
            title: 'Private',
            prompt: 'Only people answer.',
            grouping: { kind: 'all' },
            durationMs: 60_000,
            artifacts: [],
            visibility: 'agents-excluded',
          },
        ],
      }),
    );
    excluded.start();
    expect(
      refused(excluded.host, 'bot', { type: 'answerPrompt', target: 'step', answer: 'agree' }),
    ).toBe('agents-excluded');
    accept(excluded.host, 'bo', { type: 'answerPrompt', target: 'step', answer: 'agree' });
  });

  it('scopes a cohort span answer to the sender’s open node', () => {
    const base = lookup(ONE_TWO_FOUR_ALL);
    if (!base) throw new Error('1-2-4-all missing');
    const gate = { whenAllDone: true, silence: 'abstain' as const };
    const plan: StructurePlan = {
      ...base,
      steps: base.steps.map((step) =>
        step.id === 'solo' || step.id === 'pairs'
          ? { ...step, tempo: { kind: 'cohort', gate } }
          : step,
      ),
    };
    const clock = fixedClock(10_000);
    const host = new SessionHost({
      sessionId: 'prompt-cohort',
      stateHost: 'alice',
      clock,
      rateLimit: { burst: 1000, perSecond: 1000 },
    });
    host.addMember(member('alice', 'Alice', 0, { capabilities: [...HOST_SCOPES] }));
    host.addMember(member('bo', 'Bo', 1));
    const started = host.run('alice', { type: 'start', string: stringOf(plan) });
    agreeFrame(host);
    if (!started.accepted) throw new Error(started.detail);
    accept(host, 'alice', { type: 'answerPrompt', target: 'step', answer: 'agree' });
    accept(host, 'bo', { type: 'answerPrompt', target: 'step', answer: 'disagree' });
    const cards = host.state.promptAnswers ?? [];
    expect(cards).toHaveLength(2);
    expect(cards[0]?.nodeId).toBeDefined();
    expect(cards[1]?.nodeId).toBeDefined();
    expect(cards[0]?.nodeId).not.toBe(cards[1]?.nodeId);
    expect(cards[0]?.counts).toEqual({ agree: 1, unsure: 0, disagree: 0, heart: 0 });
    expect(cards[1]?.counts).toEqual({ agree: 0, unsure: 0, disagree: 1, heart: 0 });
  });
});

describe('answerPrompt by relay (ADR 0062)', () => {
  it('counts a relayed answer as the member’s own and keeps the relayer out of other viewers’ copies', () => {
    const { host, start } = hostFor();
    host.addMember(
      member('steward', 'Steward', 4, {
        agent: true,
        capabilities: ['observe', 'contribute', 'relay'],
      }),
    );
    start();
    expect(
      refused(host, 'bot', {
        type: 'answerPrompt',
        target: 'step',
        answer: 'agree',
        relayFor: 'bo',
      }),
    ).toBe('missing-capability');
    const events = accept(host, 'steward', {
      type: 'answerPrompt',
      target: 'step',
      answer: 'unsure',
      relayFor: 'bo',
    });
    const event = events[0]?.event;
    expect(event).toMatchObject({ type: 'promptAnswered', peer: 'bo', relayedBy: 'steward' });
    expect(host.state.promptAnswers?.[0]?.answers).toEqual({ bo: 'unsure' });
    if (event === undefined) throw new Error('an answer event');
    expect(redactEventForViewer(host.state, event, 'cy')).not.toHaveProperty('relayedBy');
    expect(redactEventForViewer(host.state, event, 'steward')).not.toHaveProperty('relayedBy');
    expect(redactEventForViewer(host.state, event, 'bo')).toMatchObject({ relayedBy: 'steward' });
  });
});

describe('answerPrompt privacy: counts, not names', () => {
  it('keeps counts in redacted state and events and only the viewer’s own answer', () => {
    const { host, start } = hostFor();
    start();
    accept(host, 'bo', { type: 'answerPrompt', target: 'step', answer: 'agree' });
    const cySequenced = accept(host, 'cy', {
      type: 'answerPrompt',
      target: 'step',
      answer: 'heart',
    })[0];
    if (!cySequenced || cySequenced.event.type !== 'promptAnswered') {
      throw new Error('no cy event');
    }
    const cyEvent = cySequenced.event;
    accept(host, 'bot', { type: 'answerPrompt', target: 'step', answer: 'disagree' });

    // The full room state carries who answered; the room's view derives only counts and mine.
    expect(host.state.promptAnswers?.[0]?.counts).toEqual({
      agree: 1,
      unsure: 0,
      disagree: 1,
      heart: 1,
    });

    const forAlice = redactStateForViewer(host.state, 'alice');
    expect(forAlice.promptAnswers?.[0]?.counts).toEqual({
      agree: 1,
      unsure: 0,
      disagree: 1,
      heart: 1,
    });
    expect(forAlice.promptAnswers?.[0]?.answers).toEqual({});
    expect(JSON.stringify(forAlice.promptAnswers)).not.toMatch(/bo|cy|bot/);

    const forBo = redactStateForViewer(host.state, 'bo');
    expect(forBo.promptAnswers?.[0]?.answers).toEqual({ bo: 'agree' });
    expect(JSON.stringify(forBo.promptAnswers)).not.toContain('cy');

    const forAnyone = redactStateForViewer(host.state, null);
    expect(forAnyone.promptAnswers?.[0]?.counts).toEqual({
      agree: 1,
      unsure: 0,
      disagree: 1,
      heart: 1,
    });
    expect(forAnyone.promptAnswers?.[0]?.answers).toEqual({});

    const forBot = redactForAgent(host.state, 'bot');
    expect(forBot.promptAnswers?.[0]?.counts).toEqual({
      agree: 1,
      unsure: 0,
      disagree: 1,
      heart: 1,
    });
    expect(forBot.promptAnswers?.[0]?.answers).toEqual({ bot: 'disagree' });
    expect(JSON.stringify(forBot.promptAnswers)).not.toContain('"bo"');

    const otherView = redactEventForViewer(host.state, cyEvent, 'bo');
    expect(otherView).toMatchObject({
      type: 'promptAnswered',
      peer: '',
      answer: null,
      counts: { agree: 1, unsure: 0, disagree: 0, heart: 1 },
    });
    expect(otherView.type).toBe('promptAnswered');
    expect(redactEventForViewer(host.state, cyEvent, 'cy')).toEqual(cyEvent);
    expect(redactEventForViewer(host.state, cyEvent, null)).toMatchObject({
      peer: '',
      answer: null,
    });

    // Replaying a redacted event keeps the viewer's counts and never adds a name.
    const replayed = applyEvent(forAlice, otherView, 11_000);
    expect(replayed.promptAnswers?.[0]?.counts).toEqual({
      agree: 1,
      unsure: 0,
      disagree: 0,
      heart: 1,
    });
    expect(replayed.promptAnswers?.[0]?.answers).toEqual({});
  });

  it('carries a person’s answer across a rejoin and drops it when they leave', () => {
    const { host, start } = hostFor();
    start();
    accept(host, 'bo', { type: 'answerPrompt', target: 'step', answer: 'agree' });
    accept(host, 'cy', { type: 'answerPrompt', target: 'step', answer: 'heart' });

    const rekeyed = host.rekey('bo', 'bo2');
    if (!rekeyed) throw new Error('no rekey event');
    expect(host.state.promptAnswers?.[0]?.answers).toEqual({ bo2: 'agree', cy: 'heart' });
    expect(host.state.promptAnswers?.[0]?.counts).toEqual({
      agree: 1,
      unsure: 0,
      disagree: 0,
      heart: 1,
    });

    accept(host, 'alice', { type: 'kick', peer: 'cy' });
    expect(host.state.promptAnswers?.[0]?.answers).toEqual({ bo2: 'agree' });
    expect(host.state.promptAnswers?.[0]?.counts).toEqual({
      agree: 1,
      unsure: 0,
      disagree: 0,
      heart: 0,
    });
  });
});
