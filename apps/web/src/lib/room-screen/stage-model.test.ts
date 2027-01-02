import { describe, expect, it } from 'vitest';

import { planForStructure, projectView, type FlowView } from '@libcon/agent-peer';
import {
  DEFAULT_MEMBER_CAPABILITIES,
  HOST_CAPABILITIES,
  SessionHost,
  fixedClock,
  formatRemaining,
} from '@libcon/engine';

import { liveRemaining } from '#lib/live-timer';
import { initialState, type RoomState } from '#lib/room-session';
import { agreeFrame } from '../../../test/frame.js';

import { stageModel, type StageLocalUi } from './stage-model.js';

const ROOM_ID = 'room_fake_0000001';

function hostOf(options: { readonly started?: boolean; readonly participant?: boolean } = {}) {
  const host = new SessionHost({
    sessionId: ROOM_ID,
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
  if (options.participant === true) {
    host.addMember({
      peer: 'p1',
      name: 'Ada',
      capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
      joinedAt: 1,
    });
  }
  if (options.started === true) {
    const started = host.run('host', { type: 'start', string: planForStructure('1-2-4-all') });
    if (!started.accepted) throw new Error(started.reason);
    agreeFrame(host);
  }
  return host;
}

function viewOf(host: SessionHost, peer = 'host'): FlowView {
  return projectView(host.state, {
    peer,
    now: 1_000,
    hostOffset: 0,
    refusal: { reason: '', id: 0, command: null },
    log: [],
  });
}

function roomOf(overrides: Partial<RoomState> = {}): RoomState {
  return {
    ...initialState('https://app.test/r/room_fake_0000001#k=fixture'),
    phase: 'admitted',
    isHost: true,
    name: 'Host',
    ownPeerId: 'host',
    door: true,
    roster: [{ peerId: 'host', name: 'Host' }],
    ...overrides,
  };
}

function ui(overrides: Partial<StageLocalUi> = {}): StageLocalUi {
  return {
    measuredAt: 1_000,
    sheet: null,
    seenMessages: 0,
    seenAgentReplies: 0,
    agentReplyCount: 0,
    hasAgents: false,
    ...overrides,
  };
}

describe('stageModel', () => {
  it('keeps an arrival off the frame page, which lists it, and announces it on a step', () => {
    const arrival = {
      seq: 4,
      at: 1_000,
      actor: 'bo',
      actorName: 'Bo',
      agent: false,
      text: 'Bo joined',
    };
    const textIn = (status: 'open' | 'agreed', kind: 'admit' | 'kick' = 'admit') => {
      const view = viewOf(hostOf({ started: true }));
      if (view.frame === null) throw new Error('the session has a frame');
      return stageModel({
        view: { ...view, frame: { ...view.frame, status }, activity: [{ ...arrival, kind }] },
        room: roomOf(),
        now: 1_000,
        wide: true,
        ui: ui(),
      });
    };
    expect(textIn('open')).toMatchObject({ announcementText: '', announcementSeq: 4 });
    expect(textIn('agreed').announcementText).toBe('Bo joined');
    expect(textIn('open', 'kick').announcementText).toBe('Bo joined');
  });

  it('shows the pre-start flags and rail, with the anchor only when wide', () => {
    const view = viewOf(hostOf());
    const room = roomOf();
    const stage = stageModel({ view, room, now: 1_000, wide: true, ui: ui() });

    expect(stage.flags).toMatchObject({
      admitted: true,
      started: false,
      running: false,
      showingSummary: false,
      sessionStage: false,
      preStart: true,
      showAnchor: true,
      showConsole: false,
      canAdmit: true,
    });
    expect(stage.structure).toBeUndefined();
    expect(stage.currentPlanStep).toBeUndefined();
    expect(stage.nextUp).toBeUndefined();
    expect(stage.facilitatorGuide).toBeUndefined();
    expect(stage.guestArtifacts).toEqual([]);
    expect(stage.railItems.map((item) => item.id)).toEqual([
      'instructions',
      'chat',
      'agent',
      'undo',
      'history',
      'view',
    ]);

    const narrow = stageModel({ view, room, now: 1_000, wide: false, ui: ui() });
    expect(narrow.flags.showAnchor).toBe(false);
  });

  it('says a next step is only for what this one leaves open', () => {
    const view = viewOf(hostOf({ started: true }));
    const passable: FlowView = {
      ...view,
      stringPlan: {
        ...view.stringPlan,
        structures: view.stringPlan.structures.map((structure) => ({
          ...structure,
          steps: structure.steps.map((step) => ({ ...step, skipWhenSettled: 'notes' })),
        })),
      },
    };
    const of = (shown: FlowView) =>
      stageModel({ view: shown, room: roomOf({}), now: 1_000, wide: true, ui: ui({}) });
    expect(of(view).nextUp?.ifNeeded).toBeUndefined();
    expect(of(passable).nextUp?.ifNeeded).toBe(true);
    expect(of(passable).facilitatorGuide?.comingUp).toMatchObject({ ifNeeded: true });
  });

  it('derives the running step chrome, guide, next-up line, rail badges and live clock', () => {
    const view = viewOf(hostOf({ started: true }));
    const room = roomOf({
      knocks: [{ peerId: 'p2', name: 'Ada', kind: 'browser' }],
      messages: [
        { from: 'host', text: 'hello' },
        { from: 'p2', text: 'hi' },
      ],
    });
    const stage = stageModel({
      view,
      room,
      now: 11_000,
      wide: true,
      ui: ui({
        measuredAt: 1_000,
        seenMessages: 1,
        hasAgents: true,
        agentReplyCount: 2,
        seenAgentReplies: 1,
      }),
    });

    expect(stage.flags).toMatchObject({
      running: true,
      sessionStage: true,
      preStart: false,
      showConsole: true,
      canAdmit: true,
      exportAvailable: true,
    });
    expect(stage.flags.showComposer).toBe(false);
    expect(stage.structure?.title).toBe('1-2-4-All');
    expect(stage.currentPlanStep?.id).toBe('solo');
    const expectedNextId = view.nextSkips.at(-1)?.landedOn ?? 'pairs';
    const expectedNext = view.stringPlan.structures
      .find((candidate) => candidate.id === '1-2-4-all')
      ?.steps.find((step) => step.id === expectedNextId);
    expect(stage.nextUp).toMatchObject({
      kind: 'step',
      title: expectedNext?.title,
      structureId: '1-2-4-all',
    });
    expect(stage.nextUp?.planStep?.id).toBe(expectedNextId);
    expect(stage.facilitatorGuide?.say).toContain('Here is our question');
    expect(stage.facilitatorGuide?.note).toContain('Protect the silence');
    expect(stage.facilitatorGuide?.comingUp).toMatchObject({
      kind: 'step',
      title: expectedNext?.title,
    });
    expect(stage.guestArtifacts).toEqual([{ id: 'notes', label: 'My notes' }]);
    expect(stage.guestAnswerStepId).toBe('solo');
    expect(stage.guestReadBackOptions.some((option) => option.artifactId === 'notes')).toBe(true);
    expect(stage.doorKnocks).toHaveLength(1);
    expect(stage.unreadMessages).toBe(1);
    expect(stage.unreadAgentReplies).toBe(1);
    expect(stage.railItems.find((item) => item.id === 'lobby')).toMatchObject({
      badge: 1,
      role: 'people',
    });
    expect(stage.railItems.find((item) => item.id === 'chat')).toMatchObject({ badge: 1 });
    expect(stage.railItems.find((item) => item.id === 'agent')).toMatchObject({ badge: 1 });
    expect(stage.timer.liveMs).toBe(
      liveRemaining(view.remainingMs, view.timerRunning, 1_000, 11_000),
    );
    expect(stage.timer.liveTimeLeft).toBe(formatRemaining(stage.timer.liveMs));
  });

  it('hides facilitator guidance and host-only rail items from a participant', () => {
    const view = viewOf(hostOf({ started: true, participant: true }), 'p1');
    const stage = stageModel({
      view,
      room: roomOf({ isHost: false, ownPeerId: 'p1' }),
      now: 1_000,
      wide: true,
      ui: ui(),
    });

    expect(view.canFacilitate).toBe(false);
    expect(stage.flags.canAdmit).toBe(false);
    expect(stage.flags.showConsole).toBe(false);
    expect(stage.facilitatorGuide).toBeUndefined();
    expect(stage.railItems.some((item) => item.id === 'agent')).toBe(false);
    expect(stage.railItems.some((item) => item.id === 'lobby')).toBe(false);
  });

  it('shows the composer for a surface-less step with docked writing, and hides an open sheet badge', () => {
    const view = viewOf(hostOf({ started: true }));
    const room = roomOf();
    const note = view.artifacts.find((artifact) => artifact.kind === 'notes');
    if (note === undefined) throw new Error('the fixture step must collect notes');
    const withNotes = (multiple: boolean): FlowView => ({
      ...view,
      surface: undefined,
      artifacts: [{ ...note, scope: 'participant', multiple }],
    });
    const stage = stageModel({
      view: withNotes(true),
      room,
      now: 1_000,
      wide: true,
      ui: ui({ sheet: 'chat' }),
    });
    // A one-answer note is written on the person's own sticky, so it takes no dock.
    const inline = stageModel({ view: withNotes(false), room, now: 1_000, wide: true, ui: ui() });

    expect(stage.flags.showComposer).toBe(true);
    expect(inline.flags.showComposer).toBe(false);
    expect([...inline.inlineAnswers]).toEqual([note.artifactId]);
    expect(stage.railItems.find((item) => item.id === 'chat')).toMatchObject({
      active: true,
      badge: 0,
    });
  });

  it('disables chat and shows no stage chrome before admission', () => {
    const stage = stageModel({
      view: null,
      room: roomOf({ phase: 'lobby', door: false, ownPeerId: 'p1' }),
      now: 1_000,
      wide: true,
      ui: ui(),
    });
    expect(stage.flags).toMatchObject({
      admitted: false,
      running: false,
      preStart: false,
      canAdmit: false,
      exportAvailable: false,
    });
    expect(stage.railItems.find((item) => item.id === 'chat')).toMatchObject({
      disabled: true,
      hint: 'Chat opens once you are in the room',
    });
    expect(stage.railItems.some((item) => item.id === 'lobby')).toBe(false);
  });

  it('uses mirrored engine knocks while another device runs the door', () => {
    const view = viewOf(hostOf({ started: true }));
    const stage = stageModel({
      view,
      room: roomOf({ door: false, knocks: [] }),
      now: 1_000,
      wide: true,
      ui: ui({ mirroredKnocks: [{ peerId: 'p3', name: 'Cy', kind: 'mirror' }] }),
    });
    expect(stage.doorKnocks).toEqual([{ peerId: 'p3', name: 'Cy', kind: 'mirror' }]);
    expect(stage.railItems.find((item) => item.id === 'lobby')?.badge).toBe(1);
  });

  it('marks time up when a running countdown reaches zero', () => {
    const view = viewOf(hostOf({ started: true }));
    expect(view.timerRunning || view.timerPaused).toBe(true);
    const stage = stageModel({
      view,
      room: roomOf(),
      now: 1_000 + view.remainingMs + 1_000,
      wide: true,
      ui: ui({ measuredAt: 1_000 }),
    });
    expect(stage.timer.liveMs).toBe(0);
    expect(stage.timer.liveTimeLeft).toBe(formatRemaining(0));
    expect(stage.timer.timeUp).toBe(true);
  });
});
