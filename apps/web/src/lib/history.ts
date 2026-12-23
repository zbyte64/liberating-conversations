/**
 * Local session history: the opt-in store of finished sessions on this device.
 *
 * One entry per room holds the full export document (`session-export.ts`'s `SessionFile`), so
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
  stepArtifacts,
  structureOf,
  valuesAt,
  type Artifact,
  type ArtifactPlan,
  type SessionState,
  type StepPlan,
  type StructurePlan,
} from '@libcon/engine';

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
  /** The peer whose copy this is, so their own private values stay readable on this device. */
  readonly viewer?: string;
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
  if (declared.kind === 'votes' || declared.kind === 'score') {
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
    entries.push({ who: ownerLabel(state, value.owner), lines });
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
