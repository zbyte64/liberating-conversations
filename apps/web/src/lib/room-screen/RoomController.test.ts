import { describe, expect, it } from 'vitest';

import { fixedClock } from '@libcon/engine';

import {
  RoomSession,
  type KnockEntry,
  type RoomTransport,
  type RosterEntry,
  type TransportEvents,
} from '#lib/room-session';

import { memoryRoomEnvironment, memoryStorage } from './memory-environment.js';
import { RoomController, type RoomSessionFactory } from './RoomController.svelte.js';

const ROOM_ID = 'room_fake_0000001';
const ROOM_KEY = 'A'.repeat(43);

class FakeTransport implements RoomTransport {
  readonly role: 'host' | 'participant';
  readonly events: TransportEvents;
  readonly calls: string[] = [];
  readonly peerId = 'p1';
  #knocks: KnockEntry[] = [];
  #members: RosterEntry[] = [];

  constructor(role: 'host' | 'participant', events: TransportEvents) {
    this.role = role;
    this.events = events;
  }

  async connect(): Promise<{ peerId: string; roomId: string; peers?: readonly string[] }> {
    this.calls.push('connect');
    this.events.onJoined?.({ peerId: this.peerId, roomId: ROOM_ID });
    return { peerId: this.peerId, roomId: ROOM_ID, peers: [] };
  }

  async knock(): Promise<void> {
    this.calls.push('knock');
  }

  async chat(text: string): Promise<void> {
    this.calls.push(`chat:${text}`);
  }

  async admit(peerId: string): Promise<void> {
    this.calls.push(`admit:${peerId}`);
    this.#members = [...this.#members, { peerId, name: peerId }];
  }

  async deny(peerId: string): Promise<void> {
    this.calls.push(`deny:${peerId}`);
    this.#knocks = this.#knocks.filter((knock) => knock.peerId !== peerId);
  }

  lobby(): readonly KnockEntry[] {
    return this.#knocks;
  }

  members(): readonly RosterEntry[] {
    return this.#members;
  }

  app(topic: string, payload: Record<string, unknown>): Promise<void> {
    this.calls.push(`app:${topic}:${String(payload['type'])}`);
    return Promise.resolve();
  }

  appTo(
    peerId: string,
    topic: string,
    payload: Record<string, unknown>,
  ): Promise<{ delivered: boolean }> {
    this.calls.push(`appTo:${peerId}:${topic}:${String(payload['type'])}`);
    return Promise.resolve({ delivered: true });
  }

  appAll(topic: string, payload: Record<string, unknown>): Promise<void> {
    this.calls.push(`appAll:${topic}:${String(payload['type'])}`);
    return Promise.resolve();
  }

  removeMember(peerId: string): void {
    this.calls.push(`remove:${peerId}`);
  }

  openDoor(members: readonly RosterEntry[]): void {
    this.calls.push(`openDoor:${members.map((member) => member.peerId).join(',')}`);
  }

  closeDoor(): void {
    this.calls.push('closeDoor');
  }

  close(): void {
    this.calls.push('close');
  }
}

function factoryFor(transports: FakeTransport[]): RoomSessionFactory {
  return (_setup, options) =>
    new RoomSession({
      name: options.name,
      ...(options.inviteUrl !== undefined ? { inviteUrl: options.inviteUrl } : {}),
      host: {
        ...(options.onRememberName ? { rememberName: options.onRememberName } : {}),
        ...(options.onRememberHosting ? { rememberHosting: options.onRememberHosting } : {}),
      },
      create: (role, events) => {
        const transport = new FakeTransport(role, events);
        transports.push(transport);
        return transport;
      },
    });
}

describe('RoomController', () => {
  it('starts as the room host, attaches the flow, and updates its view on start', async () => {
    const transports: FakeTransport[] = [];
    const environment = memoryRoomEnvironment({
      roomId: ROOM_ID,
      origin: 'https://app.test',
      localStorage: memoryStorage({ 'libcon.displayName': 'Hosty' }),
      roomKey: ROOM_KEY,
      createdHere: true,
    });
    const controller = new RoomController({
      environment,
      clock: fixedClock(1_000),
      sessionFactory: factoryFor(transports),
    });
    try {
      await controller.start();
      expect(controller.phase).toBe('admitted');
      expect(controller.room.phase).toBe('admitted');
      expect(controller.room.isHost).toBe(true);
      expect(controller.flowView).not.toBeNull();
      expect(controller.flowView?.started).toBe(false);
      expect(controller.actions.ownPeerId).toBe('p1');
      expect(transports[0]?.role).toBe('host');

      controller.startSession();
      expect(controller.flowView?.started).toBe(true);
      expect(controller.flowView?.stepTitle).toBe('1 — Think alone');
    } finally {
      controller.destroy();
    }
  });

  it('opens as a participant, waits at the door, and attaches the flow once admitted', async () => {
    const transports: FakeTransport[] = [];
    const environment = memoryRoomEnvironment({
      roomId: ROOM_ID,
      origin: 'https://app.test',
      localStorage: memoryStorage(),
      roomKey: ROOM_KEY,
    });
    const controller = new RoomController({
      environment,
      clock: fixedClock(1_000),
      sessionFactory: factoryFor(transports),
    });
    try {
      await controller.start();
      expect(controller.phase).toBe('name');
      controller.setName('Guesty');
      controller.chooseRole(false);
      await controller.startForm({ preventDefault() {} } as SubmitEvent);
      expect(controller.phase).toBe('lobby');
      expect(transports[0]?.role).toBe('participant');
      expect(controller.flowView).toBeNull();

      transports[0]?.events.onAdmitted?.();
      expect(controller.phase).toBe('admitted');
      expect(controller.flowView).not.toBeNull();
      expect(controller.actions.ownPeerId).toBe('p1');
    } finally {
      controller.destroy();
    }
  });
});
