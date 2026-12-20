/**
 * The diff a human reads before accepting an agent's proposed string (Phase 6, design mode).
 *
 * Entry-level, by position and structure id: the proposal is the same shape as the string the
 * room was about to start, so a reader is comparing two plans, not two documents. A changed
 * duration or a moved entry shows up as one line out and one line in, which is what the
 * accept/reject decision is made on. A custom (`x-`) entry also lists every step it runs —
 * grouping, rounds, tempo, roles, routing, artifacts, visibility and board — because a human
 * is accepting a structure the library has never seen (ADR 0040 §3).
 */
import { isCustomStructureId, resolveStructure } from '@libcon/structures';

import { FULL_DURATION, formatDuration, structureTimeMs } from '#lib/builder';

/** One entry as a builder string or as an engine plan describes it. */
export interface DiffableEntry {
  readonly structureId: string;
  /** The builder's duration scale (1000 is the definition's own pace), when this is a draft. */
  readonly durationMs?: number;
}

/** One artifact a plan declares, as the diff lists it. */
export interface DiffableArtifact {
  readonly id?: string;
  readonly kind?: string | { readonly kind?: string };
  readonly label?: string;
  readonly scope?: string;
  readonly carry?: string;
  readonly held?: boolean;
  readonly reveal?: string;
}

/** One board a plan carries. */
export interface DiffableBoard {
  readonly id?: string;
  readonly title?: string;
  readonly svg: string;
}

/** One step of a resolved structure, as the diff reads it. */
export interface DiffableStep {
  readonly id?: string;
  readonly title?: string;
  readonly prompt?: string;
  readonly facilitatorNote?: string;
  readonly grouping?: {
    readonly kind?: string;
    readonly min?: number;
    readonly max?: number;
    readonly size?: number;
    readonly count?: number;
    readonly from?: string;
    readonly axis?: string;
    readonly round?: number;
  };
  readonly durationMs: number;
  readonly rounds?: number;
  readonly tempo?: unknown;
  readonly roles?: {
    readonly round?: number;
    readonly pick?: string;
    readonly seats?: number;
  };
  readonly routing?: {
    readonly of?: string;
    readonly round?: number;
    readonly action?: string;
    readonly deal?: string;
  };
  readonly visibility?: string;
  readonly artifacts?: readonly DiffableArtifact[];
  readonly surface?: { readonly board?: string; readonly component?: string };
}

/**
 * The resolved structure of one entry, as an engine plan carries it: its steps already have
 * the entry's duration scale baked in, so their sum is what the entry actually runs.
 */
export interface DiffableStructure {
  readonly id?: string;
  readonly title?: string;
  readonly attribution?: {
    readonly authors?: string;
    readonly url?: string;
    readonly note?: string;
  };
  readonly boards?: readonly DiffableBoard[];
  readonly steps: readonly DiffableStep[];
}

/** The fields a diff reads: a builder draft and an engine plan both satisfy it. */
export interface DiffableString {
  readonly title: string;
  readonly invitation: string;
  readonly steps: readonly DiffableEntry[];
  /** Plans (from a proposal) or inline definitions (from a builder draft). */
  readonly structures?: readonly unknown[];
}

/** One line of the diff: an entry (or the string's own wording) added, removed or unchanged. */
export interface DiffLine {
  readonly kind: 'add' | 'remove' | 'same' | 'detail';
  readonly text: string;
}

/** One artifact row of a custom step. */
export interface CustomArtifactDiff {
  readonly label: string;
  readonly kind: string;
  readonly scope: string;
  readonly carry: string;
  readonly held: string;
  readonly reveal: string;
}

/** One step of a custom structure, listed in full before acceptance. */
export interface CustomStepDiff {
  readonly id: string;
  readonly title: string;
  readonly grouping: string;
  readonly rounds: number;
  readonly tempo: string;
  readonly roles: string;
  readonly routing: string;
  readonly visibility: string;
  readonly artifacts: readonly CustomArtifactDiff[];
  readonly board?: DiffableBoard;
}

/** One custom structure entry the proposal adds. */
export interface CustomEntryDiff {
  readonly structureId: string;
  readonly title: string;
  readonly attribution?: DiffableStructure['attribution'];
  readonly steps: readonly CustomStepDiff[];
}

export interface StringDiff {
  readonly title: string;
  readonly lines: readonly DiffLine[];
  readonly custom: readonly CustomEntryDiff[];
}

interface DisplayEntry {
  readonly structureId: string;
  readonly label: string;
  readonly durationMs: number | undefined;
}

/** One entry as a person reads it: structure title, and how long it runs. */
function structuresOf(source: DiffableString): readonly DiffableStructure[] {
  return (source.structures ?? []) as readonly DiffableStructure[];
}

function displayEntry(entry: DiffableEntry, index: number, source: DiffableString): DisplayEntry {
  const structures = structuresOf(source);
  const planned =
    structures[index] ?? structures.find((structure) => structure.id === entry.structureId);
  const definition = resolveStructure(entry.structureId);
  const custom = isCustomStructureId(entry.structureId);
  const baseTitle = planned?.title ?? definition?.title ?? entry.structureId;
  const title = custom ? `${baseTitle} (Custom)` : baseTitle;
  const durationMs = planned
    ? planned.steps.reduce((total, step) => total + step.durationMs * (step.rounds ?? 1), 0)
    : definition
      ? structureTimeMs(definition, entry.durationMs ?? FULL_DURATION)
      : undefined;
  const label =
    durationMs !== undefined && durationMs > 0 ? `${title} (${formatDuration(durationMs)})` : title;
  return { structureId: entry.structureId, label, durationMs };
}

function entryLine(kind: 'add' | 'remove', entry: DisplayEntry): DiffLine {
  return { kind, text: `${kind === 'add' ? '+' : '-'} ${entry.label}` };
}

/** The word-for-word change of one text field, when it changed at all. */
function textLines(before: string, after: string): DiffLine[] {
  if (before === after) return [{ kind: 'same', text: after }];
  return [
    { kind: 'remove', text: `- ${before}` },
    { kind: 'add', text: `+ ${after}` },
  ];
}

function groupingText(step: DiffableStep): string {
  const rule = step.grouping;
  if (!rule) return 'unknown';
  switch (rule.kind) {
    case 'solo':
      return 'solo';
    case 'pairs':
      return 'pairs';
    case 'groupsOf':
      return `groups of ${rule.min ?? '?'}–${rule.max ?? '?'}`;
    case 'merge':
      return `merge to ${rule.size ?? '?'}`;
    case 'rotatePairs':
      return 'rotating pairs';
    case 'all':
      return 'everyone together';
    case 'fold':
      return `fold${rule.from ? ` ${rule.from}` : ''}${rule.size ? ` (${rule.size})` : ''}`;
    case 'stations':
      return `stations${rule.from ? ` from ${rule.from}` : ''}${rule.round ? ` round ${rule.round}` : ''}`;
    default:
      return rule.kind ?? 'unknown';
  }
}

function tempoText(tempo: unknown): string {
  if (typeof tempo !== 'object' || tempo === null) return 'sync';
  const record = tempo as Record<string, unknown>;
  const kind = typeof record['kind'] === 'string' ? record['kind'] : 'sync';
  if (kind === 'sync') return 'sync';
  const gate = record['gate'];
  if (typeof gate !== 'object' || gate === null) return kind;
  const g = gate as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof g['deadline'] === 'string') parts.push(`deadline ${g['deadline']}`);
  if (typeof g['afterMs'] === 'number') parts.push(`after ${formatDuration(g['afterMs'])}`);
  if (g['quorum'] !== undefined) {
    parts.push(
      typeof g['quorum'] === 'object' && g['quorum'] !== null
        ? `quorum all but ${String((g['quorum'] as Record<string, unknown>)['allBut'])}`
        : `quorum ${String(g['quorum'])}`,
    );
  }
  if (g['whenAllDone'] === true) parts.push('when everyone is done');
  if (g['hand'] === true) parts.push('hand');
  if (typeof g['silence'] === 'string') parts.push(`silence ${g['silence']}`);
  if (typeof record['personalTimerMs'] === 'number') {
    parts.push(`personal ${formatDuration(record['personalTimerMs'])}`);
  }
  return `${kind} (${parts.join('; ') || 'no gate rules'})`;
}

function rolesText(step: DiffableStep): string {
  if (!step.roles) return 'none';
  const { round, pick, seats } = step.roles;
  return `round ${round ?? 0}, ${pick ?? 'none'}${seats !== undefined ? `, ${seats} seats` : ''}`;
}

function routingText(step: DiffableStep): string {
  if (!step.routing) return 'none';
  const { of, round, action, deal } = step.routing;
  return `${action ?? 'rate'} ${of ?? '?'}, round ${round ?? '?'}, ${deal ?? 'rotate'}`;
}

function customEntry(structureId: string, source: DiffableString): CustomEntryDiff | undefined {
  const structure = structuresOf(source).find((candidate) => candidate.id === structureId);
  if (!structure) return undefined;
  const steps = structure.steps.map((step) => ({
    id: step.id ?? '',
    title: step.title ?? step.id ?? '',
    grouping: groupingText(step),
    rounds: step.rounds ?? 1,
    tempo: tempoText(step.tempo),
    roles: rolesText(step),
    routing: routingText(step),
    visibility: step.visibility ?? 'group',
    artifacts: (step.artifacts ?? []).map((artifact) => ({
      label: artifact.label ?? artifact.id ?? '',
      kind:
        typeof artifact.kind === 'string'
          ? artifact.kind
          : typeof artifact.kind === 'object' &&
              artifact.kind !== null &&
              typeof artifact.kind.kind === 'string'
            ? artifact.kind.kind
            : '',
      scope: artifact.scope ?? 'participant',
      carry: artifact.carry ?? 'own',
      held: artifact.held === true ? 'yes' : 'no',
      reveal: artifact.reveal ?? 'release',
    })),
    ...(step.surface?.board !== undefined
      ? (() => {
          const board = structure.boards?.find((candidate) => candidate.id === step.surface?.board);
          return board ? { board } : {};
        })()
      : {}),
  }));
  return {
    structureId,
    title: structure.title ?? structureId,
    ...(structure.attribution ? { attribution: structure.attribution } : {}),
    steps,
  };
}

function customDetailLines(custom: CustomEntryDiff): DiffLine[] {
  const lines: DiffLine[] = [];
  for (const [index, step] of custom.steps.entries()) {
    lines.push({ kind: 'detail', text: `  Step ${index + 1}: ${step.title}` });
    lines.push({ kind: 'detail', text: `  Grouping: ${step.grouping}` });
    lines.push({ kind: 'detail', text: `  Rounds: ${step.rounds}` });
    lines.push({ kind: 'detail', text: `  Tempo: ${step.tempo}` });
    lines.push({ kind: 'detail', text: `  Roles: ${step.roles}` });
    lines.push({ kind: 'detail', text: `  Routing: ${step.routing}` });
    lines.push({ kind: 'detail', text: `  Visibility: ${step.visibility}` });
    for (const artifact of step.artifacts) {
      lines.push({
        kind: 'detail',
        text: `  Artifact: ${artifact.label} — ${artifact.kind}, scope ${artifact.scope}, carry ${artifact.carry}, held ${artifact.held}, reveal ${artifact.reveal}`,
      });
    }
    if (step.board) {
      lines.push({ kind: 'detail', text: `  Board: ${step.board.title ?? step.board.id ?? ''}` });
    }
  }
  return lines;
}

/**
 * Compare the string the room would start (`current`, when this browser has a draft) with the
 * proposal. Without a draft the diff is the proposal itself: every entry is new.
 */
export function diffStrings(current: DiffableString | null, proposed: DiffableString): StringDiff {
  const lines: DiffLine[] = [];
  const custom: CustomEntryDiff[] = [];
  const afterEntries = proposed.steps.map((entry, index) => displayEntry(entry, index, proposed));
  const detailFor = (entry: DiffableEntry): DiffLine[] => {
    if (!isCustomStructureId(entry.structureId)) return [];
    const details = customEntry(entry.structureId, proposed);
    if (!details) return [];
    custom.push(details);
    return customDetailLines(details);
  };
  if (current === null) {
    lines.push({ kind: 'add', text: `+ ${proposed.title}` });
    lines.push({ kind: 'add', text: `+ ${proposed.invitation}` });
    for (const [index, entry] of afterEntries.entries()) {
      lines.push(entryLine('add', entry));
      lines.push(...detailFor(proposed.steps[index] as DiffableEntry));
    }
    return { title: proposed.title, lines, custom };
  }

  lines.push(...textLines(current.title, proposed.title));
  lines.push(...textLines(current.invitation, proposed.invitation));
  const beforeEntries = current.steps.map((entry, index) => displayEntry(entry, index, current));
  const longest = Math.max(beforeEntries.length, afterEntries.length);
  for (let index = 0; index < longest; index += 1) {
    const before = beforeEntries[index];
    const after = afterEntries[index];
    const proposedEntry = proposed.steps[index];
    if (before && after && before.structureId === after.structureId) {
      if (before.durationMs === after.durationMs) {
        lines.push({ kind: 'same', text: after.label });
      } else {
        lines.push(entryLine('remove', before), entryLine('add', after));
      }
      if (proposedEntry) lines.push(...detailFor(proposedEntry));
      continue;
    }
    if (before) lines.push(entryLine('remove', before));
    if (after) {
      lines.push(entryLine('add', after));
      if (proposedEntry) lines.push(...detailFor(proposedEntry));
    }
  }
  return { title: proposed.title, lines, custom };
}
