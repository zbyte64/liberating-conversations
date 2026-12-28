import { describe, expect, it } from 'vitest';

import { fixedClock } from '@libcon/engine';

import { memoryRoomEnvironment, memoryStorage } from './memory-environment.js';
import { RoomController } from './RoomController.svelte.js';
import { factoryFor, ROOM_ID, ROOM_KEY, type FakeTransport } from './controller/fake-transport.js';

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
      expect(controller.flowView?.frame?.status).toBe('open');
      controller.actions.dispatch({ type: 'answerFrame', option: 'agree' });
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
