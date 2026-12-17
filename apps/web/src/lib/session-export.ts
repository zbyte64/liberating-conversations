/**
 * Session export: the review document (JSON) and the human document (Markdown), plus the
 * clipboard summary.
 *
 * Pure module: no DOM, no clock. `exportedAt` is supplied by the caller so a golden test can
 * pin the text, and so the export panel can capture one timestamp when it opens. The JSON is
 * the full event log plus a snapshot; importing it replays whatever the log does not already
 * cover onto the snapshot, which is why a participant's partial log still reviews completely:
 * `snapshot.state.outputs` carries every value the session produced.
 */
import {
  BOARD_STEP_ID,
  linesOf,
  listOf,
  ownerLabel,
  replay,
  restore,
  snapshotOf,
  stepArtifacts,
  structureOf,
  valuesAt,
  type Artifact,
  type ArtifactPlan,
  type LsStringPlan,
  type SequencedEvent,
  type SessionState,
  type Snapshot,
  type StepPlan,
  type StructurePlan,
} from '@libcon/engine';
import { migrateStoredSurface } from '@libcon/structures';

export const SESSION_FILE_FORMAT = 'libcon.session';
export const SESSION_FILE_VERSION = '0.1';

/** The JSON document a session exports and the history stores. */
export interface SessionFile {
  readonly format: typeof SESSION_FILE_FORMAT;
  readonly version: string;
  readonly roomId: string;
  /** Milliseconds since the epoch, supplied by the caller. */
  readonly exportedAt: number;
  readonly snapshot: Snapshot;
  /** The exporter's log, ascending seq. A participant's starts after the snapshot it adopted. */
  readonly events: readonly SequencedEvent[];
}

/** The JSON document for a session, with key order fixed so the bytes are stable. */
export function exportSessionJson(options: {
  readonly roomId: string;
  readonly state: SessionState;
  readonly events: readonly SequencedEvent[];
  readonly exportedAt: number;
}): string {
  const file: SessionFile = {
    format: SESSION_FILE_FORMAT,
    version: SESSION_FILE_VERSION,
    roomId: options.roomId,
    exportedAt: options.exportedAt,
    snapshot: snapshotOf(options.state, options.state.updatedAt),
    events: [...options.events].sort((first, second) => first.seq - second.seq),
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
  const file: SessionFile = {
    format: SESSION_FILE_FORMAT,
    version,
    roomId: typeof record['roomId'] === 'string' ? record['roomId'] : '',
    exportedAt: typeof record['exportedAt'] === 'number' ? record['exportedAt'] : 0,
    snapshot: { ...snapshot, state: withStoredLayouts(snapshot.state) },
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
 * Stored-data migration (ADR 0035 §1): a saved session from before layouts records its steps'
 * surfaces with `template`. Convert those once to the equivalent `layout` before the state is
 * reviewed, so old saved sessions still render. New plans already carry `layout`.
 */
function withStoredLayouts(state: SessionState): SessionState {
  const string = state.string;
  if (string?.structures === undefined) return state;
  const structures = string.structures.map((structure) => ({
    ...structure,
    steps: structure.steps.map((step) => {
      if (step.surface === undefined) return step;
      const surface = migrateStoredSurface(step.surface);
      return surface === undefined ? step : { ...step, surface };
    }),
  }));
  return { ...state, string: { ...string, structures } };
}

/**
 * The state a review shows: the snapshot, plus every event the log holds after it. A partial
 * log is fine — what came before the snapshot is inside it, `outputs` included.
 */
export function reviewState(file: SessionFile): SessionState {
  return withStoredLayouts(
    replay(
      restore(file.snapshot),
      file.events.filter((event) => event.seq > file.snapshot.seq),
    ),
  );
}

/** Entries of a string, with the plan each one runs (an unresolvable entry is skipped). */
function entriesOf(string: LsStringPlan): Array<{ index: number; structure: StructurePlan }> {
  const resolved: Array<{ index: number; structure: StructurePlan }> = [];
  string.steps.forEach((entry, index) => {
    const structure = string.structures.find((candidate) => candidate.id === entry.structureId);
    if (structure) resolved.push({ index, structure });
  });
  return resolved;
}

/** The declaration a value was written under, in the structure instance it belongs to. */
function declaredOf(state: SessionState, output: Artifact): ArtifactPlan | undefined {
  return stepArtifacts(structureOf(state, output), output.stepId).find(
    (declared) => declared.id === output.artifactId,
  );
}

interface Commitment {
  readonly owner: string;
  readonly text: string;
  readonly updatedAt: number;
}

/**
 * One commitment per owner: their latest live output whose declaration is `commitment`, in the
 * order the session first produced one.
 */
function commitmentsOf(state: SessionState): Commitment[] {
  const chosen = new Map<string, Commitment>();
  const order: string[] = [];
  for (const output of state.outputs) {
    if (output.deleted === true || declaredOf(state, output)?.kind !== 'commitment') continue;
    const previous = chosen.get(output.owner);
    if (!previous) order.push(output.owner);
    if (!previous || output.updatedAt >= previous.updatedAt) {
      chosen.set(output.owner, {
        owner: output.owner,
        text: output.text,
        updatedAt: output.updatedAt,
      });
    }
  }
  return order.map((owner) => chosen.get(owner) as Commitment);
}

/**
 * One declared artifact of one step, as Markdown bullets under its heading; none when nothing
 * live was recorded. `instance` is the structure instance's values, so a card reads its text.
 */
function declaredBlock(
  state: SessionState,
  instance: readonly Artifact[],
  step: StepPlan,
  declared: ArtifactPlan,
  values: readonly Artifact[],
): string | undefined {
  const bullets =
    declared.kind === 'votes'
      ? linesOf(state, declared, values, instance, step.artifacts).map((line) => `- ${line}`)
      : values.flatMap((value) => {
          const who = ownerLabel(state, value.owner);
          const lines = linesOf(state, declared, [value], instance, step.artifacts);
          if (declared.kind === 'list') {
            return lines.length === 0
              ? []
              : [`- ${who}:`, ...lines.map((item, i) => `  ${i + 1}. ${item}`)];
          }
          return lines.map((line) => `- ${who}: ${line}`);
        });
  if (bullets.length === 0) return undefined;
  return `#### ${declared.label ?? declared.id}\n\n${bullets.join('\n')}`;
}

/** The session as Markdown: the review document people can keep or paste. */
export function exportSessionMarkdown(options: {
  readonly roomId: string;
  readonly state: SessionState;
  readonly exportedAt: number;
}): string {
  const { state } = options;
  const string = state.string;
  const blocks: string[] = [];

  blocks.push(`# ${string.title}`);
  blocks.push(string.summary);
  blocks.push(
    [
      `- Room: ${options.roomId}`,
      `- Exported: ${new Date(options.exportedAt).toISOString()}`,
      `- Participants: ${state.roster.map((member) => member.name).join(', ')}`,
      `- Local saving: ${state.settings.disableLocalSaving ? 'disabled by the host' : 'allowed'}`,
    ].join('\n'),
  );

  // The agenda is the whole string, reached or not: a mid-session export still says what the
  // string was going to do.
  blocks.push('## Agenda');
  blocks.push(
    entriesOf(string)
      .map(({ index, structure }) => {
        const ms = structure.steps.reduce(
          (total, step) => total + step.durationMs * step.rounds,
          0,
        );
        return `${index + 1}. ${structure.title} (${structure.steps.length} steps, ${Math.round(
          ms / 60_000,
        )} min)`;
      })
      .join('\n'),
  );

  for (const { index, structure } of entriesOf(string)) {
    const entry = string.steps[index];
    blocks.push(`## ${index + 1}. ${structure.title}`);
    blocks.push(`Invitation: ${entry?.invitation ?? structure.invitation}`);
    blocks.push(structure.summary);
    blocks.push(`Attribution: ${structure.attribution.authors} — ${structure.attribution.url}`);

    // One structure instance's values: a step id repeats across structures, so the values of
    // another instance of the same structure (or another structure) never appear here.
    const instance = state.outputs.filter(
      (output) => output.entry === undefined || output.entry === index,
    );
    for (const step of structure.steps) {
      blocks.push(`### ${step.title}`);
      blocks.push(step.prompt);
      for (const declared of step.artifacts) {
        if (declared.kind === 'none') continue;
        const values = valuesAt(state.outputs, index, step.id, declared.id);
        const block = declaredBlock(state, instance, step, declared, values);
        if (block) blocks.push(block);
      }
    }
  }

  // String-level side boards belong to the whole string, not to any one structure (ADR 0035 §5).
  const boards = string.boards ?? [];
  if (boards.length > 0) {
    blocks.push('## Boards');
    for (const board of boards) {
      blocks.push(`### ${board.label}`);
      if (board.prompt !== undefined) blocks.push(board.prompt);
      const notes = state.outputs.filter(
        (output) =>
          output.stepId === BOARD_STEP_ID &&
          output.artifactId === board.id &&
          output.deleted !== true,
      );
      blocks.push(
        notes.length === 0
          ? '- None recorded.'
          : notes
              .map((note) => {
                const status = note.status === 'addressed' ? ' (addressed)' : '';
                return `- ${ownerLabel(state, note.owner)}${status}: ${note.text}`;
              })
              .join('\n'),
      );
    }
  }

  blocks.push('## Commitments');
  const commitments = commitmentsOf(state);
  if (commitments.length === 0) {
    blocks.push('- None recorded.');
  } else {
    blocks.push(
      commitments
        .map((commitment) => `- ${ownerLabel(state, commitment.owner)}: ${commitment.text}`)
        .join('\n'),
    );
  }

  return `${blocks.join('\n\n')}\n`;
}

/** The clipboard summary: what the string was and what it produced, in a few lines. */
export function sessionSummaryText(state: SessionState): string {
  const lines = [`${state.string.title} — ${state.roster.length} participants`];
  entriesOf(state.string).forEach(({ index, structure }, position) => {
    const kindOf = (output: Artifact): string | undefined =>
      stepArtifacts(structure, output.stepId).find((declared) => declared.id === output.artifactId)
        ?.kind;
    let notes = 0;
    let listEntries = 0;
    let commitments = 0;
    for (const output of state.outputs) {
      if (output.deleted === true) continue;
      if (output.entry !== undefined && output.entry !== index) continue;
      const kind = kindOf(output);
      if (kind === 'notes') notes += 1;
      if (kind === 'list') listEntries += listOf(output).length;
      if (kind === 'commitment') commitments += 1;
    }
    lines.push(
      `${position + 1}. ${structure.title}: ${notes} notes, ${listEntries} list entries, ${commitments} commitments`,
    );
  });
  const boardNotes = state.outputs.filter(
    (output) => output.stepId === BOARD_STEP_ID && output.deleted !== true,
  );
  if (boardNotes.length > 0) lines.push(`Boards: ${boardNotes.length} notes`);
  const commitments = commitmentsOf(state);
  if (commitments.length > 0) {
    lines.push('Commitments:');
    for (const commitment of commitments) {
      lines.push(`- ${ownerLabel(state, commitment.owner)}: ${commitment.text}`);
    }
  }
  return lines.join('\n');
}
