/**
 * Local session history: the opt-in store of finished sessions on this device.
 *
 * One entry per room holds the full export document (`session-export/format.ts`'s `SessionFile`), so
 * a saved session can be reviewed, searched and re-exported offline. Unlike the restore cache
 * in `rejoin.ts`, failures here are shown to the person: saving is what they asked for, so a
 * rejection must not look like success. Missing IndexedDB (private windows) still falls back
 * to an in-memory store, exactly like the restore cache.
 */
import {
  commitmentLine,
  isVisibleTo,
  linesOf,
  ownerLabel,
  valueOwnerLabel,
  stepArtifacts,
  structureOf,
  valuesAt,
  type Artifact,
  type ArtifactPlan,
  type SessionState,
  type StepPlan,
  type StructurePlan,
} from '@libcon/engine';

import type { SessionFile } from './session-export/index.js';
import { HISTORY_STORE, openLibconDatabase } from './rejoin.js';

/** One saved session, as the history page lists it. */
export interface HistoryEntry {
  readonly roomId: string;
  /** The run this entry belongs to, 1-based (ADR 0048). */
  readonly run: number;
  /** The string's title at save time. */
  readonly title: string;
  /** Milliseconds since the epoch, when the entry was written. */
  readonly savedAt: number;
  readonly participantCount: number;
  /** The peer whose copy this is, so their own private values stay readable on this device. */
  readonly viewer?: string;
  /** The full export document (snapshot + events). */
  readonly file: SessionFile;
}

/** One room's saved runs, as the IndexedDB store keeps them under the room's key. */
interface StoredRoomHistory {
  readonly roomId: string;
  readonly entries: readonly HistoryEntry[];
}

/** The identity of one saved run, for list keys and expansion state. */
export function historyEntryKey(entry: Pick<HistoryEntry, 'roomId' | 'run'>): string {
  return `${entry.roomId}#${entry.run}`;
}

function normalizedEntry(
  raw: HistoryEntry | (Omit<HistoryEntry, 'run'> & { run?: number }),
): HistoryEntry {
  return raw.run === undefined ? { ...raw, run: 1 } : (raw as HistoryEntry);
}

function newestFirst(entries: readonly HistoryEntry[]): HistoryEntry[] {
  return [...entries].sort(
    (first, second) =>
      second.savedAt - first.savedAt ||
      first.roomId.localeCompare(second.roomId) ||
      first.run - second.run,
  );
}

export interface HistoryStore {
  save(entry: HistoryEntry): Promise<void>;
  /** Every entry, newest first (ties by room id, then run). */
  list(): Promise<readonly HistoryEntry[]>;
  /** Remove one run of a room, or every run of the room when `run` is omitted. */
  remove(roomId: string, run?: number): Promise<void>;
  clear(): Promise<void>;
}

/** An in-memory history (tests, and browsers without IndexedDB). */
export function memoryHistoryStore(): HistoryStore & {
  readonly entries: Map<string, readonly HistoryEntry[]>;
} {
  const entries = new Map<string, HistoryEntry[]>();
  return {
    entries,
    save: async (entry) => {
      const group = entries.get(entry.roomId) ?? [];
      entries.set(entry.roomId, [...group.filter((saved) => saved.run !== entry.run), entry]);
    },
    list: async () => newestFirst([...entries.values()].flat()),
    remove: async (roomId, run) => {
      if (run === undefined) {
        entries.delete(roomId);
        return;
      }
      const left = (entries.get(roomId) ?? []).filter((saved) => saved.run !== run);
      if (left.length === 0) entries.delete(roomId);
      else entries.set(roomId, left);
    },
    clear: async () => {
      entries.clear();
    },
  };
}

/** The IndexedDB-backed history, or the in-memory one when IndexedDB is missing. */
export function indexedDbHistoryStore(factory: IDBFactory | undefined): HistoryStore {
  if (!factory) return memoryHistoryStore();
  /** One room record in the store: a single entry (older saves) or an entry per run. */
  const readRoom = async (roomId: string): Promise<readonly HistoryEntry[]> => {
    const database = await openLibconDatabase(factory);
    try {
      const raw = await new Promise<unknown>((resolve, reject) => {
        const transaction = database.transaction(HISTORY_STORE, 'readonly');
        const request = transaction.objectStore(HISTORY_STORE).get(roomId);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
      });
      return entriesOfRecord(raw);
    } finally {
      database.close();
    }
  };
  const writeRoom = async (roomId: string, items: readonly HistoryEntry[]): Promise<void> => {
    const database = await openLibconDatabase(factory);
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(HISTORY_STORE, 'readwrite');
        const store = transaction.objectStore(HISTORY_STORE);
        if (items.length === 0) store.delete(roomId);
        else store.put({ roomId, entries: items } satisfies StoredRoomHistory);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () =>
          reject(transaction.error ?? new Error('IndexedDB write failed'));
        transaction.onabort = () =>
          reject(transaction.error ?? new Error('IndexedDB write failed'));
      });
    } finally {
      database.close();
    }
  };
  return {
    save: async (entry) => {
      const existing = await readRoom(entry.roomId);
      await writeRoom(entry.roomId, [
        ...existing.filter((saved) => saved.run !== entry.run),
        entry,
      ]);
    },
    list: async () => {
      const database = await openLibconDatabase(factory);
      try {
        const raw = await new Promise<unknown[]>((resolve, reject) => {
          const transaction = database.transaction(HISTORY_STORE, 'readonly');
          const request = transaction.objectStore(HISTORY_STORE).getAll();
          request.onsuccess = () => resolve(request.result as unknown[]);
          request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
        });
        return newestFirst(raw.flatMap((record) => entriesOfRecord(record)));
      } finally {
        database.close();
      }
    },
    remove: async (roomId, run) => {
      if (run === undefined) {
        await writeRoom(roomId, []);
        return;
      }
      const existing = await readRoom(roomId);
      await writeRoom(
        roomId,
        existing.filter((saved) => saved.run !== run),
      );
    },
    clear: async () => {
      const database = await openLibconDatabase(factory);
      try {
        await new Promise<void>((resolve, reject) => {
          const transaction = database.transaction(HISTORY_STORE, 'readwrite');
          transaction.objectStore(HISTORY_STORE).clear();
          transaction.oncomplete = () => resolve();
          transaction.onerror = () =>
            reject(transaction.error ?? new Error('IndexedDB clear failed'));
        });
      } finally {
        database.close();
      }
    },
  };
}

/** Entries of one stored record: the new `{ roomId, entries }` shape or an older single entry. */
function entriesOfRecord(raw: unknown): HistoryEntry[] {
  if (typeof raw !== 'object' || raw === null) return [];
  const record = raw as { readonly entries?: unknown };
  if (Array.isArray(record.entries)) {
    return record.entries
      .filter((entry): entry is HistoryEntry => typeof entry === 'object' && entry !== null)
      .map(normalizedEntry);
  }
  return 'roomId' in record ? [normalizedEntry(raw as HistoryEntry)] : [];
}

/** True when `query` is empty, or appears (case-insensitively) in the title, room or output. */
export function matchesQuery(
  entry: HistoryEntry,
  query: string,
  viewer: string | null = entry.viewer ?? null,
): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === '') return true;
  if (entry.title.toLowerCase().includes(needle)) return true;
  if (entry.roomId.toLowerCase().includes(needle)) return true;
  const state = entry.file.snapshot.state;
  return state.outputs.some(
    (output) => isVisibleTo(state, output, viewer) && output.text.toLowerCase().includes(needle),
  );
}

/** A saved time in the reader's locale (date and time), not the raw UTC ISO string. */
export function savedAtLabel(at: number, locale?: string): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** "1 participant", "4 participants". */
export function participantLabel(count: number): string {
  return `${count} ${count === 1 ? 'participant' : 'participants'}`;
}

/** One person's value in the results view: who wrote it and its lines. */
export interface ResultEntry {
  readonly who: string;
  readonly lines: readonly string[];
}

/** One declared artifact's outputs in a step, with each person named. */
export interface ResultGroup {
  readonly label: string;
  readonly entries: readonly ResultEntry[];
}

export interface ResultStep {
  readonly title: string;
  readonly groups: readonly ResultGroup[];
}

export interface ResultStructure {
  /** Its place in the string, from 1. */
  readonly number: number;
  /** The structure's id in the string, so the review can show its category. */
  readonly structureId: string;
  readonly title: string;
  readonly invitation: string;
  readonly steps: readonly ResultStep[];
}

export interface ResultCommitment {
  readonly who: string;
  readonly text: string;
}

/** A saved session as the readable results view shows it: structure by structure. */
export interface SessionResults {
  readonly title: string;
  readonly participants: readonly string[];
  readonly structures: readonly ResultStructure[];
  readonly commitments: readonly ResultCommitment[];
}

/** Entries of a string, with the plan each one runs (an unresolvable entry is skipped). */
function entriesOf(string: SessionState['string']): Array<{
  index: number;
  structure: StructurePlan;
}> {
  const resolved: Array<{ index: number; structure: StructurePlan }> = [];
  string.steps.forEach((entry, index) => {
    const structure = string.structures.find((candidate) => candidate.id === entry.structureId);
    if (structure) resolved.push({ index, structure });
  });
  return resolved;
}

/** A step's declared artifact outputs, one entry per value (or one block for votes). */
function resultEntries(
  state: SessionState,
  instance: readonly Artifact[],
  outputs: readonly Artifact[],
  step: StepPlan,
  declared: ArtifactPlan,
  values: readonly Artifact[],
): ResultEntry[] {
  if (
    declared.kind === 'votes' ||
    declared.kind === 'score' ||
    (declared.kind === 'choice' && declared.consent === true)
  ) {
    const lines = linesOf(state, declared, values, instance, step.artifacts, outputs).filter(
      (line) => line.trim() !== '',
    );
    return lines.length === 0 ? [] : [{ who: '', lines }];
  }
  const entries: ResultEntry[] = [];
  for (const value of values) {
    if (value.deleted === true) continue;
    const lines = linesOf(state, declared, [value], instance, step.artifacts, outputs).filter(
      (line) => line.trim() !== '',
    );
    if (lines.length === 0) continue;
    entries.push({ who: valueOwnerLabel(state, value), lines });
  }
  return entries;
}

interface Commitment {
  readonly owner: string;
  readonly text: string;
  readonly stepId: string;
  readonly artifactId: string;
  readonly due?: string;
  readonly updatedAt: number;
}

/** One commitment per owner: their latest live output declared as a commitment. */
function commitmentsOf(state: SessionState, viewer: string | null = null): Commitment[] {
  const chosen = new Map<string, Commitment>();
  const order: string[] = [];
  for (const output of state.outputs) {
    if (output.deleted === true) continue;
    if (!isVisibleTo(state, output, viewer)) continue;
    const structure = structureOf(state, output);
    const declared = stepArtifacts(structure, output.stepId).find(
      (candidate) => candidate.id === output.artifactId,
    );
    if (declared?.kind !== 'commitment') continue;
    const previous = chosen.get(output.owner);
    if (!previous) order.push(output.owner);
    if (!previous || output.updatedAt >= previous.updatedAt) {
      chosen.set(output.owner, {
        owner: output.owner,
        text: output.text,
        stepId: output.stepId,
        artifactId: output.artifactId,
        ...(output.due !== undefined ? { due: output.due } : {}),
        updatedAt: output.updatedAt,
      });
    }
  }
  return order.map((owner) => chosen.get(owner) as Commitment);
}

/** Turn a session state into the readable, structure-by-structure results view. */
export function sessionResults(state: SessionState, viewer: string | null = null): SessionResults {
  const structures: ResultStructure[] = [];
  const outputs = state.outputs.filter((output) => isVisibleTo(state, output, viewer));
  for (const { index, structure } of entriesOf(state.string)) {
    const entry = state.string.steps[index];
    const instance = state.outputs.filter(
      (output) =>
        (output.entry === undefined || output.entry === index) &&
        isVisibleTo(state, output, viewer),
    );
    const steps: ResultStep[] = [];
    for (const step of structure.steps) {
      const groups: ResultGroup[] = [];
      for (const declared of step.artifacts) {
        if (declared.kind === 'none') continue;
        const values = valuesAt(state.outputs, index, step.id, declared.id).filter((value) =>
          isVisibleTo(state, value, viewer),
        );
        const entries = resultEntries(state, instance, outputs, step, declared, values);
        if (entries.length === 0) continue;
        groups.push({ label: declared.label ?? declared.id, entries });
      }
      if (groups.length > 0) steps.push({ title: step.title, groups });
    }
    structures.push({
      number: index + 1,
      structureId: structure.id,
      title: structure.title,
      invitation: entry?.invitation ?? structure.invitation,
      steps,
    });
  }
  return {
    title: state.string.title,
    participants: state.roster.map((member) => member.name),
    structures,
    commitments: commitmentsOf(state, viewer).map((commitment) => ({
      who: ownerLabel(state, commitment.owner),
      text: commitmentLine(state, commitment),
    })),
  };
}
