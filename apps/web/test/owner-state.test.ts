import { describe, expect, it } from 'vitest';

import { createSession, type SessionState } from '@libcon/engine';
import { generateRoomKey } from '@libcon/protocol';

import { memoryOwnerStateStore, type OwnerSnapshot } from '../src/lib/owner-state.js';

function snapshot(overrides: Partial<SessionState> = {}): OwnerSnapshot {
  const state: SessionState = {
    ...createSession({ sessionId: 'r1', stateHost: 'h1' }),
    seq: 3,
    updatedAt: 30,
    ...overrides,
  };
  return { roomId: 'r1', savedAt: 100, state, log: [] };
}

describe('the owner’s saved state store', () => {
  it('seals the record at rest and opens it again with the room key', async () => {
    const store = memoryOwnerStateStore();
    const roomKey = generateRoomKey();
    await store.save(snapshot(), roomKey);
    const record = store.records.get('r1');
    expect(record).toBeDefined();
    expect(JSON.stringify(record)).not.toContain('"state"');
    expect(record?.sealed.ct).not.toBe('');
    const loaded = await store.load('r1', roomKey);
    expect(loaded?.roomId).toBe('r1');
    expect(loaded?.savedAt).toBe(100);
    expect(loaded?.state.seq).toBe(3);
    expect(loaded?.state.sessionId).toBe('r1');
  });

  it('carries the catalogue keypair only inside the sealed record', async () => {
    const store = memoryOwnerStateStore();
    const roomKey = generateRoomKey();
    const catalogue = { publicKey: 'A'.repeat(43), privateKey: 'B'.repeat(43) };
    await store.save(snapshot({ catalogue }), roomKey);
    const record = store.records.get('r1');
    expect(JSON.stringify(record)).not.toContain(catalogue.privateKey);
    const loaded = await store.load('r1', roomKey);
    expect(loaded?.state.catalogue).toEqual(catalogue);
  });

  it('refuses the record under another room key or another room id', async () => {
    const store = memoryOwnerStateStore();
    const roomKey = generateRoomKey();
    await store.save(snapshot(), roomKey);
    expect(await store.load('r1', generateRoomKey())).toBeNull();
    expect(await store.load('r2', roomKey)).toBeNull();
  });

  it('keeps the newest seq when an older save finishes late', async () => {
    const store = memoryOwnerStateStore();
    const roomKey = generateRoomKey();
    await store.save(snapshot(), roomKey);
    await store.save({ ...snapshot({ seq: 1, updatedAt: 10 }), savedAt: 200 }, roomKey);
    expect((await store.load('r1', roomKey))?.state.seq).toBe(3);
  });

  it('migrates a saved Consent Round rework override when loading the owner state', async () => {
    const store = memoryOwnerStateStore();
    const roomKey = generateRoomKey();
    const tempo = { kind: 'async', gate: { hand: true, silence: 'not-yet' } };
    const saved = snapshot({
      string: {
        id: 'owner-legacy',
        title: 'Owner legacy',
        summary: 'Saved before Consent Round v2.',
        invitation: 'What do we propose?',
        steps: [
          { structureId: 'consent-round', run: 'full', carryOver: [], tempo: { rework: tempo } },
        ],
        structures: [],
      } as unknown as SessionState['string'],
    });
    await store.save(saved, roomKey);
    const loaded = await store.load('r1', roomKey);
    expect(loaded?.state.string.steps[0]?.tempo).toEqual({ resolve: tempo });
  });

  it('clears one room or every room', async () => {
    const store = memoryOwnerStateStore();
    const roomKey = generateRoomKey();
    await store.save(snapshot(), roomKey);
    await store.save({ ...snapshot({ sessionId: 'r2' }), roomId: 'r2' }, roomKey);
    await store.clear('r1');
    expect(store.records.has('r1')).toBe(false);
    expect(store.records.has('r2')).toBe(true);
    await store.clearAll();
    expect(store.records.size).toBe(0);
  });
});
