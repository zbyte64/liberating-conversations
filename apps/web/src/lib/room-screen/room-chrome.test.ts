import { describe, expect, it } from 'vitest';
import type { FlowView } from '@libcon/agent-peer';
import type { Command } from '@libcon/engine';

import type { AgentPeer } from '#lib/room/AgentDesk.svelte';
import type { KnockEntry } from '#lib/room-session';
import type { RestoredSession } from '#lib/rejoin.js';
import type { RailItem } from '#lib/ui/Rail.svelte';
import type { StageRailItemData } from './stage-model.js';
import type { RoomRoles } from './types.js';
import {
  agentKnocksOf,
  canCopyKnockLink,
  agentPeersOf,
  agentReplyTotal,
  freshKnockEntries,
  hasActiveAgent,
  heardKnocks,
  hostIsAgentOf,
  knockNoteFor,
  knockRemovalNoteOf,
  mirroredKnocksOf,
  nextKnownAgents,
  railItemsFor,
  restoredStepTitle,
  stepStatusNote,
  timerActionsOf,
} from './room-chrome.js';

type RosterMember = FlowView['roster'][number];

const member = (
  peer: string,
  name: string,
  options: { agent?: boolean; capabilities?: readonly string[] } = {},
): RosterMember => ({
  peer,
  name,
  roles: [],
  agent: options.agent ?? false,
  capabilities: options.capabilities ?? [],
});

const knock = (peerId: string, name: string, kind = 'browser'): KnockEntry => ({
  peerId,
  name,
  kind,
});

describe('agent tracking', () => {
  it('keeps the latest socket per agent name and marks a departed agent removed', () => {
    const first = nextKnownAgents({}, [member('a1', 'Bridge', { agent: true })], 'me');
    expect(first.changed).toBe(true);
    expect(first.next['Bridge']).toEqual({
      peer: 'a1',
      name: 'Bridge',
      capabilities: [],
    });

    // A newer socket under the same name wins; the old one is not compared.
    const replaced = nextKnownAgents(
      first.next,
      [
        member('a1', 'Bridge', { agent: true }),
        member('a2', 'Bridge', { agent: true, capabilities: ['contribute'] }),
      ],
      'me',
    );
    expect(replaced.changed).toBe(true);
    expect(replaced.next['Bridge']).toMatchObject({
      peer: 'a2',
      capabilities: ['contribute'],
    });

    // The same roster again is stable.
    const stable = nextKnownAgents(
      replaced.next,
      [
        member('a1', 'Bridge', { agent: true }),
        member('a2', 'Bridge', { agent: true, capabilities: ['contribute'] }),
      ],
      'me',
    );
    expect(stable.changed).toBe(false);

    // Leaving the roster keeps the thread readable as removed.
    const gone = nextKnownAgents(replaced.next, [], 'me');
    expect(gone.changed).toBe(true);
    expect(gone.next['Bridge']?.removed).toBe(true);
    expect(agentPeersOf(gone.next)).toEqual([{ ...replaced.next['Bridge'], removed: true }]);
    expect(hasActiveAgent(gone.next)).toBe(false);

    // This browser's own agent socket is not listed.
    expect(nextKnownAgents({}, [member('me', 'Self', { agent: true })], 'me').changed).toBe(false);
  });

  it('orders active agents before removed ones', () => {
    const known: Record<string, AgentPeer> = {
      Old: { peer: 'old', name: 'Old', removed: true },
      Live: { peer: 'live', name: 'Live' },
    };
    expect(agentPeersOf(known).map((agent) => agent.name)).toEqual(['Live', 'Old']);
    expect(hasActiveAgent(known)).toBe(true);
  });

  it('counts agent replies across the open threads', () => {
    expect(
      agentReplyTotal({
        Bridge: [{ from: 'agent' }, { from: 'you' }, { from: 'agent' }],
        Desk: [{ from: 'agent' }],
      }),
    ).toBe(3);
    expect(agentReplyTotal({})).toBe(0);
  });

  it('reads whether the session host is an agent from the roles', () => {
    const roles: RoomRoles = {
      stateHost: true,
      roomHost: false,
      hostPeer: 'a1',
      hostName: 'Bridge',
      entries: [{ peer: 'a1', agent: true }],
    };
    expect(hostIsAgentOf(roles)).toBe(true);
    expect(hostIsAgentOf(null)).toBe(false);
    expect(hostIsAgentOf({ ...roles, entries: [] })).toBe(false);
  });
});

describe('door knocks', () => {
  it('mirrors lobby knocks that are mirrors, ignoring browser knocks', () => {
    expect(
      mirroredKnocksOf({
        lobby: [
          { peer: 'p1', name: 'Ada', kind: 'mirror' },
          { peer: 'p2', name: 'Bo', kind: 'browser' },
        ],
      }),
    ).toEqual([{ peerId: 'p1', name: 'Ada', kind: 'mirror' }]);
    expect(mirroredKnocksOf(null)).toEqual([]);
    expect(
      mirroredKnocksOf({
        lobby: [{ peer: 'p3', name: 'Cy', kind: 'mirror', seat: 'f'.repeat(64) }],
      }),
    ).toEqual([{ peerId: 'p3', name: 'Cy', kind: 'mirror', resume: 'f'.repeat(64) }]);
  });

  it('shows a past removal note beside a knock from that seat after the review date', () => {
    const removals = [{ name: 'Bo', seat: 'b'.repeat(64), review: '2026-12-27' }];
    const now = Date.UTC(2026, 11, 27, 12, 0, 0);
    expect(knockRemovalNoteOf(removals, { resume: 'b'.repeat(64) }, now)).toBe(
      'Removed by the group until 2026-12-27',
    );
    expect(knockRemovalNoteOf(removals, { resume: 'b'.repeat(64) }, now - 86_400_000)).toBeNull();
    expect(knockRemovalNoteOf(removals, {}, now)).toBeNull();
  });

  it('keeps bridge knocks and engine-marked agent knocks', () => {
    const knocks = [
      knock('bridge', 'Bridge', 'bridge'),
      knock('agent', 'Agent'),
      knock('person', 'Ada'),
    ];
    expect(
      agentKnocksOf(knocks, (peerId) => peerId === 'agent').map((entry) => entry.peerId),
    ).toEqual(['bridge', 'agent']);
  });

  it('words the door note for one or many people', () => {
    expect(knockNoteFor([])).toBeNull();
    expect(knockNoteFor([knock('p1', 'Ada')])).toBe('Ada is at the door');
    expect(knockNoteFor([knock('p1', '')])).toBe(' is at the door');
    expect(knockNoteFor([knock('p1', 'Ada'), knock('p2', 'Bo')])).toBe('2 people are at the door');
  });

  it('finds knocks not heard before and remembers the current ones', () => {
    const current = [knock('p1', 'Ada'), knock('p2', 'Bo')];
    const heard = new Set(['p1']);
    expect(freshKnockEntries(heard, current).map((entry) => entry.peerId)).toEqual(['p2']);
    expect([...heardKnocks(current)]).toEqual(['p1', 'p2']);
    expect(freshKnockEntries(undefined, current)).toHaveLength(2);
  });
});

describe('room stage wording', () => {
  it('announces the step and round on screen', () => {
    expect(
      stepStatusNote({
        round: 2,
        rounds: 3,
        stepIndex: 0,
        stepCount: 4,
        structureSteps: [],
        stepTitle: 'Think alone',
      }),
    ).toBe('Step 1 of 4: Think alone, round 2 of 3');
    expect(
      stepStatusNote({
        round: 1,
        rounds: 1,
        stepIndex: 2,
        stepCount: 4,
        structureSteps: [],
        stepTitle: 'All together',
      }),
    ).toBe('Step 3 of 4: All together');
  });

  it('calls a rework round an extra step, and a return the same step again', () => {
    const steps = [{}, {}, { onRequest: true as const }, {}];
    const at = (stepIndex: number, revisit?: number): string =>
      stepStatusNote({
        round: 1,
        rounds: 1,
        stepIndex,
        stepCount: 4,
        structureSteps: steps,
        stepTitle: 'T',
        ...(revisit !== undefined ? { revisit } : {}),
      });
    expect([at(0), at(1), at(3), at(2), at(3, 2)]).toEqual([
      'Step 1 of 3: T',
      'Step 2 of 3: T',
      'Step 3 of 3: T',
      'Extra step before step 3 of 3: T',
      'Step 3 of 3, again: T',
    ]);
  });

  it('titles a restored session only when its state names a step', () => {
    const restored = (state: unknown): RestoredSession => ({
      roomId: 'r1',
      savedAt: 1,
      state,
    });
    expect(restoredStepTitle(null)).toBe('');
    expect(restoredStepTitle(restored({ stepTitle: 'Pair up' }))).toBe('Pair up');
    expect(restoredStepTitle(restored({ stepTitle: '' }))).toBe('');
    expect(restoredStepTitle(restored({}))).toBe('');
    expect(restoredStepTitle(restored(null))).toBe('');
    expect(restoredStepTitle(restored('text'))).toBe('');
  });
});

describe('rail and timer actions', () => {
  const item = (overrides: Partial<StageRailItemData>): StageRailItemData => ({
    id: 'instructions',
    label: 'Instructions',
    role: 'thing',
    action: { kind: 'sheet', sheet: 'instructions' },
    testid: 'rail-instructions',
    ...overrides,
  });

  it('maps stage rail data to glyphs and click handlers', () => {
    const calls: string[] = [];
    const fakeIcon = {} as RailItem['icon'];
    const icons: string[] = [];
    const items = railItemsFor(
      [
        item({ id: 'chat', label: 'Chat', action: { kind: 'sheet', sheet: 'chat' } }),
        item({ id: 'view', label: 'View', action: { kind: 'sheet', sheet: 'view', toggle: true } }),
        item({ id: 'undo', label: 'Undo', action: { kind: 'undo' } }),
        item({ id: 'agent', label: 'Agent', action: { kind: 'sheet', sheet: 'agent' } }),
      ],
      {
        undo: () => calls.push('undo'),
        show: (sheet) => calls.push(`show:${sheet}`),
        toggle: (sheet) => calls.push(`toggle:${sheet}`),
      },
      (id) => {
        icons.push(id);
        return fakeIcon;
      },
    );
    expect(items[0]).toMatchObject({
      id: 'chat',
      testid: 'rail-instructions',
      icon: fakeIcon,
    });
    expect(icons).toEqual(['chat', 'view', 'undo', 'agent']);
    items[0]?.onclick();
    items[1]?.onclick();
    items[2]?.onclick();
    expect(calls).toEqual(['show:chat', 'toggle:view', 'undo']);
  });

  it('builds the facilitator timer controls from dispatch', () => {
    const commands: Command[] = [];
    const timer = timerActionsOf({
      dispatch: (command) => {
        commands.push(command);
      },
    });
    timer.pause();
    timer.resume();
    timer.extend(30_000);
    timer.end();
    timer.start();
    expect(commands).toEqual([
      { type: 'pauseTimer' },
      { type: 'resumeTimer' },
      { type: 'extendTimer', byMs: 30_000 },
      { type: 'skipTimer' },
      { type: 'startTimer' },
    ]);
  });
});

describe('knock-only link capability (ADR 0070 §5)', () => {
  it('offers the copy only to a member holding host:admit', () => {
    expect(canCopyKnockLink({ capabilities: ['observe', 'host:admit'] })).toBe(true);
    expect(canCopyKnockLink({ capabilities: ['observe', 'facilitate'] })).toBe(false);
    expect(canCopyKnockLink(null)).toBe(false);
  });
});
