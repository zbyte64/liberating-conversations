import { describe, expect, it } from 'vitest';

import { fixedClock } from '@libcon/engine';
import { knockKeyOf } from '@libcon/protocol';
import { knockRefusalSentence } from '#lib/room/refusal';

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

describe('knock-only invites in the controller (ADR 0070)', () => {
  it('derives the copyable knock link from the room key and knock epoch, and rotates it', async () => {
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
      const first = await knockKeyOf(ROOM_KEY, 0);
      await expect.poll(() => controller.knockUrl).toBe(`https://app.test/r/${ROOM_ID}#n=${first}`);
      expect(controller.sessionState?.knockEpoch).toBe(0);
      expect(transports[0]?.calls).toContain('setKnockEpoch:0');

      controller.actions.dispatch({ type: 'rotateKnockLink' });
      const second = await knockKeyOf(ROOM_KEY, 1);
      await expect
        .poll(() => controller.knockUrl)
        .toBe(`https://app.test/r/${ROOM_ID}#n=${second}`);
      expect(controller.sessionState?.knockEpoch).toBe(1);
      expect(transports[0]?.calls).toContain('setKnockEpoch:1');
    } finally {
      controller.destroy();
    }
  });

  it('opens a knock-only link as a visitor, not a host, and says its name is public to the link', async () => {
    const transports: FakeTransport[] = [];
    const environment = memoryRoomEnvironment({
      roomId: ROOM_ID,
      origin: 'https://app.test',
      roomKey: null,
      knockKey: 'n'.repeat(43),
    });
    const controller = new RoomController({
      environment,
      clock: fixedClock(1_000),
      sessionFactory: factoryFor(transports),
    });
    try {
      await controller.start();
      expect(controller.phase).toBe('name');
      expect(controller.room.knockOnly).toBe(true);
      expect(controller.isHost).toBe(false);
      controller.setName('Visitor');
      controller.chooseRole(false);
      await controller.startForm({ preventDefault() {} } as SubmitEvent);
      expect(controller.phase).toBe('lobby');
      expect(transports[0]?.role).toBe('participant');
    } finally {
      controller.destroy();
    }
  });

  it('shows the busy message when a knock-only knock is refused lobby-full', async () => {
    const transports: FakeTransport[] = [];
    const environment = memoryRoomEnvironment({
      roomId: ROOM_ID,
      origin: 'https://app.test',
      roomKey: null,
      knockKey: 'n'.repeat(43),
    });
    const controller = new RoomController({
      environment,
      clock: fixedClock(1_000),
      sessionFactory: factoryFor(transports),
    });
    try {
      await controller.start();
      controller.setName('Visitor');
      controller.chooseRole(false);
      await controller.startForm({ preventDefault() {} } as SubmitEvent);
      transports[0]?.events.onKnockRefusal?.('lobby-full');
      // The refusal is sealed under the knock key, so it is advisory: the page shows the
      // notice and stays in the lobby, still knocking.
      expect(controller.phase).toBe('lobby');
      expect(controller.room.knockNotice).toBe(knockRefusalSentence('lobby-full'));
      expect(knockRefusalSentence('lobby-full')).toBe(
        "This group's door is busy. Try again later.",
      );
    } finally {
      controller.destroy();
    }
  });
});

describe('per-group identity in the controller (ADR 0069)', () => {
  it('chooses a device key through the controller, persists the kind and binds the host key', async () => {
    const transports: FakeTransport[] = [];
    const localStorage = memoryStorage({ 'libcon.displayName': 'Hosty' });
    const environment = memoryRoomEnvironment({
      roomId: ROOM_ID,
      origin: 'https://app.test',
      localStorage,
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
      expect(controller.groupIdentity).toBeNull();
      await controller.chooseGroupIdentity('device');
      expect(controller.groupIdentity?.kind).toBe('device');
      expect(localStorage.getItem(`libcon.groupIdentityKind.${ROOM_ID}`)).toBe('device');
      const did = controller.groupIdentity?.identity.did ?? '';
      expect(did.startsWith('did:key:z')).toBe(true);
      await expect
        .poll(
          () =>
            controller.flowView?.roster.find(
              (member) => member.peer === controller.actions.ownPeerId,
            )?.key,
        )
        .toBe(did);
    } finally {
      controller.destroy();
    }
  });

  it('shows a notice and keeps no device fallback when the passkey is unavailable', async () => {
    const transports: FakeTransport[] = [];
    const localStorage = memoryStorage({ 'libcon.displayName': 'Hosty' });
    const environment = memoryRoomEnvironment({
      roomId: ROOM_ID,
      origin: 'https://app.test',
      localStorage,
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
      await controller.chooseGroupIdentity('passkey');
      expect(controller.groupIdentity).toBeNull();
      expect(controller.groupIdentityNotice).toContain('passkey');
      expect(localStorage.getItem(`libcon.groupIdentityKind.${ROOM_ID}`)).toBeNull();
    } finally {
      controller.destroy();
    }
  });
});
