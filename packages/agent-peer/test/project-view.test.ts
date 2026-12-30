/**
 * `projectView` is a pure projection of a `SessionState`: the same input always gives the same
 * view, and nothing the caller passes is mutated. Refusals clear on the session's state path,
 * not inside the projection.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MEMBER_CAPABILITIES,
  type FlowTransport,
  HOST_CAPABILITIES,
  SessionHost,
  fixedClock,
} from '@libcon/engine';

import { FlowSession, planForStructure } from '../src/flow-session.js';
import { projectView } from '../src/view/project-view.js';
import type { ViewInput } from '../src/view/types.js';
import { agreeFrame } from './frame.js';

function hostOf(): SessionHost {
  const host = new SessionHost({
    sessionId: 'project-view',
    stateHost: 'host',
    clock: fixedClock(1_000),
  });
  host.addMember({
    peer: 'host',
    name: 'Host',
    capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
    agent: false,
    joinedAt: 0,
  });
  const started = host.run('host', { type: 'start', string: planForStructure('1-2-4-all') });
  agreeFrame(host);
  if (!started.accepted) throw new Error(started.reason);
  const state = host.state;
  const structure = state.string.structures.find(
    (candidate) => candidate.id === state.current?.structureId,
  );
  const step = structure?.steps[state.current?.stepIndex ?? 0];
  const notes = step?.artifacts.find((artifact) => artifact.kind === 'notes');
  if (notes !== undefined) {
    const posted = host.run('host', { type: 'postNote', artifactId: notes.id, text: 'first idea' });
    if (!posted.accepted) throw new Error(posted.reason);
  }
  return host;
}

function inputOf(overrides: Partial<ViewInput> = {}): ViewInput {
  return {
    peer: 'host',
    now: 1_000,
    hostOffset: 0,
    refusal: { reason: '', id: 0, command: null },
    log: [],
    ...overrides,
  };
}

describe('projectView', () => {
  it('projects a host state without any session object and leaves its inputs alone', () => {
    const host = hostOf();
    const state = host.state;
    const stateBefore = structuredClone(state);
    const input = inputOf();
    const inputBefore = structuredClone(input);

    const first = projectView(state, input);
    const second = projectView(state, input);

    expect(first.started).toBe(true);
    expect(first.myNotesBoard.length).toBeGreaterThan(0);
    expect(second).toEqual(first);
    expect(state).toEqual(stateBefore);
    expect(input).toEqual(inputBefore);
  });

  it('shows the refusal it is given and never clears it itself', () => {
    const state = hostOf().state;
    const view = projectView(
      state,
      inputOf({
        refusal: { reason: 'invalid', id: 3, command: { type: 'advanceStep' } },
      }),
    );
    expect(view.refusal).toBe('invalid');
    expect(view.refusalId).toBe(3);
    expect(view.refusedCommand).toEqual({ type: 'advanceStep' });
    expect(projectView(state, inputOf()).refusal).toBe('');
  });

  it('keeps each step’s own prompt and gives the entry’s prompt to the facilitator note', () => {
    const host = new SessionHost({
      sessionId: 'entry-prompt',
      stateHost: 'host',
      clock: fixedClock(1_000),
    });
    host.addMember({
      peer: 'host',
      name: 'Host',
      capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
      joinedAt: 0,
    });
    const plan = planForStructure('1-2-4-all');
    const string = {
      ...plan,
      steps: plan.steps.map((entry) => ({ ...entry, prompt: 'Keep each card to one idea.' })),
    };
    const started = host.run('host', { type: 'start', string });
    if (!started.accepted) throw new Error(started.reason);
    agreeFrame(host);
    const view = projectView(host.state, inputOf());
    const step = host.state.string.structures[0]?.steps[view.stepIndex];
    expect(view.prompt).toBe(step?.prompt);
    expect(view.entryPrompt).toBe('Keep each card to one idea.');
  });

  it('shows a step’s assembly wording only in an agent assembly', () => {
    const plan = planForStructure('statement-builder');
    const written = {
      ...plan,
      structures: plan.structures.map((structure) => ({
        ...structure,
        steps: structure.steps.map((step) => ({
          ...step,
          assemblyPrompt: `In writing: ${step.prompt}`,
        })),
      })),
    };
    const promptIn = (assembly: 'agents' | undefined): string => {
      const host = new SessionHost({
        sessionId: `assembly-prompt-${assembly ?? 'people'}`,
        stateHost: 'host',
        clock: fixedClock(1_000),
        ...(assembly !== undefined ? { assembly } : {}),
      });
      host.addMember({
        peer: 'host',
        name: 'Host',
        capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
        agent: assembly === 'agents',
        joinedAt: 0,
      });
      const started = host.run('host', { type: 'start', string: written });
      if (!started.accepted) throw new Error(started.reason);
      // The deciding member answers the frame: the person in a people room, the agent here.
      host.run('host', { type: 'answerFrame', option: 'agree' });
      return projectView(host.state, inputOf()).prompt;
    };
    const own = plan.structures[0]?.steps[0]?.prompt ?? '';
    expect(promptIn(undefined)).toBe(own);
    expect(promptIn('agents')).toBe(`In writing: ${own}`);
  });

  it('clears a refusal in the session once the peer moves to another step', () => {
    let hostSession: FlowSession | null = null;
    let participantSession: FlowSession | null = null;
    const toParticipant: FlowTransport = {
      send: (_to, body) => participantSession?.receive('host', body),
      broadcast: (body) => participantSession?.receive('host', body),
    };
    const toHost: FlowTransport = {
      send: (_to, body) => hostSession?.receive('p1', body),
      broadcast: (body) => hostSession?.receive('p1', body),
    };
    const host = new FlowSession({
      role: 'state-host',
      ownPeerId: 'host',
      sessionId: 'project-view-refusal',
      transport: toParticipant,
      now: () => 1_000,
    });
    const participant = new FlowSession({
      role: 'participant',
      ownPeerId: 'p1',
      sessionId: 'project-view-refusal',
      transport: toHost,
      now: () => 1_000,
    });
    hostSession = host;
    participantSession = participant;
    host.admitPeer('p1', 'Ada', ['facilitate', 'contribute']);
    host.command({ type: 'start', string: planForStructure('1-2-4-all') });
    agreeFrame(host);
    const before = participant.view().stepIndex;
    participant.command({
      type: 'placeCard',
      artifactId: 'map',
      noteId: 'n9',
      values: null,
    });
    expect(participant.view().refusal).toBe('unknown-artifact');
    host.command({ type: 'advanceStep' });
    expect(participant.view().stepIndex).not.toBe(before);
    expect(participant.view().refusal).toBe('');
    expect(participant.view().refusedCommand).toBeNull();
  });
});
