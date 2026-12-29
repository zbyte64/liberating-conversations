import { describe, expect, it } from 'vitest';

import type { FlowSession } from '@libcon/agent-peer';
import { fixedClock, type Artifact, type SequencedEvent } from '@libcon/engine';

import { memoryHistoryStore, type HistoryStore } from '#lib/history';
import { memoryOwnerStateStore } from '#lib/owner-state';
import { memorySessionStore, setRestoreEnabled, type SessionStore } from '#lib/rejoin.js';
import { attachFlow } from '#lib/room-runtime.js';
import { RoomSession } from '#lib/room-session';

import { memoryRoomEnvironment, memoryStorage } from '../memory-environment.js';
import { SessionHistory } from './history.svelte.js';
import { FakeTransport, ROOM_ID, ROOM_KEY } from './fake-transport.js';

interface AttachedFixture {
  readonly flow: FlowSession;
  readonly session: RoomSession;
}

async function attachedHostFlow(): Promise<AttachedFixture> {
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
  const attached = attachFlow({
    roomId: ROOM_ID,
    room: {
      get state() {
        return session.state;
      },
      get transport() {
        return session.transport;
      },
    },
    choice: 'host',
    roomHostPeer: null,
    ownName: 'Hosty',
    context: { previousPeerId: '', restoreOn: false, restored: null },
    stores: { localStorage: memoryStorage(), sessionStorage: memoryStorage() },
    ownerStore: memoryOwnerStateStore(),
    roomKey: ROOM_KEY,
  });
  return { flow: attached.flow, session };
}

describe('SessionHistory', () => {
  it('reads the restore choice and loads the saved display cache', async () => {
    const sessionStore = memorySessionStore();
    const savedAt = 500;
    const saved = {
      roomId: ROOM_ID,
      savedAt,
      state: { stepTitle: '1 — Think alone', structureTitle: '1-2-4-All', ownName: 'Hosty' },
    };
    sessionStore.entries.set(ROOM_ID, saved);
    const localStorage = memoryStorage();
    setRestoreEnabled(ROOM_ID, true, localStorage);
    const environment = memoryRoomEnvironment({
      roomId: ROOM_ID,
      roomKey: ROOM_KEY,
      localStorage,
      sessionStore,
    });
    const history = new SessionHistory({
      environment,
      clock: fixedClock(1_000),
      flow: () => null,
    });

    history.begin();
    await Promise.resolve();
    expect(history.restoreOn).toBe(true);
    expect(history.restored).toEqual(saved);
  });

  it('caches the display state when restore is turned on', async () => {
    const sessionStore = memorySessionStore();
    const environment = memoryRoomEnvironment({
      roomId: ROOM_ID,
      roomKey: ROOM_KEY,
      sessionStore,
    });
    const { flow } = await attachedHostFlow();
    const history = new SessionHistory({
      environment,
      clock: fixedClock(1_000),
      flow: () => flow,
    });

    history.setKeepCopy(true);
    await Promise.resolve();
    expect(history.restoreOn).toBe(true);
    expect(sessionStore.entries.get(ROOM_ID)?.savedAt).toBe(1_000);
    expect(sessionStore.entries.get(ROOM_ID)?.state).toMatchObject({ ownName: 'Hosty' });
  });

  it('saves the finished session to the device history and forgets it when restore is off', async () => {
    const sessionStore = memorySessionStore();
    const historyStore = memoryHistoryStore();
    const environment = memoryRoomEnvironment({
      roomId: ROOM_ID,
      roomKey: ROOM_KEY,
      sessionStore,
      historyStore,
    });
    const { flow } = await attachedHostFlow();
    const history = new SessionHistory({
      environment,
      clock: fixedClock(2_000),
      flow: () => flow,
    });
    history.setKeepCopy(true);

    await history.saveHistory();
    expect(history.exportStatus).toBe('Saved to history on this device.');
    expect(historyStore.entries.get(ROOM_ID)).toHaveLength(1);
    expect(historyStore.entries.get(ROOM_ID)?.[0]?.savedAt).toBe(2_000);

    history.setKeepCopy(false);
    expect(history.restoreOn).toBe(false);
    expect(history.restored).toBeNull();
    expect(sessionStore.entries.has(ROOM_ID)).toBe(false);
  });

  it('applies the host’s local-saving choice as a room setting', async () => {
    const environment = memoryRoomEnvironment({ roomId: ROOM_ID, roomKey: ROOM_KEY });
    const { flow } = await attachedHostFlow();
    const history = new SessionHistory({
      environment,
      clock: fixedClock(1_000),
      flow: () => flow,
    });

    history.setSavingAllowed(false);
    expect(flow.state.settings.disableLocalSaving).toBe(true);
    history.setSavingAllowed(true);
    expect(flow.state.settings.disableLocalSaving).toBe(false);
  });

  it('saves once when a running string stops', async () => {
    const environment = memoryRoomEnvironment({ roomId: ROOM_ID, roomKey: ROOM_KEY });
    const saved: string[] = [];
    const { flow: real } = await attachedHostFlow();
    const flow = {
      get state() {
        return real.state;
      },
      get log() {
        return real.log;
      },
      get ownPeerId() {
        return real.ownPeerId;
      },
      view: () => ({ ...real.view(), stopped: true, localSavingDisabled: false }),
    } as unknown as FlowSession;
    const history = new SessionHistory({
      environment: {
        ...environment,
        historyStore: {
          save: async (entry) => {
            saved.push(entry.roomId);
          },
        } as HistoryStore,
        sessionStore: {} as SessionStore,
      },
      clock: fixedClock(3_000),
      flow: () => flow,
    });
    history.restoreOn = true;

    history.onViewChange(flow, false);
    await Promise.resolve();
    expect(saved).toEqual([ROOM_ID]);
  });

  it('does not save the catalogue private key to the history cache', async () => {
    const environment = memoryRoomEnvironment({ roomId: ROOM_ID, roomKey: ROOM_KEY });
    const historyStore = memoryHistoryStore();
    const { flow: real } = await attachedHostFlow();
    const keypair = { publicKey: 'history-public-key', privateKey: 'history-SECRET-key' };
    const artifact = {
      stepId: '@board',
      artifactId: 'decisions',
      owner: 'host',
      scope: 'participant',
      text: 'We agree the name.',
      noteId: 'decision-name',
      kept: true,
      charter: { field: 'name', value: 'Garden Circle' },
      decision: { proposal: 'proposal-1', version: 1 },
    } as unknown as Artifact;
    const state = {
      ...real.state,
      outputs: [...real.state.outputs, artifact],
      artifacts: [...real.state.artifacts, artifact],
      catalogue: keypair,
    };
    const log: SequencedEvent[] = [
      ...real.log,
      {
        seq: (real.log.at(-1)?.seq ?? 0) + 1,
        at: 2_000,
        by: 'host',
        event: { type: 'artifactPosted', artifact, catalogueKey: keypair },
      },
    ];
    const flow = {
      get state() {
        return state;
      },
      get log() {
        return log;
      },
      get ownPeerId() {
        return real.ownPeerId;
      },
      view: () => real.view(),
    } as unknown as FlowSession;
    const history = new SessionHistory({
      environment: { ...environment, historyStore },
      clock: fixedClock(2_000),
      flow: () => flow,
    });
    history.restoreOn = true;

    await history.saveHistory();
    const entry = historyStore.entries.get(ROOM_ID)?.[0];
    expect(JSON.stringify(entry)).not.toContain(keypair.privateKey);
    expect(JSON.stringify(entry)).not.toContain('catalogueKey');
    expect(entry?.file.snapshot.state).not.toHaveProperty('catalogue');
  });
});
