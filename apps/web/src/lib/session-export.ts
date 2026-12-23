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
  boardNoteLine,
  chainGroups,
  commitmentLine,
  isVisibleTo,
  linesOf,
  listOf,
  ownerLabel,
  processChangeLines,
  redactEventForViewer,
  redactStateForViewer,
  replay,
  restore,
  snapshotOf,
  stepArtifacts,
  structureOf,
  turnRoundLines,
  valuesAt,
  votesOf,
  type Artifact,
  type ArtifactPlan,
  type LsStringPlan,
  type SequencedEvent,
  type SessionState,
  type Snapshot,
  type StepPlan,
  type StructurePlan,
} from '@libcon/engine';
import {
  isCustomStructureId,
  migrateLegacyTempoOverrides,
  resolveStructure,
  stepBoard,
  summarizeStructure,
  surfaceUsesLayout,
} from '@libcon/structures';
import { assembleStatement, type StatementCardInput } from '@libcon/agent-peer';

export const SESSION_FILE_FORMAT = 'libcon.session';
export const SESSION_FILE_VERSION = '0.1';

/** The JSON document a session exports and the history stores. */
export interface SessionFile {
  readonly format: typeof SESSION_FILE_FORMAT;
  readonly version: string;
  readonly roomId: string;
  /** The run this export belongs to, 1-based (ADR 0048). */
  readonly run: number;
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
  /** Whose copy this is: private values of other authors leave the snapshot and events. */
  readonly viewer?: string | null;
}): string {
  const viewer = options.viewer ?? null;
  const state = redactStateForViewer(options.state, viewer);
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
    run,
    exportedAt: options.exportedAt,
    snapshot: snapshotOf(state, options.state.updatedAt),
    events: events.map((entry) => ({
      ...entry,
      event: redactEventForViewer(options.state, entry.event, viewer),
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
  readonly stepId: string;
  readonly artifactId: string;
  readonly due?: string;
  readonly relayedBy?: string;
  readonly updatedAt: number;
}

/**
 * One commitment per owner: their latest live output whose declaration is `commitment`, in the
 * order the session first produced one.
 */
function commitmentsOf(state: SessionState, viewer: string | null = null): Commitment[] {
  const chosen = new Map<string, Commitment>();
  const order: string[] = [];
  for (const output of state.outputs) {
    if (output.deleted === true || declaredOf(state, output)?.kind !== 'commitment') continue;
    if (!isVisibleTo(state, output, viewer)) continue;
    const previous = chosen.get(output.owner);
    if (!previous) order.push(output.owner);
    if (!previous || output.updatedAt >= previous.updatedAt) {
      chosen.set(output.owner, {
        owner: output.owner,
        text: output.text,
        stepId: output.stepId,
        artifactId: output.artifactId,
        ...(output.due !== undefined ? { due: output.due } : {}),
        ...(output.relayedBy !== undefined ? { relayedBy: output.relayedBy } : {}),
        updatedAt: output.updatedAt,
      });
    }
  }
  return order.map((owner) => chosen.get(owner) as Commitment);
}

/**
 * The values a step shows for one artifact: what was written during the step, plus for a
 * position, placement or placed note carried in from an earlier step of the same entry, each
 * person's latest earlier value, so a step nobody rewrote still reads what the room decided.
 */
function valuesForStep(
  instance: readonly Artifact[],
  structure: StructurePlan,
  stepIndex: number,
  step: StepPlan,
  declared: ArtifactPlan,
  current: readonly Artifact[],
): Artifact[] {
  const order = new Map(structure.steps.map((candidate, index) => [candidate.id, index]));
  const seenOwners = new Set(current.map((value) => value.owner));
  const seenCards = new Set(
    current.flatMap((value) =>
      value.noteId !== undefined ? [`${value.owner}\u0000${value.noteId}`] : [],
    ),
  );
  const earlier = new Map<string, Artifact>();
  for (const output of instance) {
    if (output.deleted === true || output.artifactId !== declared.id) continue;
    const at = order.get(output.stepId);
    if (at === undefined || at >= stepIndex) continue;
    const earlierKind = structure.steps[at]?.artifacts.find(
      (candidate) => candidate.id === declared.id,
    )?.kind;
    if (earlierKind !== declared.kind) continue;
    const key =
      declared.kind === 'notes' && output.noteId !== undefined
        ? `${output.owner}\u0000${output.noteId}`
        : output.owner;
    const previous = earlier.get(key);
    if (
      previous === undefined ||
      at > (order.get(previous.stepId) ?? -1) ||
      (at === (order.get(previous.stepId) ?? -1) && output.updatedAt >= previous.updatedAt)
    ) {
      earlier.set(key, output);
    }
  }
  const result = [...current];
  if (declared.kind === 'position' || declared.kind === 'placement') {
    for (const [owner, value] of earlier) {
      if (!seenOwners.has(owner)) result.push(value);
    }
  } else if (declared.kind === 'notes' && step.surface?.board !== undefined) {
    for (const [key, value] of earlier) {
      if ((value.pos !== undefined || value.zone !== undefined) && !seenCards.has(key)) {
        result.push(value);
      }
    }
  }
  return result;
}

/**
 * The zone names a card sits in: its stored zone and the declaration's label on a board step
 * (ADR 0040 §7). A card saved before zones were stored has none, so its export names no zone.
 */
function zoneLabelsFor(step: StepPlan, declared: ArtifactPlan, value: Artifact): string[] {
  if (step.surface?.board === undefined || value.zone === undefined) return [];
  const label = declared.zones?.find((zone) => zone.id === value.zone)?.label;
  return [(label ?? value.zone).replace(/\n/g, ' ')];
}

/** The cards of a votes artifact ranked by their "yes" dots, most-dotted first. */
function votedTitles(instance: readonly Artifact[], dotsArtifactId: string): string[] {
  const counts = new Map<string, number>();
  for (const output of instance) {
    if (output.artifactId !== dotsArtifactId || output.deleted === true) continue;
    for (const dot of votesOf(output)) {
      if (dot.side !== 'yes' || dot.note === undefined) continue;
      counts.set(dot.note, (counts.get(dot.note) ?? 0) + 1);
    }
  }
  const texts = new Map<string, string>();
  for (const output of instance) {
    if (output.noteId !== undefined && output.deleted !== true)
      texts.set(output.noteId, output.text);
  }
  return [...counts.entries()]
    .sort((first, second) => second[1] - first[1])
    .map(([note]) => texts.get(note))
    .filter((text): text is string => text !== undefined);
}

/** The axis titles a step shows: a board's vote-derived slots. */
function stepAxes(
  instance: readonly Artifact[],
  structure: StructurePlan,
  step: StepPlan,
): string[] {
  const board = stepBoard(structure, step);
  if (board?.slots === undefined) return [];
  const ranked = new Map<string, string[]>();
  const titles: string[] = [];
  for (const slot of board.slots) {
    if (!('from' in slot)) continue;
    let list = ranked.get(slot.from.artifact);
    if (list === undefined) {
      list = votedTitles(instance, slot.from.artifact);
      ranked.set(slot.from.artifact, list);
    }
    const title = list[slot.from.rank - 1];
    if (title !== undefined) titles.push(title);
  }
  return titles;
}

/** The nested bullets of every chain rooted in this step's values, for a self-attaching board. */
function chainBullets(
  state: SessionState,
  structure: StructurePlan,
  stepIndex: number,
  declared: ArtifactPlan,
  instance: readonly Artifact[],
  values: readonly Artifact[],
): string[] {
  const order = new Map(structure.steps.map((candidate, index) => [candidate.id, index]));
  const latest = new Map<string, Artifact>();
  const versions: Artifact[] = [];
  for (const value of instance) {
    if (value.artifactId !== declared.id || value.deleted === true || value.noteId === undefined) {
      continue;
    }
    const at = order.get(value.stepId);
    if (at !== undefined && at > stepIndex) continue;
    versions.push(value);
  }
  for (const value of versions) {
    const at = order.get(value.stepId) ?? -1;
    const previous = latest.get(value.noteId as string);
    const previousAt = previous === undefined ? -2 : (order.get(previous.stepId) ?? -1);
    if (
      previous === undefined ||
      at > previousAt ||
      (at === previousAt && value.updatedAt >= previous.updatedAt)
    ) {
      latest.set(value.noteId as string, value);
    }
  }
  const currentIds = new Set(
    values.flatMap((value) => (value.noteId !== undefined ? [value.noteId] : [])),
  );
  const bullets: string[] = [];
  for (const chain of chainGroups([...latest.values()])) {
    if (
      !chain.nodes.some(
        (node) => node.value.noteId !== undefined && currentIds.has(node.value.noteId),
      )
    ) {
      continue;
    }
    const relayed = (value: Artifact): string =>
      value.relayedBy === undefined ? '' : ` (relayed by ${ownerLabel(state, value.relayedBy)})`;
    bullets.push(`- ${ownerLabel(state, chain.root.owner)}${relayed(chain.root)}:`);
    for (const node of chain.nodes) {
      const tag =
        node.value.owner === chain.root.owner ? '' : ` (${ownerLabel(state, node.value.owner)})`;
      bullets.push(
        `${'  '.repeat(node.depth + 1)}- ${node.value.text}${tag}${relayed(node.value)}`,
      );
    }
  }
  return bullets;
}

/** Whether this step is the last one in the structure that declares `artifactId`. */
function lastDeclaration(structure: StructurePlan, stepIndex: number, artifactId: string): boolean {
  return !structure.steps
    .slice(stepIndex + 1)
    .some((step) => step.artifacts.some((artifact) => artifact.id === artifactId));
}

/** Whether the structure's entry has reached `stepIndex` (an export may be taken mid-session). */
function reachedStep(
  state: SessionState,
  entryIndex: number,
  structure: StructurePlan,
  stepIndex: number,
): boolean {
  const reached = state.reached?.find((entry) => entry.stringIndex === entryIndex);
  if (reached !== undefined) return stepIndex <= reached.stepIndex;
  if (state.stringIndex === null || state.stopped) return true;
  if (state.stringIndex !== entryIndex) return state.stringIndex > entryIndex;
  if (state.summary?.stringIndex === entryIndex && state.summary.structureId === structure.id) {
    return true;
  }
  return state.current?.structureId === structure.id && stepIndex <= state.current.stepIndex;
}

/** The live cards of a slotted notes artifact, newest copy of each card, in write order. */
function slottedCards(
  structure: StructurePlan,
  declared: ArtifactPlan,
  instance: readonly Artifact[],
): Artifact[] {
  const order = new Map(structure.steps.map((step, index) => [step.id, index]));
  const keys: string[] = [];
  const latest = new Map<string, Artifact>();
  for (const value of instance) {
    if (value.artifactId !== declared.id || value.noteId === undefined) continue;
    const key = `${value.owner}\u0000${value.noteId}`;
    if (!latest.has(key)) keys.push(key);
    const previous = latest.get(key);
    const at = order.get(value.stepId) ?? -1;
    const previousAt = previous === undefined ? -2 : (order.get(previous.stepId) ?? -1);
    if (
      previous === undefined ||
      at > previousAt ||
      (at === previousAt && value.updatedAt >= previous.updatedAt)
    ) {
      latest.set(key, value);
    }
  }
  const slots = new Set((declared.slots ?? []).map((slot) => slot.id));
  return keys.flatMap((key) => {
    const value = latest.get(key);
    if (
      value === undefined ||
      value.deleted === true ||
      value.slot === undefined ||
      !slots.has(value.slot) ||
      value.text.trim() === ''
    ) {
      return [];
    }
    return [value];
  });
}

/** The dots the instance's per-slot vote put on each card of `notesId`. */
function slotDots(
  structure: StructurePlan,
  notesId: string,
  instance: readonly Artifact[],
): Map<string, number> {
  const perSlot = new Set<string>();
  for (const step of structure.steps) {
    for (const artifact of step.artifacts) {
      if (artifact.kind === 'votes' && artifact.perSlot === true) perSlot.add(artifact.id);
    }
  }
  const counts = new Map<string, number>();
  for (const value of instance) {
    if (!perSlot.has(value.artifactId) || value.deleted === true) continue;
    for (const dot of votesOf(value)) {
      if (dot.side !== 'yes' || dot.note === undefined || dot.entry !== notesId) continue;
      counts.set(dot.note, (counts.get(dot.note) ?? 0) + 1);
    }
  }
  return counts;
}

/** The assembled sentence of a slotted statement, emitted once under the structure's last step. */
function assembledStatement(
  state: SessionState,
  structure: StructurePlan,
  entryIndex: number,
  stepIndex: number,
  declared: ArtifactPlan,
  instance: readonly Artifact[],
): string | undefined {
  if (
    declared.kind !== 'notes' ||
    declared.slots === undefined ||
    declared.slots.length === 0 ||
    declared.sentence === undefined ||
    !lastDeclaration(structure, stepIndex, declared.id) ||
    !reachedStep(state, entryIndex, structure, stepIndex)
  ) {
    return undefined;
  }
  const cards = slottedCards(structure, declared, instance);
  const dots = slotDots(structure, declared.id, instance);
  const inputs: StatementCardInput[] = cards.flatMap((card) => {
    if (card.noteId === undefined || card.slot === undefined) return [];
    return [
      {
        artifactId: declared.id,
        noteId: card.noteId,
        owner: card.owner,
        ownerName: ownerLabel(state, card.owner),
        text: card.text,
        slot: card.slot,
        dots: dots.get(card.noteId) ?? 0,
      },
    ];
  });
  if (inputs.length === 0) return undefined;
  const sentence = assembleStatement(declared.sentence, declared.slots, inputs).sentence;
  return `#### Assembled statement\n\n${sentence}`;
}

/**
 * One declared artifact of one step, as Markdown bullets under its heading; none when nothing
 * live was recorded. `instance` is the structure instance's values, so a card reads its text.
 * A slotted statement adds its assembled sentence before the cards, once, on its last step.
 */
function declaredBlock(
  state: SessionState,
  structure: StructurePlan,
  entryIndex: number,
  stepIndex: number,
  instance: readonly Artifact[],
  outputs: readonly Artifact[],
  step: StepPlan,
  declared: ArtifactPlan,
  values: readonly Artifact[],
): string | undefined {
  const statement = assembledStatement(state, structure, entryIndex, stepIndex, declared, instance);
  // A reply (ADR 0041) follows the card it answers, one level in; an orphan stays a root.
  const shown = new Set(values.map((value) => value.noteId));
  const isReply = (value: Artifact): boolean =>
    value.replyTo !== undefined && shown.has(value.replyTo);
  const ordered = values.flatMap((value) =>
    isReply(value)
      ? []
      : [value, ...values.filter((reply) => isReply(reply) && reply.replyTo === value.noteId)],
  );
  const bullets =
    declared.kind === 'votes' ||
    declared.kind === 'score' ||
    (declared.kind === 'choice' && declared.consent === true)
      ? linesOf(state, declared, values, instance, step.artifacts, outputs).map(
          (line) => `- ${line}`,
        )
      : declared.kind === 'notes' && declared.attachTo === declared.id
        ? chainBullets(state, structure, stepIndex, declared, instance, values)
        : ordered.flatMap((value) => {
            const who = ownerLabel(state, value.owner);
            const indent = isReply(value) ? '  ' : '';
            const relayed =
              value.relayedBy === undefined
                ? ''
                : ` (relayed by ${ownerLabel(state, value.relayedBy)})`;
            const zones = declared.kind === 'notes' ? zoneLabelsFor(step, declared, value) : [];
            const suffix = zones.length > 0 ? ` — ${zones.join(', ')}` : '';
            const lines = linesOf(state, declared, [value], instance, step.artifacts, outputs).map(
              (line) => `${line}${suffix}`,
            );
            if (declared.kind === 'list') {
              return lines.length === 0
                ? []
                : [`- ${who}${relayed}:`, ...lines.map((item, i) => `  ${i + 1}. ${item}`)];
            }
            return lines.map((line) => `${indent}- ${who}${relayed}: ${line}`);
          });
  if (bullets.length === 0) return statement;
  const cards = `#### ${declared.label ?? declared.id}\n\n${bullets.join('\n')}`;
  return statement === undefined ? cards : `${statement}\n\n${cards}`;
}

/** The session as Markdown: the review document people can keep or paste. */
export function exportSessionMarkdown(options: {
  readonly roomId: string;
  readonly state: SessionState;
  readonly exportedAt: number;
  /** Whose copy this is: private values of other authors are left out. */
  readonly viewer?: string | null;
}): string {
  const { state } = options;
  const viewer = options.viewer ?? null;
  const string = state.string;
  const blocks: string[] = [];

  blocks.push(`# ${string.title}`);
  blocks.push(`Invitation: ${string.invitation}`);
  blocks.push(string.summary);
  const participants = state.roster.filter(
    (member) => !(member.kind === 'guest' && member.guest !== undefined),
  );
  const guests = state.roster.filter(
    (member) => member.kind === 'guest' && member.guest !== undefined,
  );
  blocks.push(
    [
      `- Room: ${options.roomId}`,
      `- Run: ${state.run ?? 1}`,
      `- Exported: ${new Date(options.exportedAt).toISOString()}`,
      `- Participants: ${participants.map((member) => member.name).join(', ')}`,
      ...(guests.length > 0
        ? [`- Guests: ${guests.map((member) => `${member.name} (guest)`).join(', ')}`]
        : []),
      `- Local saving: ${state.settings.disableLocalSaving ? 'disabled by the host' : 'allowed'}`,
    ].join('\n'),
  );

  // The agenda is the whole string, reached or not: a mid-session export still says what the
  // string was going to do.
  blocks.push('## Agenda');
  blocks.push(
    entriesOf(string)
      .map(({ index, structure }) => {
        const entry = string.steps[index];
        const ms =
          entry?.timeBoxMinutes !== undefined
            ? entry.timeBoxMinutes * 60_000
            : structure.steps.reduce((total, step) => total + step.durationMs * step.rounds, 0);
        const custom = isCustomStructureId(structure.id) ? 'Custom, ' : '';
        return `${index + 1}. ${structure.title} (${custom}${structure.steps.length} steps, ${Math.round(
          ms / 60_000,
        )} min)`;
      })
      .join('\n'),
  );

  for (const { index, structure } of entriesOf(string)) {
    const entry = string.steps[index];
    const custom = isCustomStructureId(structure.id);
    blocks.push(`## ${index + 1}. ${structure.title}${custom ? ' (Custom)' : ''}`);
    blocks.push(`Invitation: ${entry?.invitation ?? structure.invitation}`);
    blocks.push(structure.summary);
    blocks.push(
      [
        `Attribution:${custom ? ' Custom —' : ''} ${structure.attribution.authors}`,
        ...(structure.attribution.url !== undefined ? [`— ${structure.attribution.url}`] : []),
        ...(structure.attribution.note !== undefined ? [`— ${structure.attribution.note}`] : []),
      ].join(' '),
    );

    // One structure instance's values: a step id repeats across structures, so the values of
    // another instance of the same structure (or another structure) never appear here.
    // Privacy first: a held or left-behind value of another author never enters the export.
    const instance = state.outputs.filter(
      (output) =>
        (output.entry === undefined || output.entry === index) &&
        isVisibleTo(state, output, viewer),
    );
    const outputs = state.outputs.filter((output) => isVisibleTo(state, output, viewer));
    for (const [stepIndex, step] of structure.steps.entries()) {
      blocks.push(`### ${step.title}`);
      blocks.push(step.prompt);
      const axes = stepAxes(instance, structure, step);
      if (axes.length > 0) {
        blocks.push(
          `Axes: ${axes
            .slice(0, 2)
            .map((title) => `“${title}”`)
            .join(' × ')}`,
        );
      }
      for (const declared of step.artifacts) {
        if (declared.kind === 'none') continue;
        const written = valuesAt(state.outputs, index, step.id, declared.id).filter((value) =>
          isVisibleTo(state, value, viewer),
        );
        const values = valuesForStep(instance, structure, stepIndex, step, declared, written);
        const block = declaredBlock(
          state,
          structure,
          index,
          stepIndex,
          instance,
          outputs,
          step,
          declared,
          values,
        );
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
          output.deleted !== true &&
          isVisibleTo(state, output, viewer),
      );
      blocks.push(
        notes.length === 0
          ? '- None recorded.'
          : notes.map((note) => `- ${boardNoteLine(state, note)}`).join('\n'),
      );
    }
  }

  const turns = turnRoundLines(state);
  if (turns.length > 0) {
    blocks.push('## Speaking rounds');
    blocks.push(turns.join('\n'));
  }

  const processLines = processChangeLines(state);
  if (processLines.length > 0) {
    blocks.push('## Process changes');
    blocks.push(processLines.join('\n'));
  }

  blocks.push('## Commitments');
  const commitments = commitmentsOf(state, viewer);
  const carried = state.outputs.filter(
    (output) =>
      output.stepId === BOARD_STEP_ID &&
      output.ledger?.kind === 'commitment' &&
      output.deleted !== true &&
      isVisibleTo(state, output, viewer),
  );
  if (commitments.length === 0 && carried.length === 0) {
    blocks.push('- None recorded.');
  } else {
    blocks.push(
      [
        ...commitments.map((commitment) => {
          const relayed =
            commitment.relayedBy === undefined
              ? ''
              : ` (relayed by ${ownerLabel(state, commitment.relayedBy)})`;
          return `- ${ownerLabel(state, commitment.owner)}${relayed}: ${commitmentLine(state, commitment)}`;
        }),
        ...carried.map((commitment) => {
          const tags: string[] = ['earlier'];
          if (commitment.status !== undefined) tags.push(commitment.status);
          const due = commitment.due !== undefined ? ` — by ${commitment.due}` : '';
          const helpers =
            (commitment.ledger?.helpers?.length ?? 0) > 0
              ? ` · helpers: ${(commitment.ledger?.helpers ?? []).join(', ')}`
              : '';
          return `- ${commitment.ledger?.by.name ?? ownerLabel(state, commitment.owner)} (${tags.join(', ')}): ${commitment.text}${due}${helpers}`;
        }),
      ].join('\n'),
    );
  }

  return `${blocks.join('\n\n')}\n`;
}

/** The clipboard summary: what the string was and what it produced, in a few lines. */
export function sessionSummaryText(state: SessionState, viewer: string | null = null): string {
  const participants = state.roster.filter(
    (member) => !(member.kind === 'guest' && member.guest !== undefined),
  ).length;
  const lines = [`${state.string.title} — ${participants} participants`];
  entriesOf(state.string).forEach(({ index, structure }, position) => {
    const kindOf = (output: Artifact): string | undefined =>
      stepArtifacts(structure, output.stepId).find((declared) => declared.id === output.artifactId)
        ?.kind;
    let notes = 0;
    let listEntries = 0;
    let commitments = 0;
    for (const output of state.outputs) {
      if (output.deleted === true) continue;
      if (!isVisibleTo(state, output, viewer)) continue;
      if (output.entry !== undefined && output.entry !== index) continue;
      const kind = kindOf(output);
      if (kind === 'notes') notes += 1;
      if (kind === 'list') listEntries += listOf(output).length;
      if (kind === 'commitment') commitments += 1;
    }
    const custom = isCustomStructureId(structure.id) ? ' (Custom)' : '';
    lines.push(
      `${position + 1}. ${structure.title}${custom}: ${notes} notes, ${listEntries} list entries, ${commitments} commitments`,
    );
  });
  const boardNotes = state.outputs.filter(
    (output) =>
      output.stepId === BOARD_STEP_ID &&
      output.deleted !== true &&
      output.ledger?.kind !== 'commitment',
  );
  if (boardNotes.length > 0) {
    const kept = boardNotes.filter((note) => note.kept === true).length;
    lines.push(`Boards: ${boardNotes.length} notes${kept > 0 ? ` (${kept} kept)` : ''}`);
  }
  const commitments = commitmentsOf(state, viewer);
  if (commitments.length > 0) {
    lines.push('Commitments:');
    for (const commitment of commitments) {
      const relayed =
        commitment.relayedBy === undefined
          ? ''
          : ` (relayed by ${ownerLabel(state, commitment.relayedBy)})`;
      lines.push(
        `- ${ownerLabel(state, commitment.owner)}${relayed}: ${commitmentLine(state, commitment)}`,
      );
    }
  }
  return lines.join('\n');
}
