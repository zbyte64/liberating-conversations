import { describe, expect, it } from 'vitest';

import type { ResilientFlow } from '@libcon/agent-peer';
import { fixedClock } from '@libcon/engine';

import { saveRejoinToken } from '#lib/rejoin.js';

import { memoryRoomEnvironment, memoryStorage } from '../memory-environment.js';
import { RoomController } from '../RoomController.svelte.js';
import { HostElection } from './election.svelte.js';
import { factoryFor, ROOM_ID, ROOM_KEY, type FakeTransport } from './fake-transport.js';

const SECRET = 'a'.repeat(64);

function storageWithName(name: string): Storage {
  return memoryStorage({ 'libcon.displayName': name });
}

describe('HostElection', () => {
  it('opens a personal link as the invited member and keeps its secret for a reload', () => {
    const environment = memoryRoomEnvironment({
      roomId: ROOM_ID,
      roomKey: ROOM_KEY,
      localStorage: memoryStorage(),
      memberSecret: SECRET,
    });
    const election = new HostElection(environment);

    const plan = election.prepare();
    expect(plan).toEqual({
      decision: 'personal-link',
      isHost: false,
      name: 'Invited member',
      inviteArrival: true,
      createdHere: false,
    });
    expect(election.personalArrival).toBe(true);
    expect(election.previousPeerId).not.toBe('');
    expect(environment.localStorage.getItem(`libcon.session.${ROOM_ID}`)).toContain(SECRET);
  });

  it('rejoins a returning host from its stored seat secret', () => {
    const localStorage = storageWithName('Hosty');
    saveRejoinToken(ROOM_ID, { peerId: 'old-peer', name: 'Hosty', secret: SECRET }, localStorage);
    const environment = memoryRoomEnvironment({
      roomId: ROOM_ID,
      roomKey: ROOM_KEY,
      localStorage,
      hostedHere: true,
    });
    const election = new HostElection(environment);

    const plan = election.prepare();
    expect(plan.decision).toBe('rejoin-host');
    expect(plan.isHost).toBe(true);
    expect(plan.name).toBe('Hosty');
    expect(election.previousPeerId).toBe('old-peer');
    expect(election.previousSecret).toBe(SECRET);
  });

  it('sets up a returning host again when no seat secret was kept', () => {
    const localStorage = storageWithName('Hosty');
    saveRejoinToken(ROOM_ID, { peerId: 'old-peer', name: 'Hosty' }, localStorage);
    const environment = memoryRoomEnvironment({
      roomId: ROOM_ID,
      roomKey: ROOM_KEY,
      localStorage,
      hostedHere: true,
    });
    const election = new HostElection(environment);

    const plan = election.prepare();
    expect(plan.decision).toBe('first-visit');
    expect(plan.isHost).toBe(true);
    expect(election.previousPeerId).toBe('');
    expect(localStorage.getItem(`libcon.session.${ROOM_ID}`)).toBeNull();
  });

  it('treats a fresh link as a guest first visit at the door', () => {
    const environment = memoryRoomEnvironment({
      roomId: ROOM_ID,
      roomKey: ROOM_KEY,
      localStorage: memoryStorage(),
    });
    const plan = new HostElection(environment).prepare();
    expect(plan).toEqual({
      decision: 'first-visit',
      isHost: false,
      name: null,
      inviteArrival: true,
      createdHere: false,
    });
  });

  it('follows an election beat and ignores a stale one', () => {
    const election = new HostElection(
      memoryRoomEnvironment({ roomId: ROOM_ID, roomKey: ROOM_KEY }),
    );
    const followed: string[] = [];
    const received: [string, Record<string, unknown>][] = [];
    const flow = {
      term: 5,
      follow: (peer: string) => followed.push(peer),
      receive: (from: string, body: Record<string, unknown>) => received.push([from, body]),
    } as unknown as ResilientFlow;

    election.recordHost('p1');
    election.receiveFlowBody('p2', 'flow', { type: 'flow-election', term: 6 }, flow);
    expect(election.electedHost).toBe('p2');
    expect(followed).toEqual(['p2']);
    expect(received).toHaveLength(1);

    election.receiveFlowBody('p3', 'flow', { type: 'flow-election', term: 4 }, flow);
    expect(election.electedHost).toBe('p2');
    expect(followed).toEqual(['p2']);
    expect(received).toHaveLength(2);

    election.receiveFlowBody('p4', 'other', { type: 'flow-election', term: 9 }, flow);
    expect(election.electedHost).toBe('p2');
    expect(received).toHaveLength(2);
  });

  it('asks for the host role only while this browser leads the room', () => {
    const election = new HostElection(
      memoryRoomEnvironment({ roomId: ROOM_ID, roomKey: ROOM_KEY }),
    );
    expect(election.hostChoice('p1', true)).toBe('host');
    election.recordHost('p2');
    expect(election.hostChoice('p1', true)).toBe('guest');
    expect(election.hostChoice('p2', true)).toBe('host');
    expect(election.hostChoice('p2', false)).toBe('guest');
  });
});

describe('rejoin claim with the fake transport', () => {
  it('marks a guest who reclaimed an earlier identity as rejoined', async () => {
    const transports: FakeTransport[] = [];
    const localStorage = storageWithName('Ada');
    saveRejoinToken(ROOM_ID, { peerId: 'earlier-peer', name: 'Ada', secret: SECRET }, localStorage);
    const controller = new RoomController({
      environment: memoryRoomEnvironment({
        roomId: ROOM_ID,
        origin: 'https://app.test',
        roomKey: ROOM_KEY,
        localStorage,
      }),
      clock: fixedClock(1_000),
      sessionFactory: factoryFor(transports),
    });
    try {
      await controller.start();
      expect(controller.phase).toBe('lobby');
      expect(transports[0]?.role).toBe('participant');
      transports[0]?.events.onAdmitted?.();
      expect(controller.phase).toBe('admitted');
      expect(controller.rejoinClaimed).toBe(true);
    } finally {
      controller.destroy();
    }
  });
});
