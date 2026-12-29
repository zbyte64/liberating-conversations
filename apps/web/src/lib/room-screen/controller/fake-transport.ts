/**
 * The fake transport and session factory the room-controller tests drive: a hub-like transport
 * that records every call and hands events to the session, so the pieces run without a socket.
 */
import {
  RoomSession,
  type KnockEntry,
  type RoomTransport,
  type RosterEntry,
  type TransportEvents,
} from '#lib/room-session';

import type { RoomSessionFactory } from '../RoomController.svelte.js';

export const ROOM_ID = 'room_fake_0000001';
export const ROOM_KEY = 'A'.repeat(43);

export class FakeTransport implements RoomTransport {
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

  setKnockEpoch(epoch: number): void {
    this.calls.push(`setKnockEpoch:${epoch}`);
  }

  close(): void {
    this.calls.push('close');
  }
}

export function factoryFor(transports: FakeTransport[]): RoomSessionFactory {
  return (_setup, options) =>
    new RoomSession({
      name: options.name,
      ...(options.inviteUrl !== undefined ? { inviteUrl: options.inviteUrl } : {}),
      ...(options.knockOnly === true ? { knockOnly: true } : {}),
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
