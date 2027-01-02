/**
 * Agent assemblies in the shared flow layer (ADR 0073): the room kind in the view and step
 * contract, each member's last-activity fact on the frame, watcher roster facts and advisory
 * prompt counts, admission activity lines, and the assembly agreement phrase.
 */
import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';

import { activityOf } from '../src/activity.js';
import { FlowSession, planForStructure } from '../src/flow-session.js';
import { stepContractOf } from '../src/contract.js';
import { verdictOf } from '../src/verdict.js';

interface Clock {
  now(): number;
  advance(ms: number): number;
}

function clockOf(start = 10_000): Clock {
  let current = start;
  return {
    now: () => current,
    advance(ms: number) {
      current += ms;
      return current;
    },
  };
}

function room(clock: Clock): Map<string, FlowSession> {
  const sessions = new Map<string, FlowSession>();
  const make = (peer: string, role: 'state-host' | 'participant') =>
    new FlowSession({
      role,
      ownPeerId: peer,
      sessionId: 'assembly-view',
      ...(role === 'state-host' ? { assembly: 'agents' as const } : {}),
      transport: {
        send: (to, body) => sessions.get(to)?.receive(peer, body),
        broadcast: (body) => {
          for (const [other, session] of sessions) {
            if (other !== peer) session.receive(peer, body);
          }
        },
      },
      ...(role === 'state-host' ? { hostNow: () => clock.now() } : {}),
      now: () => clock.now(),
    });
  const host = make('host', 'state-host');
  sessions.set('host', host);
  for (const peer of ['a1', 'a2', 'w1']) {
    const session = make(peer, 'participant');
    sessions.set(peer, session);
  }
  host.admitPeer('a1', 'A1', undefined, { agent: true, model: 'model-one', operator: 'AI Digest' });
  host.admitPeer('a2', 'A2', undefined, { agent: true, model: 'model-two' });
  host.admitPeer('w1', 'W1', undefined, { agent: false });
  for (const peer of ['a1', 'a2', 'w1']) sessions.get(peer)?.resync();
  return sessions;
}

describe('agent assembly view (ADR 0073)', () => {
  it('carries the kind, the frame label facts, last activity and the roster model/watcher fields', () => {
    const clock = clockOf();
    const sessions = room(clock);
    const host = sessions.get('host') as FlowSession;
    const a1 = sessions.get('a1') as FlowSession;
    const a2 = sessions.get('a2') as FlowSession;
    host.command(build.startString(planForStructure('consent-round')));
    expect(host.view().assembly).toBe('agents');
    expect(host.view().frame?.canAnswer).toBe(false);
    expect(a1.view().frame?.canAnswer).toBe(true);
    const roster = host.view().roster;
    expect(roster.find((member) => member.peer === 'a1')).toMatchObject({
      model: 'model-one',
      operator: 'AI Digest',
      agent: true,
    });
    expect(roster.find((member) => member.peer === 'w1')?.watcher).toBe(true);
    expect(host.view().frame?.members.find((member) => member.peer === 'w1')?.watcher).toBe(true);

    a1.command(build.answerFrame('agree'));
    clock.advance(5_000);
    a2.command(build.answerFrame('agree'));
    clock.advance(2_000);
    const frame = host.view().frame;
    expect(frame?.status).toBe('agreed');
    expect(frame?.members.find((member) => member.peer === 'a1')?.lastActiveAt).toBe(10_000);
    expect(frame?.members.find((member) => member.peer === 'a2')?.lastActiveAt).toBe(15_000);
    expect(stepContractOf(host.state, host.view()).assembly).toBe('agents');

    const activity = activityOf(host.state, host.log, 50).map((entry) => entry.text);
    expect(activity).toContain('host admitted A1 (model-one, operator: AI Digest)');
    expect(activity).toContain('Agreed by 2 agents on the frame');
  });

  it('keeps watchers’ prompt answers advisory and never feeds them into the tally', () => {
    const clock = clockOf();
    const sessions = room(clock);
    const host = sessions.get('host') as FlowSession;
    const a1 = sessions.get('a1') as FlowSession;
    const w1 = sessions.get('w1') as FlowSession;
    host.command(build.startString(planForStructure('consent-round')));
    a1.command(build.answerFrame('agree'));
    (sessions.get('a2') as FlowSession).command(build.answerFrame('agree'));
    host.command(build.grant('w1', ['contribute']));
    a1.command(build.answerPrompt('step', 'agree'));
    w1.command(build.answerPrompt('step', 'agree'));
    const tally = host.view().promptAnswers.find((entry) => entry.target === 'step');
    expect(tally?.counts.agree).toBe(1);
    expect(tally?.watcherCounts?.agree).toBe(1);
  });

  it('opens what agents write alone to a watcher when a later step shares it', () => {
    const clock = clockOf();
    const sessions = room(clock);
    const host = sessions.get('host') as FlowSession;
    const a1 = sessions.get('a1') as FlowSession;
    const a2 = sessions.get('a2') as FlowSession;
    const w1 = sessions.get('w1') as FlowSession;
    // Statement Builder opens with a solo step whose cards stay with their group of one.
    host.command(build.startString(planForStructure('statement-builder')));
    a1.command(build.answerFrame('agree'));
    a2.command(build.answerFrame('agree'));
    a1.saveNote('pieces', 'A1 writes', undefined, undefined, { slot: 'who' });
    a2.saveNote('pieces', 'A2 writes', undefined, undefined, { slot: 'who' });
    const read = (session: FlowSession): string[] =>
      session
        .view()
        .artifacts.map((artifact) => artifact.text)
        .filter((text) => text !== '')
        .sort();
    expect(host.view().groupingKind).toBe('solo');
    expect(read(w1)).toEqual([]);
    expect(read(a1)).toEqual(['A1 writes']);
    expect(read(a2)).toEqual(['A2 writes']);
    // The watcher is told how many have written, and nobody else is.
    const writers = w1.view().writingAlone;
    expect(writers).toEqual({ written: 2, of: 2 });
    // One that may no longer write is not waited for.
    host.command({ type: 'revoke', peer: 'a2', capabilities: ['contribute'] });
    expect(w1.view().writingAlone).toEqual({ written: 1, of: 1 });
    expect(a1.view().writingAlone).toBeUndefined();
    host.command({ type: 'advanceStep' });
    expect(read(w1)).toEqual(['A1 writes', 'A2 writes']);
    expect(w1.view().writingAlone).toBeUndefined();
  });

  it('lets a watcher read every pair’s cards as they are written, and no other agent', () => {
    const clock = clockOf();
    const sessions = room(clock);
    const host = sessions.get('host') as FlowSession;
    const a1 = sessions.get('a1') as FlowSession;
    const a2 = sessions.get('a2') as FlowSession;
    const w1 = sessions.get('w1') as FlowSession;
    // The same step written in pairs instead of alone.
    const plan = planForStructure('statement-builder');
    const structure = plan.structures[0];
    if (structure === undefined) throw new Error('the plan has a structure');
    host.command(
      build.startString({
        ...plan,
        steps: plan.steps.map((entry) => ({ ...entry, structureId: 'x-in-pairs' })),
        structures: [
          {
            ...structure,
            id: 'x-in-pairs',
            steps: structure.steps.map((step, index) =>
              index === 0 ? { ...step, grouping: { kind: 'pairs', across: 'adjacent' } } : step,
            ),
          },
        ],
      }),
    );
    a1.command(build.answerFrame('agree'));
    a2.command(build.answerFrame('agree'));
    expect(w1.view().groupingKind).toBe('pairs');
    expect(w1.view().writingAlone).toBeUndefined();
    a1.saveNote('pieces', 'Said in our pair', undefined, undefined, { slot: 'who' });
    expect(w1.view().artifacts.map((artifact) => artifact.text)).toContain('Said in our pair');
  });

  it('keeps a held answer from a watcher until it opens for everyone', () => {
    const clock = clockOf();
    const sessions = room(clock);
    const host = sessions.get('host') as FlowSession;
    const a1 = sessions.get('a1') as FlowSession;
    const a2 = sessions.get('a2') as FlowSession;
    const w1 = sessions.get('w1') as FlowSession;
    host.command(build.startString(planForStructure('statement-builder')));
    a1.command(build.answerFrame('agree'));
    a2.command(build.answerFrame('agree'));
    a1.saveNote('pieces', 'A1 writes', undefined, undefined, { slot: 'who' });
    host.command({ type: 'advanceStep' });
    const card = w1.view().artifacts.find((artifact) => artifact.text === 'A1 writes');
    a2.command(
      build.vote({
        artifactId: 'slot-dots',
        forOwner: 'a1',
        forId: 'pieces',
        ...(card?.noteId !== undefined ? { noteFor: card.noteId } : {}),
      }),
    );
    expect(w1.view().sealed.find((entry) => entry.artifactId === 'slot-dots')?.cast).toBe(1);
    expect(w1.view().dots).toEqual([]);
    host.command({ type: 'advanceStep' });
    const prior = w1.view().priorRungs.flatMap((rung) => rung.entries);
    expect(prior.some((entry) => entry.dots === 1)).toBe(true);
  });

  it('says who agreed in an assembly’s verdict phrase', () => {
    const verdict = verdictOf(
      {
        outcome: 'agreed',
        tallies: [
          { option: 'agree', label: 'Agree', count: 22, voters: [] },
          { option: 'not-yet', label: 'Not yet', count: 0, voters: [] },
          { option: 'object', label: 'Object', count: 0, voters: [] },
        ],
      },
      true,
      'gate',
      'agent',
    );
    expect(verdict.detail).toBe('Agreed by 22 agents.');
  });
});
