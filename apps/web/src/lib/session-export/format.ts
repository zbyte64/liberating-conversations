/**
 * The session export file (JSON): writing it with fixed key order, reading it back with
 * structural and semantic checks, and the stored-plan migration its snapshots take.
 */
import {
  redactEventForViewer,
  redactStateForViewer,
  replay,
  restore,
  snapshotOf,
  type SequencedEvent,
  type SessionState,
  type Snapshot,
  type Event as SessionEvent,
} from '@libcon/engine';
import {
  migrateLegacyTempoOverrides,
  resolveStructure,
  summarizeStructure,
  surfaceUsesLayout,
} from '@libcon/structures';

export const SESSION_FILE_FORMAT = 'libcon.session';
export const SESSION_FILE_VERSION = '0.1';

/** The JSON document a session exports and the history stores. */
export interface SessionFile {
  readonly format: typeof SESSION_FILE_FORMAT;
  readonly version: string;
  readonly roomId: string;
  /** The room kind the session came from (ADR 0073 §6): `'agents'` for an agent assembly. */
  readonly assembly?: 'agents';
  /** The run this export belongs to, 1-based (ADR 0048). */
  readonly run: number;
  /** Milliseconds since the epoch, supplied by the caller. */
  readonly exportedAt: number;
  readonly snapshot: Snapshot;
  /** The exporter's log, ascending seq. A participant's starts after the snapshot it adopted. */
  readonly events: readonly SequencedEvent[];
}

/** Remove the catalogue signing keypair from any exported event (ADR 0072 §2). */
function withoutCatalogueKey(event: SessionEvent): SessionEvent {
  const record = event as unknown as Record<string, unknown>;
  if (!('catalogueKey' in record)) return event;
  const { catalogueKey: _catalogueKey, ...rest } = record;
  void _catalogueKey;
  return rest as unknown as SessionEvent;
}

/** The JSON document for a session, with key order fixed so the bytes are stable. */
export function exportSessionJson(options: {
  readonly roomId: string;
  readonly state: SessionState;
  readonly events: readonly SequencedEvent[];
  readonly exportedAt: number;
  /** Whose copy this is: private values of other authors leave the snapshot and events. */
  readonly viewer?: string | null;
}): string {
  const viewer = options.viewer ?? null;
  const redacted = redactStateForViewer(options.state, viewer);
  const { catalogue: _catalogue, ...state } = redacted;
  void _catalogue;
  const run = options.state.run ?? 1;
  const sorted = [...options.events].sort((first, second) => first.seq - second.seq);
  // Earlier runs' events leave live state, so the current state cannot redact them: keep
  // only this run's events, from its `sessionStarted` onward. A participant log that starts
  // mid-run has no start event and keeps what it holds.
  let events = sorted;
  for (let index = sorted.length - 1; index >= 0; index -= 1) {
    const entry = sorted[index];
    if (entry?.event.type === 'sessionStarted' && (entry.event.run ?? 1) === run) {
      events = sorted.slice(index);
      break;
    }
  }
  const file: SessionFile = {
    format: SESSION_FILE_FORMAT,
    version: SESSION_FILE_VERSION,
    roomId: options.roomId,
    ...(options.state.assembly === 'agents' ? { assembly: 'agents' as const } : {}),
    run,
    exportedAt: options.exportedAt,
    snapshot: snapshotOf(state, options.state.updatedAt),
    events: events.map((entry) => ({
      ...entry,
      event: withoutCatalogueKey(redactEventForViewer(options.state, entry.event, viewer)),
    })),
  };
  return JSON.stringify(file, null, 2);
}

/**
 * Read a session export from text. The checks are structural first and then semantic, in the
 * same order as the string-file reader: JSON, format, version, snapshot, event log.
 */
export function importSessionJson(
  text: string,
): { ok: true; file: SessionFile; state: SessionState } | { ok: false; error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'That file is not JSON.' };
  }
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, error: 'That file is not a session export.' };
  }
  const record = raw as Record<string, unknown>;
  if (record['format'] !== SESSION_FILE_FORMAT) {
    return { ok: false, error: 'That file is not a session export.' };
  }
  const version = record['version'];
  if (typeof version !== 'string' || !/^0\.\d+$/.test(version)) {
    return { ok: false, error: `Unsupported session file version ${String(version)}.` };
  }
  const snapshot = parseSnapshot(record['snapshot']);
  if (!snapshot) return { ok: false, error: 'That file has no valid snapshot.' };
  const events = parseEventLog(record['events']);
  if (!events) return { ok: false, error: 'That file has an invalid event log.' };
  const run = record['run'];
  const file: SessionFile = {
    format: SESSION_FILE_FORMAT,
    version,
    roomId: typeof record['roomId'] === 'string' ? record['roomId'] : '',
    run: typeof run === 'number' && Number.isFinite(run) && run >= 1 ? Math.floor(run) : 1,
    exportedAt: typeof record['exportedAt'] === 'number' ? record['exportedAt'] : 0,
    snapshot: { ...snapshot, state: withStoredPlans(snapshot.state) },
    events,
  };
  return { ok: true, file, state: reviewState(file) };
}

function parseSnapshot(value: unknown): Snapshot | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const snapshot = value as Record<string, unknown>;
  if (typeof snapshot['seq'] !== 'number' || typeof snapshot['at'] !== 'number') return undefined;
  const state = snapshot['state'];
  if (typeof state !== 'object' || state === null) return undefined;
  const stateRecord = state as Record<string, unknown>;
  if (typeof stateRecord['sessionId'] !== 'string') return undefined;
  if (stateRecord['seq'] !== snapshot['seq']) return undefined;
  return value as unknown as Snapshot;
}

function parseEventLog(value: unknown): SequencedEvent[] | undefined {
  if (!Array.isArray(value)) return undefined;
  let previous = -Infinity;
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) return undefined;
    const event = entry as Record<string, unknown>;
    if (typeof event['seq'] !== 'number' || typeof event['at'] !== 'number') return undefined;
    if (typeof event['by'] !== 'string') return undefined;
    if (typeof event['event'] !== 'object' || event['event'] === null) return undefined;
    if (event['seq'] <= previous) return undefined;
    previous = event['seq'];
  }
  return value as unknown as SequencedEvent[];
}

/**
 * Stored-data migration (ADR 0040 §10): a saved session whose library plans still carry the
 * removed layout or older template fields takes the current library plan for each library id.
 */
function withStoredPlans(state: SessionState): SessionState {
  const stored = state.string;
  if (stored === undefined || stored === null) return state;
  const migrated = migrateLegacyTempoOverrides(stored);
  let changed = migrated !== stored;
  const structures = (migrated.structures ?? []).map((structure) => {
    if (!structure.steps.some((step) => surfaceUsesLayout(step.surface))) return structure;
    const current = resolveStructure(structure.id);
    if (current === undefined) return structure;
    changed = true;
    return summarizeStructure(current);
  });
  if (!changed) return state;
  return { ...state, string: { ...migrated, ...(structures.length > 0 ? { structures } : {}) } };
}

/**
 * The state a review shows: the snapshot, plus every event the log holds after it. A partial
 * log is fine — what came before the snapshot is inside it, `outputs` included.
 */
export function reviewState(file: SessionFile): SessionState {
  return withStoredPlans(
    replay(
      restore(file.snapshot),
      file.events.filter((event) => event.seq > file.snapshot.seq),
    ),
  );
}
