/**
 * Cohort clocks in the agent-peer view: two people in one span see their own node's step,
 * a closed node is read-only and names who it waits for, an agent sees the span overview with
 * counts and no content, and the contract/progress projections follow the viewer's node.
 */
import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';

import type { LsStringPlan } from '@libcon/engine';
import { parseLsString } from '@libcon/structures';

import { stepContractOf } from '../src/contract.js';
import { FlowSession, planForString } from '../src/flow-session.js';
import { progressOf } from '../src/progress.js';
import { agreeFrame } from './frame.js';

function cohortString(): LsStringPlan {
  const string = parseLsString({
    id: 'cohort-flow',
    title: 'Cohort flow',
    summary: '1-2-4-All with cohort clocks on its first three steps.',
    invitation: 'What is one thing we could do?',
    steps: [
      {
        structureId: '1-2-4-all',
        tempo: {
          solo: { kind: 'cohort', gate: { whenAllDone: true, silence: 'abstain' } },
          pairs: { kind: 'cohort', gate: { whenAllDone: true, silence: 'abstain' } },
          foursomes: { kind: 'cohort', gate: { whenAllDone: true, silence: 'abstain' } },
        },
      },
    ],
  });
  return planForString(string);
}

/** One session per peer; the host is the state host, the rest are participants. */
function hub(peers: readonly string[]): Map<string, FlowSession> {
  const sessions = new Map<string, FlowSession>();
  for (const peer of peers) {
    sessions.set(
      peer,
      new FlowSession({
        role: peer === 'host' ? 'state-host' : 'participant',
        ownPeerId: peer,
        sessionId: 'flow-cohort',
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

function session(sessions: Map<string, FlowSession>, peer: string): FlowSession {
  const found = sessions.get(peer);
  if (!found) throw new Error(`no session ${peer}`);
  return found;
}

/** A room of human host plus `people` human participants, with an agent admitted too. */
function cohortRoom(people: number): {
  readonly sessions: Map<string, FlowSession>;
  readonly host: FlowSession;
  readonly humans: readonly string[];
  readonly agent: FlowSession;
} {
  const humanNames = ['host', ...Array.from({ length: people }, (_, index) => `p${index + 1}`)];
  const sessions = hub([...humanNames, 'agent']);
  const host = session(sessions, 'host');
  for (const peer of humanNames.slice(1)) host.admitPeer(peer, peer, ['contribute']);
  host.admitPeer('agent', 'Agent', ['observe', 'contribute'], { agent: true });
  session(sessions, 'agent').resync();
  return { sessions, host, humans: humanNames, agent: session(sessions, 'agent') };
}

describe('cohort tempo overrides in planForString', () => {
  it('keeps a cohort override as cohort on both the entry and the resolved step', () => {
    const plan = cohortString();
    const entryTempo = plan.steps[0]?.tempo?.['solo'];
    expect(entryTempo).toEqual({
      kind: 'cohort',
      gate: { whenAllDone: true, silence: 'abstain' },
    });
    const structure = plan.structures.find((candidate) => candidate.id === '1-2-4-all');
    const solo = structure?.steps.find((step) => step.id === 'solo');
    const pairs = structure?.steps.find((step) => step.id === 'pairs');
    const all = structure?.steps.find((step) => step.id === 'all');
    expect(solo?.tempo).toEqual({
      kind: 'cohort',
      gate: { whenAllDone: true, silence: 'abstain' },
    });
    expect(pairs?.tempo?.kind).toBe('cohort');
    expect(all?.tempo).toBeUndefined();
  });
});

describe('cohort spans through a FlowSession', () => {
  it('gives two people different steps, names whom a closed node waits for, and refuses its writes', () => {
    const { sessions, host, humans } = cohortRoom(7);
    host.command(build.startString(cohortString()));
    agreeFrame(host);
    const span = host.state.cohorts;
    if (span === null) throw new Error('span did not open');
    for (const peer of humans) session(sessions, peer).saveNote('notes', `${peer} solo secret`);
    for (const peer of humans) session(sessions, peer).command(build.markDone(true));

    const pairs = span.nodes.filter((node) => node.stepIndex === 1);
    const foursome = span.nodes.find((node) => node.stepIndex === 2 && node.inputs.length === 2);
    if (foursome === undefined) throw new Error('no foursome node');
    const pairA = pairs.find((node) => foursome.inputs.includes(node.id));
    const pairB = pairs.find((node) => node.id !== pairA?.id && foursome.inputs.includes(node.id));
    const pairC = pairs.find((node) => node.id !== pairA?.id && node.id !== pairB?.id);
    if (pairA === undefined || pairB === undefined || pairC === undefined) {
      throw new Error('pairs missing');
    }

    for (const peer of pairA.members) session(sessions, peer).command(build.markDone(true));
    const a = pairA.members[0] as string;
    const aView = session(sessions, a).view();
    expect(aView.stepId).toBe('pairs');
    expect(aView.stepIndex).toBe(1);
    expect(aView.gate).toMatchObject({ open: false, closedReason: 'all-done' });
    expect(aView.cohort?.myNode).toBe(pairA.id);
    expect([...(aView.cohort?.waitingFor ?? [])].sort()).toEqual([...pairB.members].sort());
    // The closed node's step is still readable, and writing into it is refused (the waiting
    // foursome is not open for them yet).
    expect(aView.artifacts.some((artifact) => artifact.text === `${a} solo secret`)).toBe(true);
    session(sessions, a).saveNote('notes', 'late in a closed pair');
    expect(session(sessions, a).view().refusal).toBe('not-yet-open');

    // The contract and progress follow the viewer's closed node, not the span's first step.
    const closed = session(sessions, a);
    const closedContract = stepContractOf(closed.state, closed.view());
    expect(closedContract.stepId).toBe('pairs');
    expect(closedContract.gate).toMatchObject({ open: false, closedReason: 'all-done' });
    const closedProgress = progressOf(closed.state, closed.view());
    expect(closedProgress.stepId).toBe('pairs');
    expect(closedProgress.gate?.open).toBe(false);
    expect(closedProgress.members.map((member) => member.peer).sort()).toEqual(
      [...pairA.members].sort(),
    );

    // Pair B closes too: its foursome opens for pair A while pair C stays on pairs.
    for (const peer of pairB.members) session(sessions, peer).command(build.markDone(true));
    const fourView = session(sessions, a).view();
    expect(fourView.stepId).toBe('foursomes');
    expect(fourView.stepIndex).toBe(2);
    expect(fourView.gate?.open).toBe(true);
    expect(fourView.cohort?.myNode).toBe(foursome.id);
    expect(fourView.cohort?.waitingFor).toEqual([]);
    const c = pairC.members[0] as string;
    const cView = session(sessions, c).view();
    expect(cView.stepId).toBe('pairs');
    expect(cView.gate?.open).toBe(true);
    expect(cView.stepId).not.toBe(fourView.stepId);

    const openContract = stepContractOf(session(sessions, a).state, fourView);
    expect(openContract.stepId).toBe('foursomes');
    expect(openContract.gate?.open).toBe(true);
    const openProgress = progressOf(session(sessions, a).state, fourView);
    expect(openProgress.stepId).toBe('foursomes');
    expect(openProgress.members.map((member) => member.peer).sort()).toEqual(
      [...foursome.members].sort(),
    );
  });

  it('names the other open peers when the closed node is on the last level', () => {
    // With 4 people foursomes is skipped: pairs is the span's last level, so pair A waits on B.
    const { sessions, host, humans } = cohortRoom(3);
    host.command(build.startString(cohortString()));
    agreeFrame(host);
    for (const peer of humans) session(sessions, peer).command(build.markDone(true));
    const pairs = host.state.cohorts?.nodes.filter((node) => node.stepIndex === 1) ?? [];
    expect(pairs).toHaveLength(2);
    const [first, second] = pairs;
    if (first === undefined || second === undefined) throw new Error('pairs missing');
    for (const peer of first.members) session(sessions, peer).command(build.markDone(true));
    const a = first.members[0] as string;
    const waiting = session(sessions, a).view();
    expect(waiting.stepId).toBe('pairs');
    expect(waiting.gate?.open).toBe(false);
    expect([...(waiting.cohort?.waitingFor ?? [])].sort()).toEqual([...second.members].sort());
    session(sessions, a).saveNote('notes', 'late in a closed last-level pair');
    expect(session(sessions, a).view().refusal).toBe('gate-closed');

    for (const peer of second.members) session(sessions, peer).command(build.markDone(true));
    expect(session(sessions, a).view().stepId).toBe('all');
    expect(session(sessions, a).view().cohort).toBeNull();
  });

  it('gives an agent the span overview with counts and no content', () => {
    const { sessions, host, humans, agent } = cohortRoom(7);
    host.command(build.startString(cohortString()));
    agreeFrame(host);
    for (const peer of humans) session(sessions, peer).saveNote('notes', `${peer} secret solo`);

    const view = agent.view();
    expect(view.cohort).not.toBeNull();
    expect(view.cohort?.myNode).toBeNull();
    expect(view.cohort?.waitingFor).toEqual([]);
    expect(view.cohort?.nodes).toHaveLength(14);
    const soloOfHost = host.state.cohorts?.nodes.find(
      (node) => node.stepIndex === 0 && node.members.includes('host'),
    );
    const soloView = view.cohort?.nodes.find((node) => node.id === soloOfHost?.id);
    expect(soloView).toMatchObject({
      id: soloOfHost?.id,
      stepId: 'solo',
      stepTitle: expect.any(String),
      members: ['host'],
      state: 'open',
      contributed: 1,
      done: 0,
    });
    expect(view.artifacts).toEqual([]);
    expect(view.harvest).toEqual([]);
    expect(JSON.stringify(view)).not.toContain('secret solo');
  });
});
