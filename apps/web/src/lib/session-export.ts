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
  listOf,
  replay,
  restore,
  snapshotOf,
  votesOf,
  type Artifact,
  type LsStringPlan,
  type SequencedEvent,
  type SessionState,
  type Snapshot,
  type StructurePlan,
} from '@libcon/engine';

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
    snapshot,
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
 * The state a review shows: the snapshot, plus every event the log holds after it. A partial
 * log is fine — what came before the snapshot is inside it, `outputs` included.
 */
export function reviewState(file: SessionFile): SessionState {
  return replay(
    restore(file.snapshot),
    file.events.filter((event) => event.seq > file.snapshot.seq),
  );
}

/** A person's display name, a group label, or the raw owner id when neither resolves. */
function ownerName(state: SessionState, owner: string): string {
  const member = state.roster.find((candidate) => candidate.peer === owner);
  if (member) return member.name;
  // Groups only exist for the step being played; an owner from an earlier step keeps its id.
  if (state.groups.some((group) => group.id === owner)) return `Group ${owner}`;
  return owner;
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

/** The plan declarations an artifact id has in a structure (step id, kind, scope). */
function declarationOf(
  structure: StructurePlan,
  stepId: string,
  artifactId: string,
): { kind: string; scope: string } | undefined {
  const step = structure.steps.find((candidate) => candidate.id === stepId);
  const artifact = step?.artifacts.find((candidate) => candidate.id === artifactId);
  return artifact ? { kind: artifact.kind, scope: artifact.scope } : undefined;
}

/** Every declaration an output's (step, artifact) id pair has anywhere in the string. */
function declarationsOf(
  string: LsStringPlan,
  stepId: string,
  artifactId: string,
): Array<{ kind: string; scope: string }> {
  const found: Array<{ kind: string; scope: string }> = [];
  for (const structure of string.structures) {
    const declaration = declarationOf(structure, stepId, artifactId);
    if (declaration && !found.some((entry) => entry.kind === declaration.kind)) {
      found.push(declaration);
    }
  }
  return found;
}

/** The outputs a step collects, in the session record's own (first-seen) order. */
function outputsFor(state: SessionState, stepId: string, artifactId: string): readonly Artifact[] {
  return state.outputs.filter(
    (output) => output.stepId === stepId && output.artifactId === artifactId,
  );
}

interface Commitment {
  readonly owner: string;
  readonly text: string;
  readonly updatedAt: number;
}

/**
 * One commitment per owner: their latest output whose declaration is `commitment`, in the
 * order the session first produced one.
 */
function commitmentsOf(state: SessionState): Commitment[] {
  const chosen = new Map<string, Commitment>();
  const order: string[] = [];
  for (const output of state.outputs) {
    const declarations = declarationsOf(state.string, output.stepId, output.artifactId);
    if (!declarations.some((declaration) => declaration.kind === 'commitment')) continue;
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

    for (const step of structure.steps) {
      blocks.push(`### ${step.title}`);
      blocks.push(step.prompt);
      for (const declared of step.artifacts) {
        if (declared.kind === 'none') continue;
        const outputs = outputsFor(state, step.id, declared.id);
        if (outputs.length === 0) continue;
        blocks.push(`#### ${declared.id} (${declared.kind}, ${declared.scope})`);
        if (declared.kind === 'votes') {
          blocks.push(voteLines(state, step.id, declared.id));
        } else if (declared.kind === 'list') {
          for (const output of outputs) {
            const items = listOf(output);
            blocks.push(
              [
                `- ${ownerName(state, output.owner)}:`,
                ...items.map((item, i) => `  ${i + 1}. ${item}`),
              ]
                .join('\n')
                .trimEnd(),
            );
          }
        } else {
          for (const output of outputs) {
            blocks.push(`- ${ownerName(state, output.owner)}: ${output.text}`);
          }
        }
      }
    }
  }

  blocks.push('## Commitments');
  const commitments = commitmentsOf(state);
  if (commitments.length === 0) {
    blocks.push('- None recorded.');
  } else {
    blocks.push(
      commitments
        .map((commitment) => `- ${ownerName(state, commitment.owner)}: ${commitment.text}`)
        .join('\n'),
    );
  }

  return `${blocks.join('\n\n')}\n`;
}

/** One line per dotted target (a card when the dot names one), the most-voted first. */
function voteLines(state: SessionState, stepId: string, artifactId: string): string {
  const counts = new Map<string, { for: string; entry: string; note?: string; count: number }>();
  for (const output of outputsFor(state, stepId, artifactId)) {
    for (const dot of votesOf(output)) {
      if (dot.side !== 'yes') continue;
      const key = `${dot.for}\u0000${dot.entry}\u0000${dot.note ?? ''}`;
      const held = counts.get(key);
      if (held) held.count += 1;
      else counts.set(key, { for: dot.for, entry: dot.entry, note: dot.note, count: 1 });
    }
  }
  // A dot on a card names the card's text, so the export reads as ideas, not ids.
  const cardText = (target: { for: string; entry: string; note?: string }): string => {
    if (target.note === undefined) return target.entry;
    const card = state.outputs.find(
      (value) =>
        value.owner === target.for &&
        value.artifactId === target.entry &&
        value.noteId === target.note,
    );
    return card ? `“${card.text}”` : target.entry;
  };
  return [...counts.values()]
    .sort(
      (first, second) =>
        second.count - first.count ||
        first.for.localeCompare(second.for) ||
        first.entry.localeCompare(second.entry),
    )
    .map(
      (target) => `- ${ownerName(state, target.for)} (${cardText(target)}): ${target.count} dot(s)`,
    )
    .join('\n');
}

/** The clipboard summary: what the string was and what it produced, in a few lines. */
export function sessionSummaryText(state: SessionState): string {
  const lines = [`${state.string.title} — ${state.roster.length} participants`];
  entriesOf(state.string).forEach(({ index, structure }, position) => {
    let notes = 0;
    let listEntries = 0;
    let commitments = 0;
    for (const output of state.outputs) {
      if (!structure.steps.some((step) => step.id === output.stepId)) continue;
      const declarations = declarationsOf(state.string, output.stepId, output.artifactId);
      if (declarations.some((declaration) => declaration.kind === 'notes')) notes += 1;
      if (declarations.some((declaration) => declaration.kind === 'list')) {
        listEntries += listOf(output).length;
      }
      if (declarations.some((declaration) => declaration.kind === 'commitment')) commitments += 1;
    }
    void index;
    lines.push(
      `${position + 1}. ${structure.title}: ${notes} notes, ${listEntries} list entries, ${commitments} commitments`,
    );
  });
  const commitments = commitmentsOf(state);
  if (commitments.length > 0) {
    lines.push('Commitments:');
    for (const commitment of commitments) {
      lines.push(`- ${ownerName(state, commitment.owner)}: ${commitment.text}`);
    }
  }
  return lines.join('\n');
}
