/**
 * The design-mode diff (Phase 6): what a human reads before accepting an agent's proposed
 * string. Entry-level by position, so a proposal that changes one structure shows one line
 * out and one line in — and a reader can decide on what actually changed.
 */
import { describe, expect, it } from 'vitest';

import type { LsString } from '@libcon/structures';

import { diffStrings } from '#lib/proposal-diff';

/** A string of `entries` (`[structureId, durationMs?]`), as the builder would produce. */
function string(
  title: string,
  entries: readonly (readonly [string, number?])[],
  invitation = 'What shall we work on?',
): LsString {
  return {
    id: 'a-string',
    title,
    summary: 'A string for the diff.',
    invitation,
    steps: entries.map(([structureId, durationMs]) => ({
      structureId,
      ...(durationMs !== undefined ? { durationMs } : {}),
      run: 'full',
      carryOver: [],
    })),
  };
}

describe('diffStrings', () => {
  it('shows a whole proposal as additions when there is no draft', () => {
    const diff = diffStrings(null, string('Kickoff', [['1-2-4-all'], ['what-so-what-now-what']]));
    expect(diff.title).toBe('Kickoff');
    expect(diff.lines).toEqual([
      { kind: 'add', text: '+ Kickoff' },
      { kind: 'add', text: '+ What shall we work on?' },
      { kind: 'add', text: '+ 1-2-4-all' },
      { kind: 'add', text: '+ what-so-what-now-what' },
    ]);
  });

  it('shows an unchanged string as unchanged lines', () => {
    const draft = string('Kickoff', [['1-2-4-all']]);
    const diff = diffStrings(draft, draft);
    expect(diff.lines.every((line) => line.kind === 'same')).toBe(true);
    expect(diff.lines.map((line) => line.text)).toEqual([
      'Kickoff',
      'What shall we work on?',
      '1-2-4-all',
    ]);
  });

  it('shows an added and a removed entry', () => {
    const diff = diffStrings(
      string('Kickoff', [['1-2-4-all'], ['impromptu-networking']]),
      string('Kickoff', [['1-2-4-all'], ['fifteen-percent-solutions']]),
    );
    expect(diff.lines).toEqual([
      { kind: 'same', text: 'Kickoff' },
      { kind: 'same', text: 'What shall we work on?' },
      { kind: 'same', text: '1-2-4-all' },
      { kind: 'remove', text: '- impromptu-networking' },
      { kind: 'add', text: '+ fifteen-percent-solutions' },
    ]);
  });

  it('shows a longer and a shorter proposal by position', () => {
    const longer = diffStrings(
      string('K', [['1-2-4-all']]),
      string('K', [['1-2-4-all'], ['next-step']]),
    );
    expect(longer.lines.at(-1)).toEqual({ kind: 'add', text: '+ next-step' });

    const shorter = diffStrings(
      string('K', [['1-2-4-all'], ['next-step']]),
      string('K', [['1-2-4-all']]),
    );
    expect(shorter.lines.at(-1)).toEqual({ kind: 'remove', text: '- next-step' });
  });

  it('reads a changed duration as one line out and one line in, as a percentage', () => {
    const diff = diffStrings(
      string('K', [['1-2-4-all', 1000]]),
      string('K', [['1-2-4-all', 1500]]),
    );
    expect(diff.lines.slice(-2)).toEqual([
      { kind: 'remove', text: '- 1-2-4-all' },
      { kind: 'add', text: '+ 1-2-4-all (150%)' },
    ]);
  });

  it('shows a changed title and invitation', () => {
    const diff = diffStrings(
      string('Kickoff', [['1-2-4-all']], 'Why now?'),
      string('A better kickoff', [['1-2-4-all']], 'What now?'),
    );
    expect(diff.lines.slice(0, 4)).toEqual([
      { kind: 'remove', text: '- Kickoff' },
      { kind: 'add', text: '+ A better kickoff' },
      { kind: 'remove', text: '- Why now?' },
      { kind: 'add', text: '+ What now?' },
    ]);
    expect(diff.title).toBe('A better kickoff');
  });
});
