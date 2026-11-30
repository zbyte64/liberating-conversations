/**
 * Local session history: the opt-in store of finished sessions on this device.
 *
 * One entry per room holds the full export document (`session-export.ts`'s `SessionFile`), so
 * a saved session can be reviewed, searched and re-exported offline. Unlike the restore cache
 * in `rejoin.ts`, failures here are shown to the person: saving is what they asked for, so a
 * rejection must not look like success. Missing IndexedDB (private windows) still falls back
 * to an in-memory store, exactly like the restore cache.
 */
import type { SessionFile } from './session-export.js';
import { HISTORY_STORE, openLibconDatabase } from './rejoin.js';

/** One saved session, as the history page lists it. */
export interface HistoryEntry {
  readonly roomId: string;
  /** The string's title at save time. */
  readonly title: string;
  /** Milliseconds since the epoch, when the entry was written. */
  readonly savedAt: number;
  readonly participantCount: number;
  /** The full export document (snapshot + events). */
  readonly file: SessionFile;
}

export interface HistoryStore {
  save(entry: HistoryEntry): Promise<void>;
  /** Every entry, newest first (ties by room id, ascending). */
  list(): Promise<readonly HistoryEntry[]>;
  remove(roomId: string): Promise<void>;
  clear(): Promise<void>;
}

function newestFirst(entries: readonly HistoryEntry[]): HistoryEntry[] {
  return [...entries].sort(
    (first, second) => second.savedAt - first.savedAt || first.roomId.localeCompare(second.roomId),
  );
}

/** An in-memory history (tests, and browsers without IndexedDB). */
export function memoryHistoryStore(): HistoryStore & {
  readonly entries: Map<string, HistoryEntry>;
} {
  const entries = new Map<string, HistoryEntry>();
  return {
    entries,
    save: async (entry) => {
      entries.set(entry.roomId, entry);
    },
    list: async () => newestFirst([...entries.values()]),
    remove: async (roomId) => {
      entries.delete(roomId);
    },
    clear: async () => {
      entries.clear();
    },
  };
}

/** The IndexedDB-backed history, or the in-memory one when IndexedDB is missing. */
export function indexedDbHistoryStore(
  factory: IDBFactory | undefined = globalThis.indexedDB,
): HistoryStore {
  if (!factory) return memoryHistoryStore();
  const run = async <T>(
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    const database = await openLibconDatabase(factory);
    try {
      return await new Promise<T>((resolve, reject) => {
        const transaction = database.transaction(HISTORY_STORE, mode);
        const request = work(transaction.objectStore(HISTORY_STORE));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
      });
    } finally {
      database.close();
    }
  };
  return {
    save: async (entry) => {
      await run('readwrite', (store) => store.put(entry));
    },
    list: async () => newestFirst(await run<HistoryEntry[]>('readonly', (store) => store.getAll())),
    remove: async (roomId) => {
      await run('readwrite', (store) => store.delete(roomId));
    },
    clear: async () => {
      await run('readwrite', (store) => store.clear());
    },
  };
}

/** True when `query` is empty, or appears (case-insensitively) in the title, room or output. */
export function matchesQuery(entry: HistoryEntry, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === '') return true;
  if (entry.title.toLowerCase().includes(needle)) return true;
  if (entry.roomId.toLowerCase().includes(needle)) return true;
  return entry.file.snapshot.state.outputs.some((output) =>
    output.text.toLowerCase().includes(needle),
  );
}
