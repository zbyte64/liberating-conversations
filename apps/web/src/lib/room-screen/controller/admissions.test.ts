import { describe, expect, it } from 'vitest';

import type { FlowSession } from '@libcon/agent-peer';

import { initialState, RoomSession, type RoomState } from '#lib/room-session';

import { RoomAdmissions } from './admissions.svelte.js';
import { FakeTransport } from './fake-transport.js';

async function hostSession(): Promise<{ session: RoomSession; transport: FakeTransport }> {
  const transports: FakeTransport[] = [];
  const session = new RoomSession({
    name: 'Hosty',
    create: (role, events) => {
      const transport = new FakeTransport(role, events);
      transports.push(transport);
      return transport;
    },
  });
  await session.start(true);
  return { session, transport: transports[0] as FakeTransport };
}

function roomWith(overrides: Partial<RoomState> = {}): RoomState {
  return { ...initialState(), phase: 'admitted', door: true, ...overrides };
}

interface StubFlow {
  isHost: boolean;
  ownSocket: string;
  term: number;
  state: {
    roster: { peer: string; name: string; seat?: string; kind?: string; guest?: boolean }[];
    lobby: { peer: string; kind: string; name: string; agent: boolean }[];
    banned: string[];
  };
  admitted: [string, string, readonly string[] | undefined][];
  dropped: string[];
  commands: Record<string, unknown>[];
  received: [string, Record<string, unknown>][];
  followed: string[];
  admitPeer(peer: string, name: string, capabilities?: readonly string[]): void;
  dropKnock(peer: string): void;
  command(command: Record<string, unknown>): void;
  receive(from: string, body: Record<string, unknown>): void;
  follow(peer: string): void;
}

function stubFlow(overrides: Partial<StubFlow> = {}): StubFlow {
  const admitted: StubFlow['admitted'] = [];
  const dropped: string[] = [];
  const commands: Record<string, unknown>[] = [];
  const received: [string, Record<string, unknown>][] = [];
  const followed: string[] = [];
  return {
    isHost: true,
    ownSocket: 'p1',
    term: 0,
    state: { roster: [], lobby: [], banned: [] },
    admitted,
    dropped,
    commands,
    received,
    followed,
    admitPeer: (peer, name, capabilities) => admitted.push([peer, name, capabilities]),
    dropKnock: (peer) => dropped.push(peer),
    command: (command) => commands.push(command),
    receive: (from, body) => received.push([from, body]),
    follow: (peer) => followed.push(peer),
    ...overrides,
  };
}

function admissionsFor(session: RoomSession, flow: StubFlow, room: RoomState): RoomAdmissions {
  return new RoomAdmissions({
    session: () => session,
    flow: () => flow as unknown as FlowSession,
    room: () => room,
  });
}

describe('RoomAdmissions', () => {
  it('runs the door on the host session and closes it when another host leads', async () => {
    const { session, transport } = await hostSession();
    const flow = stubFlow({
      state: {
        roster: [
          { peer: 'p1', name: 'Hosty' },
          { peer: 'p2', name: 'Bo' },
        ],
        lobby: [],
        banned: [],
      },
    });
    const admissions = admissionsFor(session, flow, roomWith());

    admissions.syncDoor();
    expect(transport.calls).toContain('openDoor:p2');

    flow.isHost = false;
    admissions.syncDoor();
    expect(transport.calls).toContain('closeDoor');
  });

  it('admits a socket and completes its engine admission with the chosen scopes', async () => {
    const { session, transport } = await hostSession();
    const flow = stubFlow();
    const room = roomWith({
      roster: [
        { peerId: 'p1', name: 'Hosty' },
        { peerId: 'p2', name: 'Bo' },
      ],
    });
    const admissions = admissionsFor(session, flow, room);

    await admissions.admit('p2', ['host:admit']);
    expect(transport.calls).toContain('admit:p2');

    flow.state.lobby = [{ peer: 'p2', name: 'Bo', kind: 'join', agent: false }];
    admissions.completeAdmissions();
    expect(flow.admitted).toEqual([['p2', 'Bo', ['host:admit']]]);
  });

  it('refuses a knock at the door and drops it from the flow lobby', async () => {
    const { session, transport } = await hostSession();
    const flow = stubFlow();
    const admissions = admissionsFor(session, flow, roomWith());

    await admissions.deny('p2');
    expect(transport.calls).toContain('deny:p2');
    expect(flow.dropped).toEqual(['p2']);
  });

  it('follows engine decisions at the door: admits a member and denies a banned peer', async () => {
    const { session, transport } = await hostSession();
    const flow = stubFlow({
      state: {
        roster: [{ peer: 'p2', name: 'Bo' }],
        lobby: [],
        banned: ['p3'],
      },
    });
    const room = roomWith({
      knocks: [
        { peerId: 'p2', name: 'Bo', kind: 'join' },
        { peerId: 'p3', name: 'Cy', kind: 'join' },
      ],
    });
    const admissions = admissionsFor(session, flow, room);

    admissions.followEngineAtDoor();
    await Promise.resolve();
    expect(transport.calls).toContain('admit:p2');
    expect(transport.calls).toContain('deny:p3');
  });

  it('mirrors a pending knock into the flow lobby and admits a resumed seat at once', async () => {
    const { session, transport } = await hostSession();
    const flow = stubFlow({
      state: {
        roster: [{ peer: 'p2', name: 'Bo', seat: 'seat-2' }],
        lobby: [],
        banned: [],
      },
    });
    const admissions = admissionsFor(session, flow, roomWith());

    admissions.mirrorKnocks([
      { peerId: 'p5', name: 'Bo', kind: 'join', resume: 'seat-2' },
      { peerId: 'p4', name: 'Dee', kind: 'bridge' },
    ]);
    expect(transport.calls).toContain('admit:p5');
    expect(flow.received).toEqual([
      [
        'p4',
        {
          type: 'flow-knock',
          requested: [],
          agent: true,
          kind: 'mirror',
          name: 'Dee',
          via: 'key',
        },
      ],
    ]);
  });

  it('sends admit and deny to the engine when another device runs the door', async () => {
    const { session } = await hostSession();
    const flow = stubFlow();
    const admissions = admissionsFor(session, flow, roomWith({ door: false }));

    await admissions.admit('p2');
    await admissions.deny('p3');
    expect(flow.commands).toEqual([
      { type: 'admit', peer: 'p2' },
      { type: 'deny', peer: 'p3' },
    ]);
  });
});
