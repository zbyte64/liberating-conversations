/**
 * The diff a human reads before accepting an agent's proposed string (Phase 6, design mode).
 *
 * Entry-level, by position and structure id: the proposal is the same shape as the string the
 * room was about to start, so a reader is comparing two plans, not two documents. A changed
 * duration or a moved entry shows up as one line out and one line in, which is what the
 * accept/reject decision is made on.
 */
import { findStructure } from '@libcon/structures';
import type { LsString } from '@libcon/structures';

import { FULL_DURATION, formatDuration, structureTimeMs } from '#lib/builder';

/** One entry as a builder string or as an engine plan describes it. */
export interface DiffableEntry {
  readonly structureId: string;
  /** The builder's duration scale (1000 is the definition's own pace), when this is a draft. */
  readonly durationMs?: number;
}

/**
 * The resolved structure of one entry, as an engine plan carries it: its steps already have
 * the entry's duration scale baked in, so their sum is what the entry actually runs.
 */
export interface DiffableStructure {
  readonly id?: string;
  readonly title?: string;
  readonly steps: readonly {
    readonly durationMs: number;
    readonly rounds?: number;
  }[];
}

/** The fields a diff reads: a builder draft and an engine plan both satisfy it. */
export type DiffableString = Pick<LsString, 'title' | 'invitation'> & {
  readonly steps: readonly DiffableEntry[];
  readonly structures?: readonly DiffableStructure[];
};

/** One line of the diff: an entry (or the string's own wording) added, removed or unchanged. */
export interface DiffLine {
  readonly kind: 'add' | 'remove' | 'same';
  readonly text: string;
}

export interface StringDiff {
  readonly title: string;
  readonly lines: readonly DiffLine[];
}

interface DisplayEntry {
  readonly structureId: string;
  readonly label: string;
  readonly durationMs: number | undefined;
}

/** One entry as a person reads it: structure title, and how long it runs. */
function displayEntry(entry: DiffableEntry, index: number, source: DiffableString): DisplayEntry {
  const planned =
    source.structures?.[index] ??
    source.structures?.find((structure) => structure.id === entry.structureId);
  const definition = findStructure(entry.structureId);
  const title = definition?.title ?? planned?.title ?? entry.structureId;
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

/**
 * Compare the string the room would start (`current`, when this browser has a draft) with the
 * proposal. Without a draft the diff is the proposal itself: every entry is new.
 */
export function diffStrings(current: DiffableString | null, proposed: DiffableString): StringDiff {
  const lines: DiffLine[] = [];
  const afterEntries = proposed.steps.map((entry, index) => displayEntry(entry, index, proposed));
  if (current === null) {
    lines.push({ kind: 'add', text: `+ ${proposed.title}` });
    lines.push({ kind: 'add', text: `+ ${proposed.invitation}` });
    for (const entry of afterEntries) lines.push(entryLine('add', entry));
    return { title: proposed.title, lines };
  }

  lines.push(...textLines(current.title, proposed.title));
  lines.push(...textLines(current.invitation, proposed.invitation));
  const beforeEntries = current.steps.map((entry, index) => displayEntry(entry, index, current));
  const longest = Math.max(beforeEntries.length, afterEntries.length);
  for (let index = 0; index < longest; index += 1) {
    const before = beforeEntries[index];
    const after = afterEntries[index];
    if (before && after && before.structureId === after.structureId) {
      if (before.durationMs === after.durationMs) {
        lines.push({ kind: 'same', text: after.label });
      } else {
        lines.push(entryLine('remove', before), entryLine('add', after));
      }
      continue;
    }
    if (before) lines.push(entryLine('remove', before));
    if (after) lines.push(entryLine('add', after));
  }
  return { title: proposed.title, lines };
}
