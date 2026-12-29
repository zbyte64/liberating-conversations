import { describe, expect, it, vi } from 'vitest';
import {
  browserPasskeyAdapter,
  createDeviceGroupIdentity,
  exportGroupIdentity,
  groupIdentityKindLabel,
  importGroupIdentity,
  memoryGroupSeedStore,
  passkeyGroupIdentity,
  loadGroupIdentityChoice,
  resolveGroupIdentity,
  saveGroupIdentityChoice,
  sharedNameFingerprint,
  type PasskeyPrfAdapter,
} from './group-identity.js';
import { identityPrfInput } from '@libcon/protocol';

function fixedPrf(output: Uint8Array): PasskeyPrfAdapter {
  return {
    isSupported: () => true,
    derive: async () => output,
  };
}

describe('per-group passkey identity (ADR 0069 §1)', () => {
  it('derives from PRF with no network call during passkey use', async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('no network allowed')));
    vi.stubGlobal('fetch', fetchSpy);
    try {
      const prf = new Uint8Array(32).fill(7);
      const identity = await passkeyGroupIdentity('room-1', fixedPrf(prf));
      expect(identity?.kind).toBe('passkey');
      expect(identity?.identity.did.startsWith('did:key:z6Mk')).toBe(true);
      expect(identity?.fingerprint.length).toBeGreaterThan(0);
      // No server sees the passkey assertion or any identity request.
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('creates a discoverable credential with a random challenge and the PRF extension', async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('no network allowed')));
    vi.stubGlobal('fetch', fetchSpy);
    try {
      const calls: Array<{ kind: string; options: Record<string, unknown> }> = [];
      let asserted = false;
      const prfResult = new Uint8Array(32).fill(11).buffer;
      const fake = {
        get: async (options: { publicKey: Record<string, unknown> }) => {
          calls.push({ kind: asserted ? 'get' : 'get-empty', options });
          if (!asserted) {
            asserted = true;
            throw Object.assign(new Error('no credential yet'), { name: 'NotFoundError' });
          }
          return { getClientExtensionResults: () => ({ prf: { results: { first: prfResult } } }) };
        },
        create: async (options: { publicKey: Record<string, unknown> }) => {
          calls.push({ kind: 'create', options });
          return { getClientExtensionResults: () => ({}) };
        },
      };
      const adapter = browserPasskeyAdapter(
        fake as unknown as Parameters<typeof browserPasskeyAdapter>[0],
      );
      const out = await adapter.derive('room-1');
      expect(out).toEqual(new Uint8Array(32).fill(11));
      const create = calls.find((call) => call.kind === 'create');
      expect(create).toBeDefined();
      const pk = create?.options['publicKey'] as Record<string, unknown>;
      expect((pk['authenticatorSelection'] as Record<string, unknown>)['residentKey']).toBe(
        'required',
      );
      const ext = pk['extensions'] as { prf: { eval: { first: ArrayBuffer } } };
      expect(new Uint8Array(ext.prf.eval.first)).toEqual(identityPrfInput('room-1'));
      const challengeA = pk['challenge'] as ArrayBuffer;
      const getPk = calls.find((call) => call.kind === 'get-empty')?.options['publicKey'] as Record<
        string,
        unknown
      >;
      const challengeB = getPk['challenge'] as ArrayBuffer;
      expect(new Uint8Array(challengeA)).not.toEqual(new Uint8Array(challengeB));
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('derives unrelated keys for two group ids', async () => {
    // A real passkey evaluates PRF over a different salt per group, so the outputs differ.
    const perGroup: PasskeyPrfAdapter = {
      isSupported: () => true,
      derive: async (groupId) =>
        new Uint8Array(32).fill(
          Array.from(groupId).reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 255,
        ),
    };
    const a = await passkeyGroupIdentity('group-a', perGroup);
    const b = await passkeyGroupIdentity('group-b', perGroup);
    expect(a?.identity.did).not.toBe(b?.identity.did);
  });

  it('does not silently create a device key when the passkey prompt is cancelled', async () => {
    const store = memoryGroupSeedStore();
    const cancelled: PasskeyPrfAdapter = {
      isSupported: () => true,
      derive: async () => null,
    };
    expect(await resolveGroupIdentity({ groupId: 'room-1', adapter: cancelled, store })).toBeNull();
    expect(await store.load('room-1')).toBeNull();

    // Choosing the device key explicitly creates and keeps one for this group.
    const chosen = await resolveGroupIdentity({
      groupId: 'room-1',
      adapter: cancelled,
      store,
      prefer: 'device',
    });
    if (chosen === null) throw new Error('device identity expected');
    expect(chosen.kind).toBe('device');
    expect(groupIdentityKindLabel(chosen.kind)).toContain('Device key');
    expect(await store.load('room-1')).not.toBeNull();
    const again = await resolveGroupIdentity({
      groupId: 'room-1',
      adapter: cancelled,
      store,
      prefer: 'device',
    });
    expect(again?.identity.did).toBe(chosen.identity.did);
    const other = await createDeviceGroupIdentity('room-2', store);
    expect(other.identity.did).not.toBe(chosen.identity.did);
  });

  it('does not call create when passkey get is cancelled, and persists the chosen kind', async () => {
    const calls: string[] = [];
    const cancelledError = Object.assign(new Error('cancelled'), { name: 'NotAllowedError' });
    const fake = {
      get: async () => {
        calls.push('get');
        throw cancelledError;
      },
      create: async () => {
        calls.push('create');
        return null;
      },
    };
    const adapter = browserPasskeyAdapter(
      fake as unknown as Parameters<typeof browserPasskeyAdapter>[0],
    );
    expect(await adapter.derive('room-1')).toBeNull();
    expect(calls).not.toContain('create');
    // Only NotFoundError means the keychain holds no credential yet, so create may run.
    const notFound = Object.assign(new Error('none'), { name: 'NotFoundError' });
    const made: string[] = [];
    const creating = {
      get: async () => {
        made.push('get');
        throw notFound;
      },
      create: async () => {
        made.push('create');
        return { getClientExtensionResults: () => ({}) };
      },
    };
    const adapter2 = browserPasskeyAdapter(
      creating as unknown as Parameters<typeof browserPasskeyAdapter>[0],
    );
    // After create, the follow-up assertion also fails: null, but create was attempted.
    await expect(adapter2.derive('room-1')).rejects.toThrow();
    expect(made).toContain('create');

    const storage = new Map<string, string>();
    const fakeStorage = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
    } as unknown as Storage;
    expect(loadGroupIdentityChoice(fakeStorage, 'room-1')).toBeNull();
    saveGroupIdentityChoice(fakeStorage, 'room-1', 'passkey');
    expect(loadGroupIdentityChoice(fakeStorage, 'room-1')).toBe('passkey');
  });

  it('exports and imports a fallback identity under a passphrase', async () => {
    const store = memoryGroupSeedStore();
    const created = await createDeviceGroupIdentity('room-1', store);
    const file = await exportGroupIdentity(created.identity, 'a strong passphrase');
    expect(file.kdf).toBe('PBKDF2-SHA-256');
    const otherStore = memoryGroupSeedStore();
    const imported = await importGroupIdentity({
      groupId: 'room-1',
      store: otherStore,
      file,
      passphrase: 'a strong passphrase',
    });
    expect(imported.identity.did).toBe(created.identity.did);
    expect(imported.kind).toBe('device');
    await expect(
      importGroupIdentity({
        groupId: 'room-1',
        store: otherStore,
        file,
        passphrase: 'wrong',
      }),
    ).rejects.toThrow();
  });

  it('shows a short fingerprint only when two members share a name', () => {
    const roster = [
      { peer: 'p1', name: 'Ada', key: 'did:key:z6MkqMP4B7BYAQKpDeuv1mHiqodfHFUS5qbZLFAyGdeFCz94' },
      { peer: 'p2', name: 'Bo', key: 'did:key:z6MkqMP4B7BYAQKpDeuv1mHiqodfHFUS5qbZLFAyGdeFCz94' },
    ];
    expect(sharedNameFingerprint(roster, 'p1')).toBeNull();
    const shared = [
      ...roster,
      { peer: 'p3', name: 'Ada', key: 'did:key:z6MkfN6kYb2Kk7hZ8fJkQ4W9m2xY7cLxWq1nJ9Yb3Tp2a' },
    ];
    expect(sharedNameFingerprint(shared, 'p1')).not.toBeNull();
    // Two different keys under the same name have different fingerprints.
    expect(sharedNameFingerprint(shared, 'p1')).not.toBe(sharedNameFingerprint(shared, 'p3'));
  });
});
