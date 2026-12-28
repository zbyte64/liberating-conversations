/**
 * The frame step (ADR 0058): every session opens with the room agreeing its plan and decision
 * rule before entry 0 starts. Tests cover the room-agreement rule, amendments, relayed answers,
 * carried lazy-consent offers, frame-rule changes, cadence prefill and the async frame gate.
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_MEMBER_CAPABILITIES,
  evaluateGate,
  fixedClock,
  FRAME_STEP_ID,
  frameAnswerNames,
  frameLines,
  frameTallyOf,
  HOST_CAPABILITIES,
  lazyConsentOfferOf,
  lazyConsentRuleOf,
  SessionHost,
  type Command,
  type Ledger,
  type LsStringPlan,
  type SessionMember,
  type StructurePlan,
} from '../src/index.js';
import {
  agreeFrame,
  FIFTEEN_PERCENT_SOLUTIONS,
  lookup,
  ONE_TWO_FOUR_ALL,
  oneStep,
  startOf,
} from './fixtures.js';

const HOST_SCOPES = [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES];

const LEDGER_RULE = 'We adopt lazy consent for async consent steps at their deadline.';

function ledgerWith(text: string): Ledger {
  return {
    format: 'libcon.ledger',
    version: '0.1',
    roomId: 'frame-room',
    exportedAt: 10_000,
    boards: [
      {
        id: 'decisions',
        label: 'Decisions',
        entries: [
          {
            text,
            by: { name: 'Ada', peer: 'ada' },
            at: 10_000,
            rule: 'lazy-consent',
          },
        ],
      },
    ],
    commitments: [],
  };
}

function room(
  options: {
    readonly ledger?: Ledger;
    readonly agent?: boolean;
    readonly relay?: boolean;
  } = {},
): SessionHost {
  const host = new SessionHost({
    sessionId: 'frame-room',
    stateHost: 'host',
    clock: fixedClock(10_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  const member = (
    peer: string,
    name: string,
    extra: Partial<SessionMember> = {},
  ): SessionMember => ({
    peer,
    name,
    capabilities: HOST_SCOPES,
    agent: false,
    joinedAt: 0,
    ...extra,
  });
  host.addMember(member('host', 'Host'));
  for (const [peer, name] of [
    ['ada', 'Ada'],
    ['bo', 'Bo'],
  ] as const) {
    host.knock({ peer, name });
    const admitted = host.run('host', { type: 'admit', peer });
    if (!admitted.accepted) throw new Error(`${peer}: ${admitted.reason}`);
  }
  if (options.agent === true || options.relay === true) {
    host.knock({ peer: 'claude', name: 'Claude', agent: true });
    const admitted = host.run('host', {
      type: 'admit',
      peer: 'claude',
      capabilities: [...DEFAULT_MEMBER_CAPABILITIES, ...(options.relay === true ? ['relay'] : [])],
    });
    if (!admitted.accepted) throw new Error(`claude: ${admitted.reason}`);
  }
  if (options.ledger !== undefined) {
    host.run('host', { type: 'start', string: stringOf(), ledger: options.ledger });
  } else {
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
  }
  return host;
}

function stringOf(
  options: { readonly cadence?: boolean; readonly plan?: StructurePlan } = {},
): LsStringPlan {
  const plan = options.plan ?? (lookup(ONE_TWO_FOUR_ALL) as StructurePlan);
  return {
    id: 'frame-string',
    title: 'Frame fixture',
    summary: plan.summary,
    invitation: plan.invitation,
    ...(options.cadence === true
      ? { cadence: { every: 'week' as const, start: 'hand' as const } }
      : {}),
    steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
    structures: [plan],
  };
}

function must(host: SessionHost, from: string, command: Command): void {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} ${result.detail}`);
}

function refusal(host: SessionHost, from: string, command: Command): string {
  const result = host.run(from, command);
  return result.accepted ? 'accepted' : result.reason;
}

describe('the frame step at session start (ADR 0058)', () => {
  it('opens the frame on start and begins entry 0 only when every eligible human agrees', () => {
    const host = room({ agent: true });
    expect(host.state.current).toBeNull();
    expect(host.state.frame).toMatchObject({ status: 'open', version: 1, tempo: 'sync' });
    expect(host.state.stringIndex).toBe(0);
    expect(frameTallyOf(host.state).status).toBe('unanswered');

    // Silence and a single answer never agree; the agent is not eligible.
    must(host, 'host', { type: 'answerFrame', option: 'agree' });
    expect(host.state.current).toBeNull();
    expect(frameTallyOf(host.state).status).toBe('waiting');
    expect(refusal(host, 'claude', { type: 'answerFrame', option: 'agree' })).toBe('invalid');
    // Facilitator controls cannot skip the frame.
    expect(refusal(host, 'host', { type: 'advanceStep' })).toBe('invalid');
    expect(refusal(host, 'host', { type: 'finishStructure' })).toBe('invalid');
    expect(refusal(host, 'host', { type: 'startTimer' })).toBe('no-session');

    must(host, 'ada', { type: 'answerFrame', option: 'agree' });
    expect(host.state.current).toBeNull();
    const last = host.run('bo', { type: 'answerFrame', option: 'agree' });
    expect(last.accepted).toBe(true);
    expect(host.state.frame?.status).toBe('agreed');
    expect(host.state.frame?.agreedBy).toEqual(['host', 'ada', 'bo']);
    expect(host.state.current).toEqual({ structureId: ONE_TWO_FOUR_ALL, stepIndex: 0 });
    if (last.accepted) {
      expect(last.events.map((entry) => entry.event.type)).toEqual([
        'frameAnswered',
        'frameAgreed',
        'stepStarted',
      ]);
    }
    // The frame stays on state for the session; its answers and rule are in the export trail.
    expect(frameLines(host.state).join('\n')).toContain('Agreed by the room');
    expect(frameLines(host.state).join('\n')).toContain('Decision rule');
  });

  it('object and not-yet block, and an amendment clears every answer', () => {
    const host = room();
    must(host, 'host', { type: 'answerFrame', option: 'agree' });
    must(host, 'ada', { type: 'answerFrame', option: 'not-yet' });
    must(host, 'bo', { type: 'answerFrame', option: 'object' });
    expect(frameTallyOf(host.state).status).toBe('objected');
    expect(frameAnswerNames(host.state).objects).toEqual(['Bo']);
    expect(frameAnswerNames(host.state).notYet).toEqual(['Ada']);

    // The proposer amends with a new string proposal during the frame: a new version clears
    // every answer and keeps the frame open.
    must(host, 'host', {
      type: 'proposeString',
      string: stringOf({ plan: lookup(FIFTEEN_PERCENT_SOLUTIONS) }),
    });
    must(host, 'host', {
      type: 'acceptProposal',
      proposalId: host.state.proposals[0]?.id ?? '',
    });
    expect(host.state.frame).toMatchObject({ version: 2, status: 'open', answers: [] });
    expect(host.state.string.steps[0]?.structureId).toBe(FIFTEEN_PERCENT_SOLUTIONS);
    expect(frameTallyOf(host.state).status).toBe('unanswered');

    // A lazy-consent clause amendment also clears answers and versions the frame.
    must(host, 'host', {
      type: 'setFrameRule',
      rule: 'lazy-consent',
      text: 'Silence at an async deadline counts',
      scope: 'async gates',
    });
    expect(host.state.frame).toMatchObject({
      version: 3,
      status: 'open',
      answers: [],
      lazyConsent: { text: 'Silence at an async deadline counts', scope: 'async gates' },
    });
    agreeFrame(host);
    expect(host.state.current?.stepIndex).toBe(0);
  });

  it('relays a member’s own answer, records relayedBy, and refuses an agent target or missing relay', () => {
    const host = room({ relay: true });
    // Relay needs the relay capability: Ada does not hold it.
    expect(refusal(host, 'ada', { type: 'answerFrame', option: 'agree', relayFor: 'host' })).toBe(
      'missing-capability',
    );
    // An agent can relay a person's own answer from their channel…
    const relayed = host.run('claude', {
      type: 'answerFrame',
      option: 'agree',
      relayFor: 'ada',
    });
    expect(relayed.accepted).toBe(true);
    if (relayed.accepted) {
      expect(relayed.events[0]?.event).toMatchObject({
        type: 'frameAnswered',
        peer: 'ada',
        option: 'agree',
        relayedBy: 'claude',
      });
    }
    expect(host.state.frame?.answers.find((answer) => answer.peer === 'ada')).toMatchObject({
      option: 'agree',
      relayedBy: 'claude',
    });
    // …but never for itself or for another agent.
    expect(refusal(host, 'claude', { type: 'answerFrame', option: 'agree' })).toBe('invalid');
    expect(
      refusal(host, 'host', { type: 'answerFrame', option: 'agree', relayFor: 'claude' }),
    ).toBe('invalid');
    expect(
      host.run('claude', { type: 'answerFrame', option: 'agree', relayFor: 'claude' }).accepted,
    ).toBe(false);
    expect(frameLines(host.state).join('\n')).toContain('Ada (relayed by Claude)');
  });

  it('keeps an objection blocking after its author is removed, and starts with one person or never with agents only', () => {
    const host = room();
    must(host, 'host', { type: 'answerFrame', option: 'agree' });
    must(host, 'ada', { type: 'answerFrame', option: 'agree' });
    must(host, 'bo', { type: 'answerFrame', option: 'object' });
    must(host, 'host', { type: 'kick', peer: 'bo' });
    expect(frameTallyOf(host.state).status).toBe('objected');
    expect(host.state.current).toBeNull();

    const single = new SessionHost({
      sessionId: 'frame-one',
      stateHost: 'solo',
      clock: fixedClock(1_000),
    });
    single.addMember({
      peer: 'solo',
      name: 'Solo',
      capabilities: HOST_SCOPES,
      agent: false,
      joinedAt: 0,
    });
    must(single, 'solo', startOf(ONE_TWO_FOUR_ALL));
    must(single, 'solo', { type: 'answerFrame', option: 'agree' });
    expect(single.state.current?.stepIndex).toBe(0);

    const agentsOnly = new SessionHost({
      sessionId: 'frame-agents',
      stateHost: 'bot',
      clock: fixedClock(1_000),
    });
    agentsOnly.addMember({
      peer: 'bot',
      name: 'Bot',
      capabilities: HOST_SCOPES,
      agent: true,
      joinedAt: 0,
    });
    must(agentsOnly, 'bot', startOf(ONE_TWO_FOUR_ALL));
    expect(refusal(agentsOnly, 'bot', { type: 'answerFrame', option: 'agree' })).toBe('invalid');
    expect(agentsOnly.state.current).toBeNull();
    expect(frameTallyOf(agentsOnly.state).eligible).toEqual([]);
  });

  it('offers a carried ledger rule without activating it until this frame includes the clause', () => {
    const offered = room({ ledger: ledgerWith(LEDGER_RULE) });
    expect(lazyConsentOfferOf(offered.state)?.text).toBe(LEDGER_RULE);
    expect(lazyConsentRuleOf(offered.state)).toBeUndefined();
    agreeFrame(offered);
    // Agreeing the frame without the clause leaves the carried rule inactive for this session.
    expect(lazyConsentRuleOf(offered.state)).toBeUndefined();

    const included = room({ ledger: ledgerWith(LEDGER_RULE) });
    must(included, 'host', {
      type: 'setFrameRule',
      rule: 'lazy-consent',
      text: LEDGER_RULE,
    });
    expect(lazyConsentRuleOf(included.state)).toBeUndefined();
    agreeFrame(included);
    expect(lazyConsentRuleOf(included.state)?.text).toBe(LEDGER_RULE);
  });

  it('applies dropping the lazy-consent clause at once and needs consent to widen it again', () => {
    const host = room({ ledger: ledgerWith(LEDGER_RULE) });
    must(host, 'host', {
      type: 'setFrameRule',
      rule: 'lazy-consent',
      text: LEDGER_RULE,
    });
    agreeFrame(host);
    expect(lazyConsentRuleOf(host.state)?.text).toBe(LEDGER_RULE);

    // Dropping (narrowing) applies immediately on any member's request, without consent.
    const dropped = host.run('ada', {
      type: 'proposeProcessChange',
      kind: 'frame-rule',
      rule: null,
    });
    expect(dropped.accepted).toBe(true);
    expect(host.state.frame?.lazyConsent).toBeUndefined();
    expect(lazyConsentRuleOf(host.state)).toBeUndefined();
    const dropChange = host.state.processChanges?.at(-1);
    expect(dropChange).toMatchObject({
      kind: 'frame-rule',
      status: 'applied',
      appliedBy: 'protects-members',
    });
    if (dropped.accepted) {
      expect(dropped.events.map((entry) => entry.event.type)).toEqual([
        'processProposed',
        'processApplied',
        'frameRuleSet',
      ]);
    }

    // Adding or widening it waits for every eligible human.
    const add = host.run('ada', {
      type: 'proposeProcessChange',
      kind: 'frame-rule',
      rule: 'lazy-consent',
      text: LEDGER_RULE,
    });
    expect(add.accepted).toBe(true);
    const changeId = host.state.processChanges?.at(-1)?.id ?? '';
    expect(host.state.frame?.lazyConsent).toBeUndefined();
    must(host, 'host', { type: 'answerProcessChange', changeId, option: 'agree' });
    expect(host.state.frame?.lazyConsent).toBeUndefined();
    must(host, 'ada', { type: 'answerProcessChange', changeId, option: 'agree' });
    expect(host.state.frame?.lazyConsent).toBeUndefined();
    must(host, 'bo', { type: 'answerProcessChange', changeId, option: 'agree' });
    expect(host.state.frame?.lazyConsent).toEqual({ text: LEDGER_RULE });
    expect(lazyConsentRuleOf(host.state)?.text).toBe(LEDGER_RULE);
  });

  it('prefills a cadence run with the previous frame and its clause, for the diff and one tap', () => {
    const clock = fixedClock(10_000);
    const host = new SessionHost({
      sessionId: 'frame-cadence',
      stateHost: 'host',
      clock,
      rateLimit: { burst: 1000, perSecond: 1000 },
    });
    host.addMember({
      peer: 'host',
      name: 'Host',
      capabilities: HOST_SCOPES,
      agent: false,
      joinedAt: 0,
    });
    must(host, 'host', { type: 'start', string: stringOf({ cadence: true }) });
    must(host, 'host', {
      type: 'setFrameRule',
      rule: 'lazy-consent',
      text: 'Silence at an async deadline counts',
    });
    agreeFrame(host);
    must(host, 'host', { type: 'finishStructure' });
    expect(host.state.stopped).toBe(true);

    must(host, 'host', { type: 'startNextRun' });
    expect(host.state.frame).toMatchObject({
      status: 'open',
      version: 1,
      lazyConsent: { text: 'Silence at an async deadline counts' },
    });
    expect(host.state.frame?.previous?.string.title).toBe('Frame fixture');
    expect(host.state.frame?.previous?.lazyConsent?.text).toBe(
      'Silence at an async deadline counts',
    );
    expect(host.state.current).toBeNull();
    // One-tap "Same as last time": every eligible human agrees the prefilled frame.
    agreeFrame(host);
    expect(host.state.current?.stepIndex).toBe(0);
  });

  it('runs the frame as an async gate with silence not-yet, so a steward can nudge it once', () => {
    const asyncPlan = oneStep({
      id: 'async-one',
      steps: [
        {
          id: 'wait',
          title: 'Wait',
          prompt: 'Wait for everyone.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          tempo: { kind: 'async', gate: { hand: true, silence: 'not-yet' } },
          artifacts: [],
          visibility: 'all',
        },
      ],
    });
    const clock = fixedClock(10_000);
    const host = new SessionHost({
      sessionId: 'frame-async',
      stateHost: 'host',
      clock,
      rateLimit: { burst: 1000, perSecond: 1000 },
    });
    for (const [peer, name] of [
      ['host', 'Host'],
      ['ada', 'Ada'],
    ] as const) {
      host.addMember({
        peer,
        name,
        capabilities: HOST_SCOPES,
        agent: false,
        joinedAt: 0,
      });
    }
    must(host, 'host', { type: 'start', string: stringOf({ plan: asyncPlan }) });
    expect(host.state.frame?.tempo).toBe('async');
    expect(host.state.gate).toMatchObject({ stepId: FRAME_STEP_ID, closed: null });
    expect(evaluateGate(host.state, clock.now())).toBeNull();
    clock.advance(24 * 60 * 60 * 1000);
    expect(host.tick()).toEqual([]);
    expect(host.state.gate?.closed).toBeNull();

    // The steward's one nudge applies to the frame gate; a second is refused.
    expect(host.run('host', { type: 'closeGate' }).accepted).toBe(false);
    expect(host.run('ada', { type: 'markDone', done: true }).accepted).toBe(false);
    expect(host.run('host', { type: 'recordReach', peer: 'ada', kind: 'nudge' }).accepted).toBe(
      true,
    );
    expect(refusal(host, 'host', { type: 'recordReach', peer: 'ada', kind: 'nudge' })).toBe(
      'already-nudged',
    );
    agreeFrame(host);
    expect(host.state.current).toEqual({ structureId: 'async-one', stepIndex: 0 });
    // The step's own async gate opens when entry 0 starts; the frame gate is closed/left.
    expect(host.state.gate?.stepId).toBe('wait');
  });

  it('treats a cohort-opening string as an async frame gate too', () => {
    const cohortPlan = oneStep({
      id: 'cohort-one',
      steps: [
        {
          id: 'one',
          title: 'One',
          prompt: 'One.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          tempo: { kind: 'cohort', gate: { hand: true, silence: 'not-yet' } },
          artifacts: [],
          visibility: 'all',
        },
      ],
    });
    const host = new SessionHost({
      sessionId: 'frame-cohort',
      stateHost: 'host',
      clock: fixedClock(1_000),
    });
    host.addMember({
      peer: 'host',
      name: 'Host',
      capabilities: HOST_SCOPES,
      agent: false,
      joinedAt: 0,
    });
    must(host, 'host', { type: 'start', string: stringOf({ plan: cohortPlan }) });
    expect(host.state.frame?.tempo).toBe('async');
    expect(host.state.gate?.stepId).toBe(FRAME_STEP_ID);
  });
});
