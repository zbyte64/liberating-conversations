/**
 * The room owner's last committed state, kept encrypted on this device so a reload alone (or
 * with agents only) can take the room back instead of starting empty (ADR 0033 amendment).
 *
 * The record is sealed under a key derived from the room key with the same HKDF/AES-GCM
 * helpers the transport uses, with the room id bound as additional authenticated data, in a
 * store keyed by the room id. Nothing leaves this device: the room key is never sent, and a
 * record from another room or sealed with another key cannot be opened.
 */
import { deriveRoomKey, open, seal, utf8, type SealedPayload } from '@libcon/protocol';
import type { SequencedEvent, SessionState } from '@libcon/engine';
import { migrateLegacyTempoOverrides } from '@libcon/structures';

/** What the owner's tab keeps: the state at its committed seq, plus the events that lead to it. */
export interface OwnerSnapshot {
  readonly roomId: string;
  readonly savedAt: number;
  readonly state: SessionState;
  readonly log: readonly SequencedEvent[];
}

/** The store the room uses (injectable: IndexedDB in a browser, a Map in a test). */
export interface OwnerStateStore {
  load(roomId: string, roomKey: string): Promise<OwnerSnapshot | null>;
  save(snapshot: OwnerSnapshot, roomKey: string): Promise<void>;
  clear(roomId: string): Promise<void>;
  clearAll(): Promise<void>;
}

const DB_NAME = 'libcon.owner-state';
const DB_VERSION = 1;
const STORE = 'owners';

interface SealedRecord {
  readonly roomId: string;
  readonly savedAt: number;
  /** The state's committed seq, so an older in-flight save can never overwrite a newer one. */
  readonly seq: number;
  readonly sealed: SealedPayload;
}

/** Bind a sealed record to its room, so one room's record cannot be replayed as another's. */
function aadFor(roomId: string): Uint8Array {
  return utf8(`libcon/owner-state|room:${roomId.length}:${roomId}`);
}

async function encryptSnapshot(snapshot: OwnerSnapshot, roomKey: string): Promise<SealedRecord> {
  const aead = await deriveRoomKey(roomKey, snapshot.roomId, 1);
  const plaintext = JSON.stringify({ state: snapshot.state, log: snapshot.log });
  const sealed = await seal(aead, plaintext, aadFor(snapshot.roomId));
  return { roomId: snapshot.roomId, savedAt: snapshot.savedAt, seq: snapshot.state.seq, sealed };
}

function isSealedPayload(value: unknown): value is SealedPayload {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record['iv'] === 'string' &&
    typeof record['ct'] === 'string' &&
    typeof record['epoch'] === 'number'
  );
}

async function decryptRecord(
  roomKey: string,
  roomId: string,
  record: unknown,
): Promise<OwnerSnapshot | null> {
  if (typeof record !== 'object' || record === null) return null;
  const stored = record as Record<string, unknown>;
  if (stored['roomId'] !== roomId || typeof stored['savedAt'] !== 'number') return null;
  const sealed = stored['sealed'];
  if (!isSealedPayload(sealed)) return null;
  try {
    const aead = await deriveRoomKey(roomKey, roomId, sealed.epoch);
    const text = await open(aead, sealed, aadFor(roomId));
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return null;
    const data = parsed as Record<string, unknown>;
    const state = data['state'];
    if (typeof state !== 'object' || state === null || Array.isArray(state)) return null;
    const recordState = state as Record<string, unknown>;
    if (recordState['sessionId'] !== roomId || typeof recordState['seq'] !== 'number') return null;
    const log = Array.isArray(data['log']) ? (data['log'] as SequencedEvent[]) : [];
    const saved = state as SessionState;
    return {
      roomId,
      savedAt: stored['savedAt'],
      state:
        saved.string === undefined
          ? saved
          : { ...saved, string: migrateLegacyTempoOverrides(saved.string) },
      log,
    };
  } catch {
    return null;
  }
}

/** An in-memory owner-state store (tests, and browsers without IndexedDB). */
export function memoryOwnerStateStore(): OwnerStateStore & {
  readonly records: Map<string, SealedRecord>;
} {
  const records = new Map<string, SealedRecord>();
  return {
    records,
    load: async (roomId, roomKey) => decryptRecord(roomKey, roomId, records.get(roomId)),
    save: async (snapshot, roomKey) => {
      const sealed = await encryptSnapshot(snapshot, roomKey);
      const existing = records.get(snapshot.roomId);
      if (
        existing !== undefined &&
        (sealed.seq < existing.seq ||
          (sealed.seq === existing.seq && sealed.savedAt < existing.savedAt))
      ) {
        return;
      }
      records.set(snapshot.roomId, sealed);
    },
    clear: async (roomId) => {
      records.delete(roomId);
    },
    clearAll: async () => {
      records.clear();
    },
  };
}

/** Open the owner-state database (one store, keyed by room id). */
function openOwnerDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE)) database.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB unavailable'));
  });
}

/** Forget one room's saved owner state (a saved session deleted from this device). */
export function clearOwnerState(
  roomId: string,
  store: OwnerStateStore = indexedDbOwnerStateStore(),
): Promise<void> {
  return store.clear(roomId);
}

/** Forget every room's saved owner state ("delete everything kept on this device"). */
export function clearAllOwnerState(
  store: OwnerStateStore = indexedDbOwnerStateStore(),
): Promise<void> {
  return store.clearAll();
}

/**
 * The IndexedDB-backed owner-state store, or the in-memory one when IndexedDB is missing
 * (private windows, some embedded browsers) so nothing in the page has to branch.
 */
export function indexedDbOwnerStateStore(
  factory: IDBFactory | undefined = globalThis.indexedDB,
): OwnerStateStore {
  if (!factory) return memoryOwnerStateStore();
  const run = async <T>(
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    const database = await openOwnerDatabase(factory);
    try {
      return await new Promise<T>((resolve, reject) => {
        const transaction = database.transaction(STORE, mode);
        const request = work(transaction.objectStore(STORE));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
      });
    } finally {
      database.close();
    }
  };
  return {
    load: async (roomId, roomKey) => {
      try {
        const record = await run<unknown>('readonly', (store) => store.get(roomId));
        return await decryptRecord(roomKey, roomId, record);
      } catch {
        return null;
      }
    },
    save: async (snapshot, roomKey) => {
      try {
        const record = await encryptSnapshot(snapshot, roomKey);
        const database = await openOwnerDatabase(factory);
        try {
          await new Promise<void>((resolve, reject) => {
            const transaction = database.transaction(STORE, 'readwrite');
            const store = transaction.objectStore(STORE);
            const existing = store.get(snapshot.roomId);
            existing.onsuccess = () => {
              const previous = existing.result as SealedRecord | undefined;
              if (
                previous !== undefined &&
                (record.seq < previous.seq ||
                  (record.seq === previous.seq && record.savedAt < previous.savedAt))
              ) {
                return;
              }
              store.put(record, snapshot.roomId);
            };
            transaction.oncomplete = () => resolve();
            transaction.onerror = () =>
              reject(transaction.error ?? new Error('IndexedDB request failed'));
            transaction.onabort = () =>
              reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
          });
        } finally {
          database.close();
        }
      } catch {
        // The saved copy is a convenience: a failed write leaves the live room untouched.
      }
    },
    clear: async (roomId) => {
      try {
        await run('readwrite', (store) => store.delete(roomId));
      } catch {
        // Nothing to clear.
      }
    },
    clearAll: async () => {
      try {
        await run('readwrite', (store) => store.clear());
      } catch {
        // Nothing to clear.
      }
    },
  };
}
