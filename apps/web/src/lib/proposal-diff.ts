/**
 * The diff a human reads before accepting an agent's proposed string (Phase 6, design mode).
 *
 * Entry-level, by position and structure id: the proposal is the same shape as the string the
 * room was about to start, so a reader is comparing two plans, not two documents. A changed
 * duration or a moved entry shows up as one line out and one line in, which is what the
 * accept/reject decision is made on.
 */
import type { LsString } from '@libcon/structures';

/** The fields a diff reads: a builder draft and an engine plan both satisfy it. */
export type DiffableString = Pick<LsString, 'title' | 'invitation'> & {
  readonly steps: ReadonlyArray<Pick<LsString['steps'][number], 'structureId' | 'durationMs'>>;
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

/** `durationMs` is a thousandth of the definition's own pace, so it reads as a percentage. */
function entryLine(kind: 'add' | 'remove', entry: DiffableString['steps'][number]): DiffLine {
  const scale = entry.durationMs;
  const suffix = scale === undefined || scale === 1000 ? '' : ` (${Math.round(scale / 10)}%)`;
  return { kind, text: `${kind === 'add' ? '+' : '-'} ${entry.structureId}${suffix}` };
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
  if (current === null) {
    lines.push({ kind: 'add', text: `+ ${proposed.title}` });
    lines.push({ kind: 'add', text: `+ ${proposed.invitation}` });
    for (const entry of proposed.steps) lines.push(entryLine('add', entry));
    return { title: proposed.title, lines };
  }

  lines.push(...textLines(current.title, proposed.title));
  lines.push(...textLines(current.invitation, proposed.invitation));
  const longest = Math.max(current.steps.length, proposed.steps.length);
  for (let index = 0; index < longest; index += 1) {
    const before = current.steps[index];
    const after = proposed.steps[index];
    if (before && after && before.structureId === after.structureId) {
      if ((before.durationMs ?? 1000) === (after.durationMs ?? 1000)) {
        lines.push({ kind: 'same', text: after.structureId });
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
