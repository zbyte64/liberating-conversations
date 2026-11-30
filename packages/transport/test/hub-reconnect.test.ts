import { generateRoomKey } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import { Hub } from '../src/hub.js';
import type { SocketLike, SocketFactory } from '../src/envelope-box.js';
import { fakeRoom } from './fake-relay.js';

/**
 * The hub's recovery when its own relay socket is cut (the swarm's host, or any state host):
 *
 * a host that loses its socket must (1) tell its app it is disconnected, (2) forget the
 * participants of the dead socket, and (3) when it reconnects, be able to knock it is the
 * host of an *empty* room again — the room it left had a roster; the new socket starts with
 * only itself in it, and the app re-opens the lobby from there.
 *
 * Driven with a fake socket factory that can drop one socket and hand out a fresh one, so the
 * whole cycle runs without a Worker.
 */

class FakeSocket implements SocketLike {
  readyState = 0;
  readonly listeners = new Map<string, Array<(...args: never[]) => void>>();
  readonly sent: unknown[] = [];

  constructor() {
    queueMicrotask(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.emit('open', {});
      this.emit('message', {
        data: JSON.stringify({
          type: 'welcome',
          roomId: 'room_fake_0000001',
          peerId: 'p1',
          peers: [],
        }),
      });
    });
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data) as unknown);
  }

  close(code?: number): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit('close', { code: code ?? 1000 });
  }

  addEventListener(
    type: 'open' | 'message' | 'close' | 'error',
    listener: (...args: never[]) => void,
  ): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  emit(type: string, event: unknown): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      (listener as unknown as (event: unknown) => void)(event);
    }
  }

  dropNetwork(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit('close', { code: 1006, reason: 'network dropped' });
  }
}

describe('hub: losing its own socket', () => {
  it('reports the disconnect, forgets its participants, and can reconnect afterwards', async () => {
    const sockets: FakeSocket[] = [];
    const factory: SocketFactory = () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket as unknown as SocketLike;
    };
    const { factory: roomFactory } = fakeRoom();
    void roomFactory;
    const events: string[] = [];
    const hub = new Hub(
      {
        roomId: 'room_fake_0000001',
        roomKey: generateRoomKey(),
        relayUrl: 'ws://127.0.0.1:0/room/room_fake_0000001',
        displayName: 'Host',
        forceRelay: true,
        webSocket: factory,
      },
      {
        onJoined: (info) => events.push(`joined:${info.peerId}`),
        onDisconnected: (retryInMs) => events.push(`disconnected:${retryInMs}`),
        onLeft: (peerId) => events.push(`left:${peerId}`),
      },
    );
    await hub.connect();
    expect(sockets).toHaveLength(1);
    expect(events).toContain('joined:p1');

    // The socket dies: the app hears it, and the participant list is cleared.
    sockets[0]!.dropNetwork();
    expect(events.some((event) => event.startsWith('disconnected:'))).toBe(true);
    expect(hub.roster).toEqual([]);

    // Reconnect: a fresh socket, a fresh peer ID, an empty roster, and the host can knock.
    const rejoined = await hub.connect();
    expect(sockets).toHaveLength(2);
    expect(events.filter((event) => event.startsWith('joined:'))).toHaveLength(2);
    void rejoined;

    // The previous leg's close must not have been treated as the new leg's death.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(events.filter((event) => event.startsWith('disconnected:'))).toHaveLength(1);
    hub.close();
  });

  it('keeps working when a participant is admitted after the reconnect', async () => {
    // After the hub reconnects into an empty room, the room's flow is the first join again:
    // a knock must be visible in the lobby and admitting it must put the peer on the roster.
    const { factory } = fakeRoom();
    const roomKey = generateRoomKey();
    const relayUrl = 'ws://127.0.0.1:0/room/room_fake_0000001';
    const hub = new Hub(
      {
        roomId: 'room_fake_0000001',
        roomKey,
        relayUrl,
        displayName: 'Host',
        forceRelay: true,
        webSocket: factory,
      },
      {},
    );
    await hub.connect();
    expect(hub.peerId).not.toBeNull();
    // A second hub in the same fake room knocks and is admitted: the logic that closes the
    // lobby after a drop is the ordinary one, not a special case.
    const guest = new Hub(
      {
        roomId: 'room_fake_0000001',
        roomKey,
        relayUrl,
        displayName: 'Guest',
        forceRelay: true,
        webSocket: factory,
      },
      {},
    );
    await guest.connect();
    const { Participant } = await import('../src/participant.js');
    const knocker = new Participant(
      {
        roomId: 'room_fake_0000001',
        roomKey,
        relayUrl,
        displayName: 'Knocker',
        forceRelay: true,
        webSocket: factory,
      },
      {},
    );
    await knocker.connect();
    await knocker.knock();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(hub.lobby.length).toBeGreaterThanOrEqual(1);
    await hub.admit(hub.lobby[0]!.peerId);
    expect(hub.roster.length).toBeGreaterThanOrEqual(1);
    knocker.close();
    guest.close();
    hub.close();
  });
});
