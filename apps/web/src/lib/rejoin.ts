import { isSeatValue, seatSecretFromBytes } from '@libcon/engine';

/**
 * Rejoin after a refresh or a network change (ROADMAP §4 Phase 4 "Rejoin").
 *
 * The room hands every socket a new opaque id, so after `page.reload()` a browser is a
 * stranger to everyone else: its member entry, its group and its notes would be orphaned
 * under the id it had. Three small pieces bridge that:
 *
 * 1. **sessionStorage** keeps `{ peerId, name, secret }` per room for as long as the tab lives.
 *    A refresh keeps the tab, so the returning browser knows which person it was; a closed tab
 *    has no session storage, and there is nothing to claim. The `secret` is a random seat
 *    secret: the room keeps only its hash, and a claim is accepted only with the secret.
 * 2. **IndexedDB** keeps a snapshot of the last state this browser saw, only when the person
 *    opted in (the switch in the room). It is a *display* cache: everything it shows is
 *    replaced by the host's snapshot on rejoin, and nothing in it is ever replayed as a
 *    command.
 * 3. On rejoin the browser sends the identity claim (`flow-identity`) with the id it had,
 *    then asks the host for a snapshot, so it lands back in its group with its notes.
 *
 * Everything here is small and injectable (storage and database are arguments), so the
 * behaviour is unit-tested without a browser.
 */

/** What the tab remembers about the person it was. */
export interface RejoinToken {
  readonly peerId: string;
  readonly name: string;
  /** When the token was written (ms), for the session restore prompt. */
  readonly at: number;
  /**
   * The seat secret (see the engine's `seat.ts`): the proof that this tab holds the seat. Absent
   * for a tab that never took one, and then a reload cannot claim the seat.
   */
  readonly secret?: string;
}

const TOKEN_PREFIX = 'libcon.session.';

/** A new seat secret from the browser's random source (32 bytes, hex). */
export function newSeatSecret(): string {
  return seatSecretFromBytes(crypto.getRandomValues(new Uint8Array(32)));
}

/** The sessionStorage key for one room. */
export function tokenKey(roomId: string): string {
  return `${TOKEN_PREFIX}${roomId}`;
}

/** Read the identity this tab used in `roomId` (null when it never joined, or a new tab). */
export function loadRejoinToken(
  roomId: string,
  storage: Storage | null | undefined = globalThis.sessionStorage,
): RejoinToken | null {
  try {
    const raw = storage?.getItem(tokenKey(roomId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    const peerId = record['peerId'];
    const name = record['name'];
    const at = record['at'];
    const secret = record['secret'];
    if (typeof peerId !== 'string' || peerId === '') return null;
    return {
      peerId,
      name: typeof name === 'string' ? name : '',
      at: typeof at === 'number' ? at : 0,
      ...(typeof secret === 'string' && isSeatValue(secret) ? { secret } : {}),
    };
  } catch {
    return null;
  }
}

/** Remember the identity this tab holds in `roomId`. */
export function saveRejoinToken(
  roomId: string,
  token: {
    readonly peerId: string;
    readonly name: string;
    readonly at?: number;
    readonly secret?: string;
  },
  storage: Storage | null | undefined = globalThis.sessionStorage,
): void {
  try {
    storage?.setItem(
      tokenKey(roomId),
      JSON.stringify({
        peerId: token.peerId,
        name: token.name,
        at: token.at ?? Date.now(),
        ...(token.secret !== undefined ? { secret: token.secret } : {}),
      }),
    );
  } catch {
    // Private mode or a full store: the app still works, it just cannot rejoin as itself.
  }
}

/** Forget the room's identity (a deliberate leave, so a new visit is a new person). */
export function clearRejoinToken(
  roomId: string,
  storage: Storage | null | undefined = globalThis.sessionStorage,
): void {
  try {
    storage?.removeItem(tokenKey(roomId));
  } catch {
    // Nothing to clear.
  }
}

/** What the opt-in restore keeps: the last state this browser saw, for display only. */
export interface RestoredSession {
  readonly roomId: string;
  readonly savedAt: number;
  readonly state: unknown;
}

/** The store the room uses (injectable: IndexedDB in a browser, a Map in a test). */
export interface SessionStore {
  load(roomId: string): Promise<RestoredSession | null>;
  save(session: RestoredSession): Promise<void>;
  clear(roomId: string): Promise<void>;
  /** Forget every room's cached state (the history page's "delete everything"). */
  clearAll(): Promise<void>;
}

const DB_NAME = 'libcon.sessions';
const DB_VERSION = 2;
const STORE = 'sessions';
/** The local session history's store: one entry per room, keyed by `roomId`. */
export const HISTORY_STORE = 'history';

/** An in-memory store (tests, and browsers without IndexedDB). */
export function memorySessionStore(): SessionStore & {
  readonly entries: Map<string, RestoredSession>;
} {
  const entries = new Map<string, RestoredSession>();
  return {
    entries,
    load: async (roomId) => entries.get(roomId) ?? null,
    save: async (session) => {
      entries.set(session.roomId, session);
    },
    clear: async (roomId) => {
      entries.delete(roomId);
    },
    clearAll: async () => {
      entries.clear();
    },
  };
}

/** Open the IndexedDB database the restore cache and the session history live in. */
export function openLibconDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE)) database.createObjectStore(STORE);
      // The history is keyed by room: one saved entry per room, replaced on save.
      if (!database.objectStoreNames.contains(HISTORY_STORE)) {
        database.createObjectStore(HISTORY_STORE, { keyPath: 'roomId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB unavailable'));
  });
}

/**
 * The IndexedDB-backed store, or the in-memory one when IndexedDB is missing (private
 * windows, some embedded browsers) so nothing in the page has to branch.
 */
export function indexedDbSessionStore(
  factory: IDBFactory | undefined = globalThis.indexedDB,
): SessionStore {
  if (!factory) return memorySessionStore();
  const run = async <T>(
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    const database = await openLibconDatabase(factory);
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
    load: async (roomId) => {
      try {
        const record = await run<RestoredSession | undefined>('readonly', (store) =>
          store.get(roomId),
        );
        return record ?? null;
      } catch {
        return null;
      }
    },
    save: async (session) => {
      try {
        await run('readwrite', (store) => store.put(session, session.roomId));
      } catch {
        // The cache is a courtesy: failing to write it changes nothing the room shows.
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

/** The opt-in switch: off unless this browser turned it on for this room. */
export function restoreEnabled(
  roomId: string,
  storage: Storage | null | undefined = globalThis.localStorage,
): boolean {
  try {
    return storage?.getItem(`libcon.restore.${roomId}`) === 'on';
  } catch {
    return false;
  }
}

export function setRestoreEnabled(
  roomId: string,
  enabled: boolean,
  storage: Storage | null | undefined = globalThis.localStorage,
): void {
  try {
    if (enabled) storage?.setItem(`libcon.restore.${roomId}`, 'on');
    else storage?.removeItem(`libcon.restore.${roomId}`);
  } catch {
    // Storage disabled: the switch stays off, which is the safe default.
  }
}
