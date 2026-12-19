/**
 * Private writing and release records (ADR 0035 D6/§3): an author-only artifact is never
 * released, a running step-end ballot cannot be opened early, a release opens later writes in
 * the same step, and one privacy predicate hides held and left-behind values from other
 * readers in the summary and exports.
 */
import { describe, expect, it } from 'vitest';

import {
  fixedClock,
  isVisibleTo,
  redactEventForViewer,
  redactStateForViewer,
  SessionHost,
  visibleOutputs,
  type Command,
  type LsStringPlan,
  type SessionMember,
  type StructurePlan,
} from '../src/index.js';
import { oneStep, type StepInputLike } from './fixtures.js';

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

function step(id: string, artifacts: NonNullable<StepInputLike['artifacts']>): StepInputLike {
  return {
    id,
    title: id,
    prompt: `Step ${id}`,
    grouping: { kind: 'all' },
    durationMs: 60_000,
    artifacts,
    visibility: 'all',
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
