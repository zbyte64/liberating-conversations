/** What a model reads in place of the record's own JSON, and a carried card listed once. */
import type { FlowView } from '@libcon/agent-peer';
import { describe, expect, it } from 'vitest';

import { readableRungs, readableValue } from '../src/mcp/readable.js';

type Rung = FlowView['priorRungs'][number];

const card = (text: string, extra: Partial<Rung['entries'][number]> = {}) => ({
  owner: 'ada',
  ownerName: 'Ada',
  noteId: 'n1',
  text,
  ...extra,
});

describe('readable values', () => {
  it('gives votes as data, a list as its entries, and leaves written text alone', () => {
    const votes = [{ for: 'ada', entry: 'pieces', note: 'n1', side: 'yes' }];
    expect(readableValue({ kind: 'votes', text: JSON.stringify(votes) })).toEqual({
      kind: 'votes',
      value: votes,
    });
    expect(readableValue({ kind: 'list', text: '["one","two"]', entries: ['one', 'two'] })).toEqual(
      { kind: 'list', entries: ['one', 'two'] },
    );
    // Somebody may write JSON on a card: it stays what they wrote.
    const note = { kind: 'notes', text: '["a card"]' };
    expect(readableValue(note)).toBe(note);
  });

  it('lists a carried card once, and again only when something about it changed', () => {
    const rung = (stepId: string, entries: Rung['entries']): Rung => ({
      stepId,
      artifactId: 'pieces',
      label: stepId,
      entries,
    });
    const rungs = readableRungs(
      [
        rung('solo', [card('first')]),
        rung('pairs', [card('first'), card('second', { noteId: 'n2' })]),
        rung('vote', [card('first', { dots: 2 })]),
        rung('rework', [card('first, better'), card('second', { noteId: 'n2' })]),
      ],
      () => 'notes',
    );
    const read = rungs.map((row) => [
      (row.entries as { text: string }[]).map((entry) => entry.text),
      row.carried,
    ]);
    expect(read).toEqual([
      [['first'], undefined],
      [['second'], 1],
      [['first'], undefined],
      [['first, better'], 1],
    ]);
  });
});
