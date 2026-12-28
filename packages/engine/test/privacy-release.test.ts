/**
 * Private writing and release records (ADR 0035 D6/§3): an author-only artifact is never
 * released, a running step-end ballot cannot be opened early, a release opens later writes in
 * the same step, and one privacy predicate hides held and left-behind values from other
 * readers in the summary and exports.
 */
import { describe, expect, it } from 'vitest';

import {
  fixedClock,
  FlowHost,
  isVisibleTo,
  redactEventForViewer,
  redactStateForViewer,
  SessionHost,
  visibleOutputs,
  type Command,
  type LsStringPlan,
  type ManualClock,
  type SessionMember,
  type StructurePlan,
} from '../src/index.js';
import { agreeFrame, oneStep, type StepInputLike } from './fixtures.js';

const HOST: SessionMember = {
  peer: 'alice',
  name: 'Alice',
  capabilities: [
    'observe',
    'contribute',
    'organize',
    'facilitate',
    'design',
    'host:admit',
    'host:grant',
    'host:kick',
    'host:settings',
  ],
  agent: false,
  joinedAt: 0,
};

function step(
  id: string,
  artifacts: NonNullable<StepInputLike['artifacts']>,
  tempo?: StepInputLike['tempo'],
): StepInputLike {
  return {
    id,
    title: id,
    prompt: `Step ${id}`,
    grouping: { kind: 'all' },
    durationMs: 60_000,
    artifacts,
    visibility: 'all',
    ...(tempo !== undefined ? { tempo } : {}),
  };
}

function started(plan: StructurePlan): SessionHost {
  const host = new SessionHost({
    sessionId: `privacy-${plan.id}`,
    stateHost: 'alice',
    clock: fixedClock(10_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember(HOST);
  host.knock({ peer: 'bob', name: 'Bob' });
  accept(host, 'alice', { type: 'admit', peer: 'bob', capabilities: ['contribute'] });
  const string: LsStringPlan = {
    id: `${plan.id}-string`,
    title: plan.title,
    summary: plan.summary,
    invitation: plan.invitation,
    steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
    structures: [plan],
  };
  accept(host, 'alice', { type: 'start', string });
  agreeFrame(host);
  return host;
}

function accept(host: SessionHost, from: string, command: Command) {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} — ${result.detail}`);
  return result.events;
}

describe('author-only reveal and release rules', () => {
  it('refuses a release of a reveal-never artifact and keeps its value private', () => {
    const host = started(
      oneStep({
        id: 'never-fixture',
        steps: [
          step('solo', [
            {
              id: 'secret',
              kind: { kind: 'notes' },
              label: 'My secret',
              scope: 'participant',
              carry: 'own',
              held: true,
              reveal: 'never',
            },
          ]),
        ],
      }),
    );
    accept(host, 'bob', { type: 'postNote', artifactId: 'secret', text: 'private takeaway' });
    const refused = host.run('alice', { type: 'release', artifactId: 'secret' });
    expect(refused.accepted).toBe(false);
    if (!refused.accepted) expect(refused.reason).toBe('invalid');
    const value = host.state.outputs.find((output) => output.artifactId === 'secret');
    expect(value?.held).toBe(true);
    expect(isVisibleTo(host.state, value!, 'alice')).toBe(false);
    expect(isVisibleTo(host.state, value!, 'bob')).toBe(true);
  });

  it('refuses release of a step-end ballot while its step runs, then reveals it on advance', () => {
    const host = started(
      oneStep({
        id: 'ballot-fixture',
        steps: [
          step('vote', [
            {
              id: 'ideas',
              kind: { kind: 'notes' },
              label: 'Ideas',
              scope: 'participant',
              carry: 'own',
            },
            {
              id: 'dots',
              kind: { kind: 'votes', allocation: 2 },
              label: 'Dots',
              scope: 'participant',
              carry: 'none',
            },
          ]),
          step('next', [
            {
              id: 'ideas',
              kind: { kind: 'notes' },
              label: 'Ideas',
              scope: 'participant',
              carry: 'own',
            },
          ]),
        ],
      }),
    );
    const note = accept(host, 'bob', {
      type: 'postNote',
      artifactId: 'ideas',
      text: 'an idea',
    })[0];
    const noteArtifact = note?.event.type === 'artifactPosted' ? note.event.artifact : undefined;
    accept(host, 'bob', {
      type: 'vote',
      artifactId: 'dots',
      forOwner: 'bob',
      forId: 'ideas',
      ...(noteArtifact?.noteId !== undefined ? { noteFor: noteArtifact.noteId } : {}),
      side: 'yes',
    });
    const refused = host.run('alice', { type: 'release', artifactId: 'dots' });
    expect(refused.accepted).toBe(false);
    if (!refused.accepted) expect(refused.reason).toBe('invalid');
    expect(host.state.artifacts.find((value) => value.artifactId === 'dots')?.held).toBe(true);
    accept(host, 'alice', { type: 'advanceStep' });
    expect(host.state.outputs.find((value) => value.artifactId === 'dots')?.held).toBe(false);
  });

  it('lets a write after a release be visible, but keeps a zero-held release closed', () => {
    const plan = oneStep({
      id: 'release-fixture',
      steps: [
        step('solo', [
          {
            id: 'line',
            kind: { kind: 'notes' },
            label: 'My line',
            scope: 'participant',
            carry: 'own',
            held: true,
          },
        ]),
      ],
    });
    const host = started(plan);
    // A release with nothing held changes nothing: the next write is still held and needs a release.
    accept(host, 'alice', { type: 'release', artifactId: 'line' });
    accept(host, 'bob', { type: 'postNote', artifactId: 'line', text: 'first' });
    expect(host.state.artifacts.find((value) => value.artifactId === 'line')?.held).toBe(true);
    accept(host, 'alice', { type: 'release', artifactId: 'line' });
    // After a release that revealed a value, later writes in the step post unheld.
    accept(host, 'bob', { type: 'postNote', artifactId: 'line', text: 'second' });
    const lines = host.state.artifacts.filter((value) => value.artifactId === 'line');
    expect(lines.map((value) => value.text).sort()).toEqual(['first', 'second']);
    expect(lines.every((value) => value.held !== true)).toBe(true);
    expect(lines.every((value) => isVisibleTo(host.state, value, 'alice'))).toBe(true);
  });

  it('keeps a never artifact private through a carry and leaves it out of step-end reveal', () => {
    const host = started(
      oneStep({
        id: 'never-carry',
        steps: [
          step('first', [
            {
              id: 'secret',
              kind: { kind: 'notes' },
              label: 'My secret',
              scope: 'participant',
              carry: 'own',
              held: true,
              reveal: 'never',
            },
          ]),
          step('second', [
            {
              id: 'secret',
              kind: { kind: 'notes' },
              label: 'My secret',
              scope: 'participant',
              carry: 'own',
              held: true,
              reveal: 'never',
            },
          ]),
        ],
      }),
    );
    accept(host, 'bob', { type: 'postNote', artifactId: 'secret', text: 'still mine' });
    accept(host, 'alice', { type: 'advanceStep' });
    const carried = host.state.artifacts.find((value) => value.artifactId === 'secret');
    expect(carried?.text).toBe('still mine');
    expect(carried?.held).toBe(true);
    accept(host, 'alice', { type: 'finishStructure' });
    expect(host.state.outputs.find((value) => value.artifactId === 'secret')?.held).toBe(true);
  });
});

describe('the privacy helper', () => {
  it('hides another author’s held and carry-filtered values from outputs, state and events', () => {
    const host = started(
      oneStep({
        id: 'privacy-fixture',
        steps: [
          step('circle', [
            {
              id: 'journal',
              kind: { kind: 'notes', statuses: ['circled'], marker: 'author' },
              label: 'My journal',
              scope: 'participant',
              carry: 'own',
            },
          ]),
          step('share', [
            {
              id: 'journal',
              kind: { kind: 'notes' },
              label: 'My circled ideas',
              scope: 'participant',
              carry: 'own',
              carryStatus: ['circled'],
            },
          ]),
        ],
      }),
    );
    const postedEvents = accept(host, 'bob', {
      type: 'postNote',
      artifactId: 'journal',
      text: 'uncircled secret',
    });
    accept(host, 'alice', { type: 'advanceStep' });
    const value = host.state.outputs.find((output) => output.text === 'uncircled secret');
    if (value === undefined) throw new Error('the journal card is in the outputs');
    expect(isVisibleTo(host.state, value, 'bob')).toBe(true);
    expect(isVisibleTo(host.state, value, 'alice')).toBe(false);
    expect(visibleOutputs(host.state, 'alice').map((output) => output.text)).not.toContain(
      'uncircled secret',
    );
    const redacted = redactStateForViewer(host.state, 'alice');
    expect(JSON.stringify(redacted)).not.toContain('uncircled secret');
    const posted = postedEvents.find((entry) => entry.event.type === 'artifactPosted');
    if (posted === undefined) throw new Error('the post event is in the log');
    const event = redactEventForViewer(host.state, posted.event, 'alice');
    expect(event.type === 'artifactPosted' ? event.artifact.text : 'unexpected').toBe('');
    const own = redactEventForViewer(host.state, posted.event, 'bob');
    expect(own.type === 'artifactPosted' ? own.artifact.text : 'unexpected').toBe(
      'uncircled secret',
    );
  });

  it('does not apply a carry filter from a step the structure never reached', () => {
    const host = started(
      oneStep({
        id: 'early-finish-fixture',
        steps: [
          step('solo', [
            {
              id: 'journal',
              kind: { kind: 'notes', statuses: ['circled'], marker: 'author' },
              label: 'My journal',
              scope: 'participant',
              carry: 'own',
            },
          ]),
          step('share', [
            {
              id: 'journal',
              kind: { kind: 'notes' },
              label: 'My circled ideas',
              scope: 'participant',
              carry: 'own',
              carryStatus: ['circled'],
            },
          ]),
        ],
      }),
    );
    accept(host, 'bob', { type: 'postNote', artifactId: 'journal', text: 'kept for now' });
    accept(host, 'alice', { type: 'finishStructure' });
    const value = host.state.outputs.find((output) => output.text === 'kept for now');
    if (value === undefined) throw new Error('the journal card is in the outputs');
    expect(isVisibleTo(host.state, value, 'bob')).toBe(true);
    expect(isVisibleTo(host.state, value, 'alice')).toBe(true);
    expect(visibleOutputs(host.state, 'alice').map((output) => output.text)).toContain(
      'kept for now',
    );
  });
});

describe('per-step tempo and reveal gate', () => {
  function gateHost(plan: StructurePlan): { host: SessionHost; clock: ManualClock } {
    const clock = fixedClock(10_000);
    const host = new SessionHost({
      sessionId: `gate-${plan.id}`,
      stateHost: 'alice',
      clock,
      rateLimit: { burst: 1000, perSecond: 1000 },
    });
    host.addMember(HOST);
    host.knock({ peer: 'bob', name: 'Bob' });
    accept(host, 'alice', { type: 'admit', peer: 'bob', capabilities: ['contribute'] });
    host.knock({ peer: 'carol', name: 'Carol' });
    accept(host, 'alice', { type: 'admit', peer: 'carol', capabilities: ['contribute'] });
    const string: LsStringPlan = {
      id: `${plan.id}-string`,
      title: plan.title,
      summary: plan.summary,
      invitation: plan.invitation,
      steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
      structures: [plan],
    };
    accept(host, 'alice', { type: 'start', string });
    agreeFrame(host);
    return { host, clock };
  }

  const note = (held = false): NonNullable<StepInputLike['artifacts']>[number] => ({
    id: 'ideas',
    kind: { kind: 'notes' },
    label: 'Ideas',
    scope: 'participant',
    carry: 'none',
    ...(held ? { held: true, reveal: 'gate' as const } : {}),
  });

  it('closes at quorum and auto-advances in the same write command', () => {
    const plan = oneStep({
      id: 'gate-quorum',
      steps: [
        step('solo', [note()], {
          kind: 'async',
          gate: { quorum: 2, silence: 'abstain' },
        }),
        step('next', [note()]),
      ],
    });
    const { host } = gateHost(plan);
    expect(host.state.gate).toMatchObject({ stepId: 'solo', entry: 0, closed: null });
    expect(host.state.timer).toBeNull();
    const first = accept(host, 'bob', { type: 'postNote', artifactId: 'ideas', text: 'first' });
    expect(first.map((entry) => entry.event.type)).toEqual(['artifactPosted']);
    expect(host.state.gate?.closed).toBeNull();
    const second = accept(host, 'carol', {
      type: 'postNote',
      artifactId: 'ideas',
      text: 'second',
    });
    expect(second.map((entry) => entry.event.type)).toEqual([
      'artifactPosted',
      'gateClosed',
      'stepStarted',
    ]);
    expect(second[1]?.event).toEqual({
      type: 'gateClosed',
      stepId: 'solo',
      reason: 'quorum',
      abstained: ['alice'],
    });
    expect(host.state.current?.stepIndex).toBe(1);
    expect(host.state.gate).toBeNull();
  });

  it('keeps a closed gate on its step when hand is true, and closeGate does not advance', () => {
    const plan = oneStep({
      id: 'gate-hand',
      steps: [
        step('solo', [note()], { kind: 'async', gate: { quorum: 1, hand: true } }),
        step('next', [note()]),
      ],
    });
    const { host } = gateHost(plan);
    const events = accept(host, 'bob', { type: 'postNote', artifactId: 'ideas', text: 'done' });
    expect(events.map((entry) => entry.event.type)).toEqual(['artifactPosted', 'gateClosed']);
    expect(host.state.current?.stepIndex).toBe(0);
    expect(host.state.gate?.closed?.reason).toBe('quorum');
    const advanced = accept(host, 'alice', { type: 'advanceStep' });
    expect(advanced.map((entry) => entry.event.type)).toEqual(['stepStarted']);
    expect(host.state.current?.stepIndex).toBe(1);
    // A second fixture checks closeGate itself: it closes with reason hand and stays put.
    const second = oneStep({
      id: 'gate-close-hand',
      steps: [
        step('solo', [note()], { kind: 'async', gate: { hand: true } }),
        step('next', [note()]),
      ],
    });
    const { host: other } = gateHost(second);
    const closed = accept(other, 'alice', { type: 'closeGate' });
    expect(closed.map((entry) => entry.event.type)).toEqual(['gateClosed']);
    expect(other.state.gate?.closed?.reason).toBe('hand');
    expect(other.state.current?.stepIndex).toBe(0);
  });

  it('closes at the deadline through host.tick on the injected clock', () => {
    const plan = oneStep({
      id: 'gate-deadline',
      steps: [
        step('solo', [note()], { kind: 'async', gate: { afterMs: 60_000 } }),
        step('next', [note()]),
      ],
    });
    const { host, clock } = gateHost(plan);
    expect(host.state.gate?.deadlineAt).toBe(70_000);
    expect(host.tick()).toEqual([]);
    clock.advance(60_000);
    const events = host.tick();
    expect(events.map((entry) => entry.event.type)).toEqual(['gateClosed', 'stepStarted']);
    expect(events[0]?.event).toEqual({
      type: 'gateClosed',
      stepId: 'solo',
      reason: 'deadline',
      abstained: ['alice', 'bob', 'carol'],
    });
    expect(host.state.current?.stepIndex).toBe(1);
    expect(host.tick()).toEqual([]);
  });

  it('keeps a not-yet gate open past the deadline until a quorum contributes', () => {
    const plan = oneStep({
      id: 'gate-not-yet',
      steps: [
        step('solo', [note()], {
          kind: 'async',
          gate: { afterMs: 60_000, quorum: 2, silence: 'not-yet' },
        }),
        step('next', [note()]),
      ],
    });
    const { host, clock } = gateHost(plan);
    clock.advance(120_000);
    expect(host.tick()).toEqual([]);
    expect(host.state.gate?.closed).toBeNull();
    const first = accept(host, 'bob', { type: 'postNote', artifactId: 'ideas', text: 'one' });
    expect(first.map((entry) => entry.event.type)).toEqual(['artifactPosted']);
    expect(host.state.gate?.closed).toBeNull();
    const second = accept(host, 'carol', {
      type: 'postNote',
      artifactId: 'ideas',
      text: 'two',
    });
    expect(second.map((entry) => entry.event.type)).toEqual([
      'artifactPosted',
      'gateClosed',
      'stepStarted',
    ]);
    expect(second[1]?.event).toEqual({
      type: 'gateClosed',
      stepId: 'solo',
      reason: 'quorum',
      abstained: [],
    });
    expect(host.state.current?.stepIndex).toBe(1);
  });

  it('closes when every eligible member marked done', () => {
    const plan = oneStep({
      id: 'gate-all-done',
      steps: [
        step('solo', [note()], { kind: 'async', gate: { whenAllDone: true } }),
        step('next', [note()]),
      ],
    });
    const { host } = gateHost(plan);
    accept(host, 'bob', { type: 'markDone', done: true });
    accept(host, 'bob', { type: 'markDone', done: false });
    expect(host.state.gate?.done).toEqual([]);
    accept(host, 'bob', { type: 'markDone', done: true });
    const refused = host.run('bob', { type: 'markDone', done: true, stepId: 'stale' });
    expect(refused.accepted).toBe(false);
    if (!refused.accepted) expect(refused.reason).toBe('stale-step');
    accept(host, 'carol', { type: 'markDone', done: true });
    expect(host.state.gate?.closed).toBeNull();
    const last = accept(host, 'alice', { type: 'markDone', done: true });
    expect(last.map((entry) => entry.event.type)).toEqual([
      'doneMarked',
      'gateClosed',
      'stepStarted',
    ]);
    expect(last[1]?.event).toEqual({
      type: 'gateClosed',
      stepId: 'solo',
      reason: 'all-done',
      abstained: ['alice', 'bob', 'carol'],
    });
    expect(host.state.current?.stepIndex).toBe(1);
  });

  it('hides reveal-gate values from others until close, then releases them', () => {
    const plan = oneStep({
      id: 'gate-reveal',
      steps: [
        step('solo', [note(true)], { kind: 'async', gate: { hand: true } }),
        step('next', [note()]),
      ],
    });
    const { host } = gateHost(plan);
    accept(host, 'bob', { type: 'postNote', artifactId: 'ideas', text: 'secret idea' });
    const held = host.state.outputs.find((value) => value.text === 'secret idea');
    if (held === undefined) throw new Error('the held value is in the outputs');
    expect(held.held).toBe(true);
    expect(isVisibleTo(host.state, held, 'alice')).toBe(false);
    expect(isVisibleTo(host.state, held, 'bob')).toBe(true);
    const early = host.run('alice', { type: 'release', artifactId: 'ideas' });
    expect(early.accepted).toBe(false);
    if (!early.accepted) expect(early.reason).toBe('invalid');
    const events = accept(host, 'alice', { type: 'closeGate' });
    expect(events.map((entry) => entry.event.type)).toEqual(['gateClosed', 'released']);
    expect(events[1]?.event).toEqual({ type: 'released', stepId: 'solo', artifactId: 'ideas' });
    const revealed = host.state.outputs.find((value) => value.text === 'secret idea');
    expect(revealed?.held).toBe(false);
    expect(isVisibleTo(host.state, revealed!, 'alice')).toBe(true);
  });

  it('refuses writes to the step after its gate closed', () => {
    const plan = oneStep({
      id: 'gate-writes',
      steps: [
        step('solo', [note()], { kind: 'async', gate: { hand: true } }),
        step('next', [note()]),
      ],
    });
    const { host } = gateHost(plan);
    accept(host, 'bob', { type: 'postNote', artifactId: 'ideas', text: 'before' });
    accept(host, 'alice', { type: 'closeGate' });
    const refused = host.run('bob', {
      type: 'postNote',
      artifactId: 'ideas',
      text: 'after',
    });
    expect(refused.accepted).toBe(false);
    if (!refused.accepted) expect(refused.reason).toBe('gate-closed');
    const done = host.run('bob', { type: 'markDone', done: true });
    expect(done.accepted).toBe(false);
    if (!done.accepted) expect(done.reason).toBe('invalid');
  });

  it('advanceStep closes an open gate then advances in one command', () => {
    const plan = oneStep({
      id: 'gate-advance',
      steps: [
        step('solo', [note(true)], { kind: 'async', gate: { hand: true } }),
        step('next', [note()]),
      ],
    });
    const { host } = gateHost(plan);
    accept(host, 'bob', { type: 'postNote', artifactId: 'ideas', text: 'held line' });
    const events = accept(host, 'alice', { type: 'advanceStep' });
    expect(events.map((entry) => entry.event.type)).toEqual([
      'gateClosed',
      'released',
      'stepStarted',
    ]);
    expect(events[0]?.event).toEqual({
      type: 'gateClosed',
      stepId: 'solo',
      reason: 'hand',
      abstained: ['alice', 'carol'],
    });
    expect(host.state.current?.stepIndex).toBe(1);
    expect(host.state.gate).toBeNull();
  });

  it('treats a gate-reveal artifact on a sync step as step-end', () => {
    const plan = oneStep({
      id: 'gate-sync',
      steps: [step('solo', [note(true)]), step('next', [note()])],
    });
    const { host, clock } = gateHost(plan);
    expect(host.state.gate).toBeNull();
    accept(host, 'bob', { type: 'postNote', artifactId: 'ideas', text: 'sync secret' });
    const early = host.run('alice', { type: 'release', artifactId: 'ideas' });
    expect(early.accepted).toBe(false);
    if (!early.accepted) expect(early.reason).toBe('invalid');
    clock.advance(1_000);
    const events = accept(host, 'alice', { type: 'advanceStep' });
    expect(events.map((entry) => entry.event.type)).toEqual(['released', 'stepStarted']);
    expect(events[0]?.event).toEqual({ type: 'released', stepId: 'solo', artifactId: 'ideas' });
    const carried = host.state.outputs.find((value) => value.text === 'sync secret');
    expect(carried?.held).toBe(false);
  });

  it('broadcasts the events FlowHost.tick numbers', () => {
    const plan = oneStep({
      id: 'gate-flow-tick',
      steps: [
        step('solo', [note()], { kind: 'async', gate: { afterMs: 60_000 } }),
        step('next', [note()]),
      ],
    });
    const clock = fixedClock(10_000);
    const broadcasts: Array<Record<string, unknown>> = [];
    const flow = new FlowHost({
      sessionId: 'flow-gate',
      stateHost: 'alice',
      clock,
      transport: {
        send: () => undefined,
        broadcast: (body) => {
          broadcasts.push(body);
        },
      },
    });
    const string: LsStringPlan = {
      id: 'flow-gate-string',
      title: plan.title,
      summary: plan.summary,
      invitation: plan.invitation,
      steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
      structures: [plan],
    };
    expect(flow.run('alice', { type: 'start', string }).accepted).toBe(true);
    agreeFrame(flow);
    expect(flow.tick()).toEqual([]);
    clock.advance(60_000);
    const events = flow.tick();
    expect(events.map((entry) => entry.event.type)).toEqual(['gateClosed', 'stepStarted']);
    expect(flow.log.slice(-events.length)).toEqual(events);
    expect(broadcasts.at(-1)).toEqual({ type: 'flow-event', events });
    expect(flow.state.current?.stepIndex).toBe(1);
  });
});
