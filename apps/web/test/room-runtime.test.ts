/**
 * The room page's composition (`lib/room-runtime.ts`) as granular units: one behaviour per
 * test, over a fake room and a fake wire — no browser and no relay.
 *
 * The suspect this file was written for: in a host-close attempt a *guest* page listed itself
 * as "(host, facilitator)". Every piece was right on its own; the composition was not. These
 * tests pin the composition: who the page says is the state host, what each person's roles
 * read, and what a reload claims.
 *
 * The fake room is the `RoomSession` the page holds, reduced to what the runtime reads: its
 * state (phase, own socket, roster) and its transport (the sealed `app` channel).
 */
import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';

import { applyEvent, createSession, RESILIENCE_TIMING, seatHash } from '@libcon/engine';
import { generateRoomKey } from '@libcon/protocol';

import { FlowSession, planForStructure } from '@libcon/agent-peer';
import {
  attachFlow,
  bannerFor,
  flowLinkFor,
  hostFromElection,
  presenceOf,
  readRejoinContext,
  resumeSeatOf,
  returningHostAction,
  roleOf,
  roleFor,
  roleView,
  selfTitle,
  type Attached,
  type RejoinContext,
  type RuntimeRoom,
  type RuntimeStores,
} from '../src/lib/room-runtime.js';
import { ownerAwayText, ownRoleTitle } from '../src/lib/room-screen/labels.js';
import { memoryOwnerStateStore } from '../src/lib/owner-state.js';
import { memorySessionStore, tokenKey, type RejoinToken } from '../src/lib/rejoin.js';
import type { RoomState } from '../src/lib/room-session.js';
import { agreeFrame } from './frame.js';

/** A seat secret in the form the browser mints (64 lowercase hex). */
const SEAT = 'cd'.repeat(32);

// ------------------------------------------------------------------------- the fakes

/** One body on the fake wire. */
interface WireBody {
  readonly from: string;
  readonly to: string | null;
  readonly body: Record<string, unknown>;
}

/** The room's sealed `app` channel, with the bodies kept for assertions. */
class Wire {
  readonly queue: WireBody[] = [];
  readonly sessions = new Map<
    string,
    { receive(from: string, body: Record<string, unknown>): void }
  >();
  readonly alive = new Set<string>();

  /** One peer's transport: `send` targets a socket, `broadcast` every live peer. */
  transport(peer: string): {
    app(topic: string, payload: Record<string, unknown>): Promise<void>;
    appTo(peer: string, topic: string, payload: Record<string, unknown>): Promise<void>;
  } {
    this.alive.add(peer);
    return {
      app: async (_topic, payload) => {
        for (const target of this.alive) {
          if (target === peer) continue;
          this.queue.push({ from: peer, to: target, body: payload });
        }
      },
      appTo: async (to, _topic, payload) => {
        this.queue.push({ from: peer, to, body: payload });
      },
    };
  }

  /** The peer's process dies: its queue is lost and nothing reaches it again. */
  kill(peer: string): void {
    this.alive.delete(peer);
    this.sessions.delete(peer);
    for (let index = this.queue.length - 1; index >= 0; index -= 1) {
      if (this.queue[index]?.from === peer) this.queue.splice(index, 1);
    }
  }

  flush(): void {
    const batch = this.queue.splice(0);
    for (const entry of batch) {
      if (!this.alive.has(entry.from)) continue;
      this.sessions.get(entry.to as string)?.receive(entry.from, entry.body);
    }
  }

  settle(passes = 12): void {
    for (let pass = 0; pass < passes; pass += 1) {
      if (this.queue.length === 0) return;
      this.flush();
    }
  }

  /** Every body of one type, whichever way it was addressed. */
  of(type: string): WireBody[] {
    return this.queue.filter((entry) => entry.body['type'] === type);
  }
}

/** A storage the runtime can read: the page's localStorage, in a Map. */
function storage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => [...entries.keys()][index] ?? null,
    removeItem: (key) => void entries.delete(key),
    setItem: (key, value) => void entries.set(key, String(value)),
  } as Storage;
}

function stores(): RuntimeStores {
  return { localStorage: storage(), sessionStorage: storage() };
}

const NO_REJOIN: RejoinContext = { previousPeerId: '', restoreOn: false, restored: null };

/** A room as the page holds it: its state (mutable, so a test can drop a peer) and transport. */
interface FakeRoom extends RuntimeRoom {
  readonly state: RoomState;
}

function room(options: {
  readonly ownPeerId: string;
  readonly isHost: boolean;
  readonly roster: ReadonlyArray<{ peerId: string; name: string }>;
  readonly wire: Wire;
}): FakeRoom {
  const state: RoomState = {
    phase: 'admitted',
    isHost: options.isHost,
    door: options.isHost,
    knockOnly: false,
    knockNotice: '',
    name: '',
    errorMessage: '',
    inviteUrl: '',
    ownPeerId: options.ownPeerId,
    relaySockets: options.roster.length,
    relayPeers: options.roster.map((entry) => entry.peerId),
    knocks: [],
    roster: [...options.roster],
    messages: [],
    connectionNote: '',
  };
  return { state, transport: options.wire.transport(options.ownPeerId) };
}

/** The relay reports a peer gone: the room's roster no longer lists it. */
function drop(roomState: FakeRoom, peerId: string): FakeRoom {
  const next: RoomState = {
    ...roomState.state,
    roster: roomState.state.roster.filter((entry) => entry.peerId !== peerId),
    relayPeers: roomState.state.relayPeers?.filter((peer) => peer !== peerId) ?? null,
  };
  return { state: next, transport: roomState.transport };
}

// ------------------------------------------------------------------------- roles

describe('who is the host', () => {
  it('(a) the room creator is the state host', () => {
    const wire = new Wire();
    const attached = attachFlow({
      roomId: 'r1',
      room: room({ ownPeerId: 'h1', isHost: true, roster: [], wire }),
      choice: 'host',
      roomHostPeer: null,
      ownName: 'Hosty',
      context: NO_REJOIN,
      stores: stores(),
      ownerStore: memoryOwnerStateStore(),
    });
    expect(attached.isHostRole).toBe(true);
    expect(attached.roomHost).toBe(true);
    expect(attached.flow.isHost).toBe(true);
    expect(attached.flow.hostPeerId).toBe('h1');
    attached.flow.close();
  });

  it('(b) a guest admitted after the host is a participant before the first heartbeat', () => {
    const wire = new Wire();
    const attached = attachFlow({
      roomId: 'r1',
      room: room({
        ownPeerId: 'g2',
        isHost: false,
        roster: [
          { peerId: 'h1', name: 'Hosty' },
          { peerId: 'g2', name: 'Ada' },
        ],
        wire,
      }),
      choice: 'guest',
      // The page has not learned the host's socket yet: the first heartbeat names it.
      roomHostPeer: null,
      ownName: 'Ada',
      context: NO_REJOIN,
      stores: stores(),
      ownerStore: memoryOwnerStateStore(),
    });
    expect(attached.isHostRole).toBe(false);
    expect(attached.roomHost).toBe(false);
    expect(attached.flow.isHost).toBe(false);
    // Nothing has arrived on the wire at all, and it is already not the host.
    expect(wire.queue).toHaveLength(0);
    expect(roleOf('guest', false)).toBe('participant');
    expect(roleOf(null, false)).toBe('participant');
    attached.flow.close();
  });

  it('(b3) a reloaded tab with a rejoin token is never host, even when the page says it opened a hub', () => {
    // The regression the browser test hit: after `page.reload()` the tab re-opened its room and
    // `RoomSession` reported it as the admitting host (`isHost: true`), so with no explicit
    // choice the runtime made it a state host and it presented itself as the session's host to
    // the person it was rejoining as. A tab carrying a rejoin token is the participant that was
    // there: it never becomes the room's admitting host again.
    expect(roleFor(null, { phase: 'admitted', isHost: true })).toBe('host');
    expect(roleFor(null, { phase: 'admitted', isHost: true }, true)).toBe('guest');
    expect(roleFor('host', { phase: 'admitted', isHost: true }, true)).toBe('guest');
    const attached = attachFlow({
      roomId: 'r1',
      room: room({
        ownPeerId: 'p9',
        isHost: true,
        roster: [{ peerId: 'p9', name: 'Ada' }],
        wire: new Wire(),
      }),
      choice: null,
      roomHostPeer: 'p1',
      ownName: 'Ada',
      context: { previousPeerId: 'p2', restoreOn: false, restored: null },
      stores: stores(),
      ownerStore: memoryOwnerStateStore(),
    });
    expect(attached.isHostRole).toBe(false);
    expect(attached.roomHost).toBe(false);
    expect(attached.flow.isHost).toBe(false);
    attached.flow.close();
  });

  it('(b2) a page that let the session decide still starts as host only when it opened a hub', () => {
    // The room page's own choice is authoritative when it says something; when it does not,
    // `RoomSession`'s answer (which transport it opened) decides — never a heartbeat.
    expect(roleFor(null, { phase: 'admitted', isHost: true })).toBe('host');
    expect(roleFor(null, { phase: 'admitted', isHost: false })).toBe('guest');
    expect(roleFor(null, { phase: 'name', isHost: false })).toBe('guest');
    expect(roleFor('guest', { phase: 'admitted', isHost: true })).toBe('guest');
    expect(roleFor('host', { phase: 'admitted', isHost: false })).toBe('host');
  });

  it('(b4) the room’s creator that heard a promoted deputy attaches as a follower', () => {
    // The page re-opened the room's Hub (so people can be admitted again), but a beat from a
    // promoted deputy arrived before that and the page chose `guest`: an explicit choice is
    // authoritative, so the returning host does not become a second state host.
    const attached = attachFlow({
      roomId: 'r1',
      room: room({ ownPeerId: 'h1', isHost: true, roster: [], wire: new Wire() }),
      choice: 'guest',
      roomHostPeer: null,
      ownName: 'Hosty',
      context: NO_REJOIN,
      stores: stores(),
      ownerStore: memoryOwnerStateStore(),
    });
    expect(attached.roomHost).toBe(false);
    expect(attached.isHostRole).toBe(false);
    expect(attached.flow.isHost).toBe(false);
    attached.flow.close();
  });

  it('(c) a muted chime from an unknown browser does not make a guest the host', () => {
    const wire = new Wire();
    const attached = attachFlow({
      roomId: 'r1',
      room: room({
        ownPeerId: 'g2',
        isHost: false,
        roster: [{ peerId: 'g2', name: 'Ada' }],
        wire,
      }),
      choice: 'guest',
      roomHostPeer: null,
      ownName: 'Ada',
      context: NO_REJOIN,
      stores: stores(),
      ownerStore: memoryOwnerStateStore(),
    });
    // A heartbeat that names this guest as the deputy is not a promotion: it is somebody
    // else's election and it must not flip the role before a heartbeat from the real host.
    attached.flow.receive('g3', { type: 'flow-election', deputy: 'g2', term: 1, heartbeatAt: 1 });
    attached.flow.receive('g3', { type: 'flow-host-elected', peer: 'g3', term: 1 });
    expect(attached.flow.isHost).toBe(false);
    expect(attached.flow.hostPeerId).toBe('g3');
    // And the host this guest follows speaks for its own seat only after a heartbeat from it.
    const view = roleView({
      ownPeerId: 'g2',
      hostPeer: attached.flow.hostPeerId,
      hostName: 'Hosty',
      flow: attached.flow.view(),
      roomHostPeer: null,
      ownName: 'Ada',
    });
    expect(view.stateHost).toBe(false);
    attached.flow.close();
  });

  it('(d) the roster shows the real host as host and the guest as participant', () => {
    const view = roleView({
      ownPeerId: 'g2',
      hostPeer: 'h1',
      hostName: 'Hosty',
      flow: {
        roster: [
          {
            peer: 'h1',
            name: 'Hosty',
            roles: ['host', 'facilitate'],
            agent: false,
            capabilities: [],
          },
          { peer: 'g2', name: 'Ada', roles: [], agent: false, capabilities: [] },
        ],
      },
      roomHostPeer: null,
      ownName: 'Ada',
    });
    const guest = view.entries.find((entry) => entry.you);
    const host = view.entries.find((entry) => entry.peer === 'h1');
    expect(host?.roles).toEqual(expect.arrayContaining(['host', 'state host']));
    // The guest is not a host in any spelling, and carries no facilitator power either.
    expect(guest?.roles).toEqual([]);
    expect(guest?.roles).not.toContain('host');
    expect(guest?.roles).not.toContain('state host');
    expect(guest?.roles).not.toContain('facilitate');
    const attached = selfTitle('participant');
    expect(attached).toBe('participant');
  });

  it('(e) a guest that is elected deputy is still a participant until it promotes', () => {
    const wire = new Wire();
    const host = attachFlow({
      roomId: 'r1',
      room: room({
        ownPeerId: 'h1',
        isHost: true,
        roster: [
          { peerId: 'h1', name: 'Hosty' },
          { peerId: 'g2', name: 'Ada' },
        ],
        wire,
      }),
      choice: 'host',
      roomHostPeer: null,
      ownName: 'Hosty',
      context: NO_REJOIN,
      stores: stores(),
      ownerStore: memoryOwnerStateStore(),
    });
    wire.sessions.set('h1', host.flow);
    wire.settle();
    let now = 1_000;
    // The room's live state: the page's `RoomSession` is what changes as the relay reports.
    let live = room({
      ownPeerId: 'g2',
      isHost: false,
      roster: [
        { peerId: 'h1', name: 'Hosty' },
        { peerId: 'g2', name: 'Ada' },
      ],
      wire,
    });
    const guest = attachFlow({
      roomId: 'r1',
      room: live,
      roomState: () => live.state,
      choice: 'guest',
      roomHostPeer: 'h1',
      ownName: 'Ada',
      context: NO_REJOIN,
      stores: stores(),
      ownerStore: memoryOwnerStateStore(),
      options: { now: () => now },
    });
    wire.sessions.set('g2', guest.flow);
    // The host admits the guest into the session and elects it deputy (the only candidate).
    host.flow.admitPeer('g2', 'Ada');
    host.flow.electDeputy();
    wire.settle();
    expect(host.flow.deputy).toBe('g2');
    // Nominated, not promoted: the guest is still a participant, shown as one.
    expect(guest.flow.isHost).toBe(false);
    expect(guest.flow.deputy).toBe('g2');
    const before = roleView({
      ownPeerId: 'g2',
      hostPeer: guest.flow.hostPeerId,
      hostName: 'Hosty',
      flow: guest.flow.view(),
      roomHostPeer: null,
      ownName: 'Ada',
    });
    expect(before.stateHost).toBe(false);
    // Shown as a participant, whatever the engine's own roster calls it: never a host.
    const me = before.entries.find((entry) => entry.you);
    expect(me?.roles).not.toContain('host');
    expect(me?.roles).not.toContain('state host');
    // The host's socket is gone: the relay's presence confirms it, and the nominee takes over.
    wire.kill('h1');
    live = drop(live, 'h1');
    now += RESILIENCE_TIMING.hostSilenceMs + RESILIENCE_TIMING.presenceGraceMs + 1;
    guest.flow.checkHostLoss();
    expect(guest.flow.isHost).toBe(true);
    const after = roleView({
      ownPeerId: 'g2',
      hostPeer: guest.flow.hostPeerId,
      hostName: 'Ada',
      flow: guest.flow.view(),
      roomHostPeer: null,
      ownName: 'Ada',
    });
    expect(after.stateHost).toBe(true);
    expect(after.entries.find((entry) => entry.you)?.roles).toContain('state host');
    guest.flow.close();
    host.flow.close();
  });
});

describe('the person’s role line', () => {
  const roster = [
    { peer: 'h1', name: 'Dana', roles: ['host'], agent: false, capabilities: ['host:settings'] },
    { peer: 'g2', name: 'Ada', roles: [], agent: false, capabilities: ['contribute'] },
  ];
  it('calls the person with host capabilities host, whether or not their device runs the state', () => {
    expect(
      ownRoleTitle({
        ownPeerId: 'h1',
        view: { acting: null, roomHost: 'h1', roster, canHost: true },
      }),
    ).toBe('host');
    // The room's owner is the host even before their host capabilities are on the roster.
    expect(
      ownRoleTitle({
        ownPeerId: 'h1',
        view: { acting: null, roomHost: 'h1', roster, canHost: false },
      }),
    ).toBe('host');
    // A browser that runs the session but holds only participant scopes is not a host.
    expect(
      ownRoleTitle({
        ownPeerId: 'g2',
        view: { acting: null, roomHost: 'h1', roster, canHost: false },
      }),
    ).toBe('participant');
  });
  it('names the acting host and the owner they cover for', () => {
    expect(
      ownRoleTitle({
        ownPeerId: 'g2',
        view: { acting: 'g2', roomHost: 'h1', roster, canHost: true },
      }),
    ).toBe('hosting while Dana is away');
  });
  it('leaves everybody else a participant', () => {
    expect(
      ownRoleTitle({
        ownPeerId: 'g2',
        view: { acting: null, roomHost: 'h1', roster, canHost: false },
      }),
    ).toBe('participant');
  });
});

describe('the roster the role view shows', () => {
  it('names the host from the socket its beats arrive from', () => {
    // A heartbeat is the host's own: the socket it arrives from is the room's state host, and
    // a replica's own `hostPeerId` (its _resilient address) never contradicts that.
    expect(hostFromElection('p1', { type: 'flow-election', deputy: 'p2' })).toBe('p1');
    expect(hostFromElection('p2', { type: 'flow-election', deputy: null })).toBe('p2');
    // Only a beat answers this question: a command, a snapshot or a promotion is not evidence
    // of who holds the session (the promotion is, but the new host's first beat follows it).
    expect(hostFromElection('p1', { type: 'flow-event' })).toBeNull();
    expect(hostFromElection('', { type: 'flow-election' })).toBeNull();
  });
  it('lists the person reading even before their roster entry arrives', () => {
    const view = roleView({
      ownPeerId: 'g2',
      hostPeer: 'h1',
      hostName: 'Hosty',
      flow: {
        roster: [{ peer: 'h1', name: 'Hosty', roles: ['host'], agent: false, capabilities: [] }],
      },
      roomHostPeer: null,
      ownName: 'Ada',
    });
    const me = view.entries.find((entry) => entry.you);
    expect(me?.name).toBe('Ada');
    expect(me?.roles).toEqual([]);
    expect(view.stateHost).toBe(false);
  });

  it('adds the state host when the roster has no entry for it yet', () => {
    const view = roleView({
      ownPeerId: 'g2',
      hostPeer: 'h1',
      hostName: 'Hosty',
      flow: { roster: [] },
      roomHostPeer: null,
      ownName: 'Ada',
    });
    expect(view.entries.find((entry) => entry.peer === 'h1')?.roles).toContain('state host');
    expect(view.hostName).toBe('Hosty');
  });

  it('marks the room’s admitting host as host, from the room’s own roster', () => {
    const view = roleView({
      ownPeerId: 'g2',
      hostPeer: 'h1',
      hostName: 'Hosty',
      flow: {
        roster: [
          { peer: 'h1', name: 'Hosty', roles: [], agent: false, capabilities: [] },
          { peer: 'g2', name: 'Ada', roles: [], agent: false, capabilities: [] },
        ],
      },
      roomHostPeer: 'h9',
      ownName: 'Ada',
    });
    expect(view.entries.some((entry) => entry.peer === 'h9')).toBe(false);
    expect(view.roomHost).toBe(false);
  });

  it('reports the page’s own seat when a migration moves the state host', () => {
    const view = roleView({
      ownPeerId: 'g2',
      hostPeer: 'g2',
      hostName: 'Ada',
      flow: {
        roster: [
          { peer: 'g2', name: 'Ada', roles: [], agent: false, capabilities: [] },
          { peer: 'g3', name: 'Bo', roles: [], agent: false, capabilities: [] },
        ],
      },
      roomHostPeer: 'h1',
      ownName: 'Ada',
    });
    expect(view.stateHost).toBe(true);
    expect(view.entries.find((entry) => entry.you)).toEqual({
      peer: 'g2',
      name: 'Ada',
      roles: ['state host'],
      you: true,
      agent: false,
    });
    // Bo, a survivor, shows the state host as g2 and is not one itself.
    const other = roleView({
      ownPeerId: 'g3',
      hostPeer: 'g2',
      hostName: 'Ada',
      flow: {
        roster: [
          { peer: 'g2', name: 'Ada', roles: [], agent: false, capabilities: [] },
          { peer: 'g3', name: 'Bo', roles: [], agent: false, capabilities: [] },
        ],
      },
      roomHostPeer: 'h1',
      ownName: 'Bo',
    });
    expect(other.stateHost).toBe(false);
    expect(other.hostPeer).toBe('g2');
  });
});

describe('the owner away banner, as the page words it', () => {
  it('names the owner and the successor, and counts the grace down in whole seconds', () => {
    const text = ownerAwayText({
      ownerName: 'Dana',
      successorName: 'Ana',
      acting: false,
      graceRemainingMs: 5_200,
    });
    expect(text).toBe('Dana left. Ana takes over in 6 s.');
  });

  it('says who is hosting once the acting host stands in', () => {
    const text = ownerAwayText({
      ownerName: 'Dana',
      successorName: 'Ana',
      acting: true,
      graceRemainingMs: 0,
    });
    expect(text).toBe('Ana is hosting while Dana is away.');
  });

  it('never shows a peer id for a host the roster has no name for', () => {
    const view = roleView({
      ownPeerId: 'g2',
      hostPeer: 'p-host-7f3a',
      hostName: '',
      flow: { roster: [] },
      roomHostPeer: null,
      ownName: 'Ada',
    });
    const host = view.entries.find((entry) => entry.peer === 'p-host-7f3a');
    // No name is better than a made-up one: the banner says "The session host" instead.
    expect(host?.name).toBe('');
    expect(view.hostName).not.toContain('p-host-7f3a');
  });
});

describe('presence and the wire', () => {
  it('includes the other sockets the relay lists, not only the admitted roster', () => {
    const peers = presenceOf(
      {
        roster: [{ peerId: 'h1', name: 'Hosty' }],
        relayPeers: ['h1', 'g2', 'g9'],
      },
      'h1',
    );
    expect(peers.map((peer) => peer.peer)).toEqual(['g2', 'g9']);
  });

  it('ranks the room’s roster without the host itself', () => {
    const peers = presenceOf(
      {
        roster: [
          { peerId: 'h1', name: 'Hosty' },
          { peerId: 'g2', name: 'Ada' },
          { peerId: 'g3', name: 'Bo' },
        ],
      },
      'h1',
    );
    expect(peers.map((peer) => peer.peer)).toEqual(['g2', 'g3']);
    expect(peers.every((peer) => peer.kind === 'browser' && peer.stable)).toBe(true);
  });

  it('sends a targeted body to its socket and a broadcast to the room', async () => {
    const wire = new Wire();
    const link = flowLinkFor(wire.transport('h1') as never);
    // A host's room: its own send is one to a peer and one to the room, and neither is the
    // host's own copy (the hub does not echo a sender's bodies back).
    wire.alive.add('g2');
    link.send('g2', { type: 'flow-snapshot-request' });
    link.broadcast({ type: 'flow-election' });
    // The page's transport methods are promises; the link fires them and moves on.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(
      wire.queue.filter((entry) => entry.body['type'] === 'flow-snapshot-request'),
    ).toHaveLength(1);
    expect(wire.queue.filter((entry) => entry.body['type'] === 'flow-election')).toHaveLength(1);
  });

  it('a participant’s broadcast goes room-wide, not to the hub alone', async () => {
    const calls: string[] = [];
    const link = flowLinkFor({
      app: async () => void calls.push('app'),
      appTo: async () => void calls.push('appTo'),
      appAll: async () => void calls.push('appAll'),
    });
    // A promoted host's first beat must reach every survivor before anyone re-admits it: the
    // room-wide send, never the hub-addressed one.
    link.broadcast({ type: 'flow-host-elected' });
    link.send('g2', { type: 'flow-snapshot' });
    expect(calls).toEqual(['appAll', 'appTo']);
  });
});

describe('a returning host', () => {
  const token = (secret: string | undefined): RejoinToken => ({
    peerId: 'h1',
    name: 'Ada',
    at: 1,
    ...(secret !== undefined ? { secret } : {}),
  });

  it('rejoins the live session when it hosted this room and holds the seat secret', () => {
    expect(returningHostAction({ hostedHere: true, token: token(SEAT) })).toBe('rejoin');
  });

  it('sets the room up again when it cannot prove the seat (no secret kept)', () => {
    expect(returningHostAction({ hostedHere: true, token: token(undefined) })).toBe('set-up');
    expect(returningHostAction({ hostedHere: true, token: null })).toBe('set-up');
  });

  it('sets the room up for a browser that never hosted this room', () => {
    expect(returningHostAction({ hostedHere: false, token: token(SEAT) })).toBe('set-up');
  });
});

describe('the resume seat a returning tab knocks with', () => {
  it('is the hash of the stored secret, never the secret itself', () => {
    const resume = resumeSeatOf({
      previousPeerId: 'p2',
      previousSecret: SEAT,
      restoreOn: false,
      restored: null,
    });
    expect(resume).toBe(seatHash(SEAT));
    expect(resume).not.toBe(SEAT);
  });

  it('is absent when the tab kept no secret', () => {
    expect(
      resumeSeatOf({ previousPeerId: 'p2', restoreOn: false, restored: null }),
    ).toBeUndefined();
  });
});

describe('rejoin and the degradation banner', () => {
  it('(f) on reload the stored token produces flow-identity and a snapshot request', async () => {
    const wire = new Wire();
    const runtimeStores = stores();
    runtimeStores.localStorage?.setItem(
      tokenKey('r1'),
      JSON.stringify({ peerId: 'g2', name: 'Ada', at: 1, secret: SEAT }),
    );
    const context = await readRejoinContext({
      roomId: 'r1',
      stores: runtimeStores,
      store: memorySessionStore(),
    });
    expect(context.previousPeerId).toBe('g2');
    const attached = attachFlow({
      roomId: 'r1',
      room: room({
        ownPeerId: 'g9',
        isHost: false,
        roster: [
          { peerId: 'h1', name: 'Hosty' },
          { peerId: 'g9', name: 'Ada' },
        ],
        wire,
      }),
      choice: 'guest',
      roomHostPeer: 'h1',
      ownName: 'Ada',
      context,
      stores: runtimeStores,
      ownerStore: memoryOwnerStateStore(),
    });
    const identity = wire.of('flow-identity');
    expect(identity).toHaveLength(1);
    expect(identity[0]?.body['previous']).toBe('g2');
    expect(identity[0]?.body['peer']).toBe('g9');
    // The claim carries the seat secret: the room checks it against the seat it recorded.
    expect(identity[0]?.body['secret']).toBe(SEAT);
    expect(wire.of('flow-snapshot-request').length).toBeGreaterThanOrEqual(1);
    // The token is not overwritten until the session lists this socket: an early reload must
    // keep the previous identity rather than storing a socket the room never confirmed.
    expect(runtimeStores.localStorage?.getItem(tokenKey('r1'))).toContain('"peerId":"g2"');
    const base = createSession({ sessionId: 'r1', stateHost: 'h1' });
    const joined = applyEvent(
      base,
      {
        type: 'memberJoined',
        member: {
          peer: 'g9',
          name: 'Ada',
          capabilities: ['observe', 'contribute'],
          agent: false,
          joinedAt: 1,
          seat: seatHash(SEAT),
        },
      },
      2,
    );
    const state = { ...joined, seq: 2 };
    attached.flow.receive('h1', {
      type: 'flow-snapshot',
      snapshot: { seq: 2, at: 2, state },
    });
    // The new socket is the identity this tab now has, for the next reload.
    expect(runtimeStores.localStorage?.getItem(tokenKey('r1'))).toContain('g9');
    attached.flow.close();
  });

  it('keeps the owner’s last committed state sealed, restores it alone, and clears it at the end', async () => {
    const runtimeStores = stores();
    const ownerStore = memoryOwnerStateStore();
    const roomKey = generateRoomKey();
    let now = 1_000;
    const wire = new Wire();
    const host = attachFlow({
      roomId: 'r1',
      room: room({
        ownPeerId: 'h1',
        isHost: true,
        roster: [{ peerId: 'h1', name: 'Hosty' }],
        wire,
      }),
      choice: 'host',
      roomHostPeer: null,
      ownName: 'Hosty',
      context: NO_REJOIN,
      owner: true,
      stores: runtimeStores,
      roomKey,
      ownerStore,
      options: { now: () => now },
    });
    wire.sessions.set('h1', host.flow);
    // The host's own socket is in the session at once, so its token is confirmed and kept.
    expect(runtimeStores.localStorage?.getItem(tokenKey('r1'))).toContain('"peerId":"h1"');
    host.flow.command(build.startString(planForStructure('1-2-4-all')));
    agreeFrame(host.flow);
    host.flow.saveNote('notes', 'Hosty’s saved card');
    for (let attempt = 0; attempt < 20 && !ownerStore.records.has('r1'); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const record = ownerStore.records.get('r1');
    expect(record).toBeDefined();
    expect(JSON.stringify(record)).not.toContain('Hosty’s saved card');
    const saved = await ownerStore.load('r1', roomKey);
    expect(saved?.state.current?.structureId).toBe('1-2-4-all');
    host.flow.close();

    const reloadedRoom = room({
      ownPeerId: 'h9',
      isHost: true,
      roster: [{ peerId: 'h9', name: 'Hosty' }],
      wire,
    });
    runtimeStores.localStorage?.setItem(
      tokenKey('r1'),
      JSON.stringify({ peerId: 'h1', name: 'Hosty', at: 1, secret: host.seat }),
    );
    const reloaded = attachFlow({
      roomId: 'r1',
      room: reloadedRoom,
      choice: 'host',
      roomHostPeer: null,
      ownName: 'Hosty',
      context: {
        previousPeerId: 'h1',
        previousSecret: host.seat,
        restoreOn: false,
        restored: null,
      },
      owner: true,
      stores: runtimeStores,
      roomKey,
      ownerStore,
      options: { now: () => now },
    });
    for (let attempt = 0; attempt < 20 && reloaded.flow.state.current === null; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    // The snapshot is in the view before any live host answers, so a reload never falls back
    // to "Start the session".
    expect(reloaded.flow.state.current?.structureId).toBe('1-2-4-all');
    expect(reloaded.flow.view().stepTitle).toBe('1 — Think alone');
    now += 4_800;
    reloaded.flow.checkHostLoss();
    expect(reloaded.flow.isHost).toBe(true);
    expect(
      reloaded.flow.state.artifacts.some((artifact) => artifact.text === 'Hosty’s saved card'),
    ).toBe(true);
    expect(reloaded.flow.state.roomHost).toBe('h9');
    // Only now that the session lists the new socket is the browser's token updated.
    expect(runtimeStores.localStorage?.getItem(tokenKey('r1'))).toContain('"peerId":"h9"');
    // End the session: the saved copy goes with it.
    reloaded.flow.command(build.finishStructure());
    for (let attempt = 0; attempt < 20 && ownerStore.records.has('r1'); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(reloaded.flow.state.stopped).toBe(true);
    expect(ownerStore.records.has('r1')).toBe(false);
    reloaded.flow.close();
  });

  it('a reload with no stored seat secret makes no identity claim (nothing to prove it with)', async () => {
    const wire = new Wire();
    const runtimeStores = stores();
    runtimeStores.localStorage?.setItem(
      tokenKey('r1'),
      JSON.stringify({ peerId: 'g2', name: 'Ada', at: 1 }),
    );
    const context = await readRejoinContext({
      roomId: 'r1',
      stores: runtimeStores,
      store: memorySessionStore(),
    });
    const attached = attachFlow({
      roomId: 'r1',
      room: room({
        ownPeerId: 'g9',
        isHost: false,
        roster: [
          { peerId: 'h1', name: 'Hosty' },
          { peerId: 'g9', name: 'Ada' },
        ],
        wire,
      }),
      choice: 'guest',
      roomHostPeer: 'h1',
      ownName: 'Ada',
      context,
      stores: runtimeStores,
      ownerStore: memoryOwnerStateStore(),
    });
    expect(wire.of('flow-identity')).toHaveLength(0);
    attached.flow.close();
  });

  it('says nothing about the host while the session is fresh', () => {
    const wire = new Wire();
    let now = 5_000;
    const attached = attachFlow({
      roomId: 'r1',
      room: room({
        ownPeerId: 'g2',
        isHost: false,
        roster: [{ peerId: 'h1', name: 'Hosty' }],
        wire,
      }),
      choice: 'guest',
      roomHostPeer: 'h1',
      ownName: 'Ada',
      context: NO_REJOIN,
      stores: stores(),
      ownerStore: memoryOwnerStateStore(),
      options: { now: () => now },
    });
    expect(bannerFor(attached.flow)).toBeNull();
    attached.flow.checkHostLoss();
    now += RESILIENCE_TIMING.hostSilenceMs + 1;
    attached.flow.checkHostLoss();
    const banner = bannerFor(attached.flow);
    expect(banner?.degraded).toBe(true);
    expect(banner?.host).toBe('h1');
    expect(banner?.silentForMs).toBeGreaterThanOrEqual(RESILIENCE_TIMING.hostSilenceMs);
    attached.flow.close();
  });

  it('a reloaded tab that never joined sends no identity claim', async () => {
    const runtimeStores = stores();
    const context = await readRejoinContext({
      roomId: 'r1',
      stores: runtimeStores,
      store: memorySessionStore(),
    });
    expect(context).toEqual({ previousPeerId: '', restoreOn: false, restored: null });
    const wire = new Wire();
    const attached = attachFlow({
      roomId: 'r1',
      room: room({ ownPeerId: 'g2', isHost: false, roster: [], wire }),
      choice: 'guest',
      roomHostPeer: 'h1',
      ownName: 'Ada',
      context,
      stores: runtimeStores,
      ownerStore: memoryOwnerStateStore(),
    });
    expect(wire.of('flow-identity')).toHaveLength(0);
    attached.flow.close();
  });

  it('offers the opt-in restore only when the browser turned it on', async () => {
    const runtimeStores = stores();
    const store = memorySessionStore();
    await store.save({ roomId: 'r1', savedAt: 1, state: { stepTitle: 'Step 2' } });
    const off = await readRejoinContext({ roomId: 'r1', stores: runtimeStores, store });
    expect(off.restoreOn).toBe(false);
    expect(off.restored).toBeNull();
    runtimeStores.localStorage?.setItem('libcon.restore.r1', 'on');
    const on = await readRejoinContext({ roomId: 'r1', stores: runtimeStores, store });
    expect(on.restoreOn).toBe(true);
    expect(on.restored?.state).toEqual({ stepTitle: 'Step 2' });
  });

  it('is a FlowSession the page can drive', () => {
    const wire = new Wire();
    const attached = attachFlow({
      roomId: 'r1',
      room: room({ ownPeerId: 'h1', isHost: true, roster: [], wire }),
      choice: 'host',
      roomHostPeer: null,
      ownName: 'Hosty',
      context: NO_REJOIN,
      stores: stores(),
      ownerStore: memoryOwnerStateStore(),
    });
    expect(attached.flow).toBeInstanceOf(FlowSession);
    attached.flow.command(build.startString(planForStructure('1-2-4-all')));
    agreeFrame(attached.flow);
    expect(attached.flow.view().started).toBe(true);
    attached.flow.close();
  });
});

describe('a migration, as the page sees it', () => {
  it('(g) the survivor’s derived host names the promoted person, not its old socket', () => {
    const wire = new Wire();
    const roster = [
      { peerId: 'p1', name: 'Hosty' },
      { peerId: 'p2', name: 'Ada' },
      { peerId: 'p3', name: 'Bo' },
    ];
    // The room's roster as the page holds it, without the departed host: the relay reported it
    // gone, and the promoted browser is a member under its own socket.
    const roomState: RoomState = {
      phase: 'admitted',
      isHost: false,
      door: false,
      knockOnly: false,
      knockNotice: '',
      name: 'Bo',
      errorMessage: '',
      inviteUrl: '',
      ownPeerId: 'p3',
      relaySockets: 2,
      relayPeers: ['p2', 'p3'],
      knocks: [],
      roster: roster.filter((entry) => entry.peerId !== 'p1'),
      messages: [],
      connectionNote: '',
    };
    const attached = attachFlow({
      roomId: 'r1',
      room: { state: roomState, transport: wire.transport('p3') },
      choice: 'guest',
      roomHostPeer: 'p1',
      ownName: 'Bo',
      context: NO_REJOIN,
      stores: stores(),
      ownerStore: memoryOwnerStateStore(),
    });
    try {
      // The head of the page: the socket a heartbeat arrives from is the room's state host, and a
      // beat from another socket moves this page (and its replica) to it.
      let elected = '';
      const heads = (from: string, body: Record<string, unknown>): void => {
        const named = hostFromElection(from, body, {
          host: elected,
          follow: (peer) => attached.flow.follow(peer),
        });
        if (named !== null) elected = named;
        attached.flow.receive(from, body);
      };
      // A heartbeat from the host the room has, then a nomination of Ada as deputy.
      heads('p1', { type: 'flow-election', deputy: 'p2', term: 1, heartbeatAt: 1 });
      expect(elected).toBe('p1');
      // Ada promotes itself (its own beats follow the promotion): they arrive from Ada's
      // socket, and the page must switch to it.
      heads('p2', { type: 'flow-election', deputy: null, term: 2, heartbeatAt: 2 });
      expect(elected).toBe('p2');
      // What the survivor's role line says: the state host is Ada, by her display name, and
      // her roster entry carries the state-host role — never this page's own socket (`p3`),
      // which is what a replica's `_resilient` address would have said.
      const view = roleView({
        ownPeerId: 'p3',
        hostPeer: elected,
        hostName: roster.find((entry) => entry.peerId === elected)?.name ?? '',
        flow: null,
        roomHostPeer: 'p1',
        ownName: 'Bo',
      });
      expect(view.hostPeer).toBe('p2');
      expect(view.hostName).toBe('Ada');
      expect(view.stateHost).toBe(false);
      expect(view.entries.find((entry) => entry.peer === 'p2')?.roles).toContain('state host');
      expect(view.entries.find((entry) => entry.you)?.roles).not.toContain('state host');
      // The follower's own replica never points at itself or at the dead socket.
      expect(attached.flow.hostPeerId).toBe('p2');
    } finally {
      attached.flow.close();
    }
  });
});

describe('the owner away check reads the relay, not the roster', () => {
  // The hub is never in its own roster: a guest's page lists the admitted members only. The
  // relay's presence list is what says the owner is still connected.
  const roster = [
    { peerId: 'p2', name: 'Ada' },
    { peerId: 'p3', name: 'Bo' },
  ];
  function guestPage(relayPeers: readonly string[] | null): Attached {
    const roomState: RoomState = {
      phase: 'admitted',
      isHost: false,
      door: false,
      knockOnly: false,
      knockNotice: '',
      name: 'Bo',
      errorMessage: '',
      inviteUrl: '',
      ownPeerId: 'p3',
      relaySockets: relayPeers?.length ?? 0,
      relayPeers,
      knocks: [],
      roster,
      messages: [],
      connectionNote: '',
    };
    return attachFlow({
      roomId: 'r1',
      room: { state: roomState, transport: new Wire().transport('p3') },
      choice: 'guest',
      roomHostPeer: 'p1',
      ownName: 'Bo',
      context: NO_REJOIN,
      stores: stores(),
      ownerStore: memoryOwnerStateStore(),
    });
  }

  it('the owner the relay still lists is not away, though the roster leaves it out', () => {
    const attached = guestPage(['p1', 'p2', 'p3']);
    try {
      expect(attached.flow.ownerAway()).toBeNull();
    } finally {
      attached.flow.close();
    }
  });

  it('the owner the relay no longer lists is away, and nothing has reported presence yet is not', () => {
    const gone = guestPage(['p2', 'p3']);
    const unknown = guestPage(null);
    try {
      expect(gone.flow.ownerAway()).not.toBeNull();
      expect(unknown.flow.ownerAway()).toBeNull();
    } finally {
      gone.flow.close();
      unknown.flow.close();
    }
  });
});
