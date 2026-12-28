/**
 * ADR 0043: the `grid` artifact in the engine — the three write rules, cell type validation,
 * setting and clearing a cell, held reveals, carry-over and readable output.
 */
import { describe, expect, it } from 'vitest';

import {
  cellsOf,
  fixedClock,
  linesOf,
  SessionHost,
  type Command,
  type LsStringPlan,
  type SessionMember,
  type StructurePlan,
} from '../src/index.js';
import { agreeFrame, oneStep } from './fixtures.js';

interface GridKindInput {
  kind: 'grid';
  rows:
    | { kind: 'people' }
    | { kind: 'labels'; labels: { id: string; label: string }[] }
    | { kind: 'notes'; of: string };
  columns: {
    id: string;
    label: string;
    prompt?: string;
    cell?: 'tick' | 'text' | 'score';
  }[];
  scale?: { min: number; max: number };
  write: 'own-row' | 'any' | 'others-rows';
}

const ALICE: SessionMember = {
  peer: 'alice',
  name: 'Alice',
  capabilities: [
    'observe',
    'contribute',
    'organize',
    'facilitate',
    'design',
    'host:admit',
    'host:grant',
    'host:kick',
    'host:settings',
  ],
  agent: false,
  joinedAt: 0,
};

/** A session running `plan` with Alice as host and Bob and Carol admitted to contribute. */
function started(plan: StructurePlan): SessionHost {
  const host = new SessionHost({
    sessionId: `grid-${plan.id}`,
    stateHost: 'alice',
    clock: fixedClock(5_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember(ALICE);
  for (const peer of ['bob', 'carol']) {
    host.knock({ peer, name: peer });
    const admitted = host.run('alice', { type: 'admit', peer, capabilities: ['contribute'] });
    if (!admitted.accepted) throw new Error(`${peer}: ${admitted.reason}`);
  }
  const string: LsStringPlan = {
    id: `${plan.id}-string`,
    title: plan.title,
    summary: plan.summary,
    invitation: plan.invitation,
    steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
    structures: [plan],
  };
  const result = host.run('alice', { type: 'start', string });
  agreeFrame(host);
  if (!result.accepted) throw new Error(`start: ${result.reason}`);
  return host;
}

function gridPlan(
  id: string,
  kind: GridKindInput,
  extra: { readonly steps?: number; readonly held?: boolean } = {},
): StructurePlan {
  const stepCount = extra.steps ?? 1;
  return oneStep({
    id,
    steps: Array.from({ length: stepCount }, (_, index) => ({
      id: `step-${index + 1}`,
      title: `Step ${index + 1}`,
      prompt: 'Fill the grid.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'sheet',
          kind,
          label: 'Sheet',
          scope: 'participant' as const,
          carry: extra.steps === undefined ? ('none' as const) : ('own' as const),
          ...(extra.held === true ? { held: true } : {}),
        },
        ...(kind.rows.kind === 'notes'
          ? [
              {
                id: 'ideas',
                kind: { kind: 'notes' as const },
                label: 'Ideas',
                scope: 'participant' as const,
                carry: 'own' as const,
              },
            ]
          : []),
      ],
      visibility: 'all' as const,
    })),
  });
}

const OWN_ROW: GridKindInput = {
  kind: 'grid',
  rows: { kind: 'people' },
  columns: [
    { id: 'done', label: 'Done', cell: 'tick' },
    { id: 'note', label: 'Note', cell: 'text' },
    { id: 'score', label: 'Score', cell: 'score' },
  ],
  scale: { min: 1, max: 5 },
  write: 'own-row',
};

const OTHERS_ROWS: GridKindInput = {
  kind: 'grid',
  rows: { kind: 'people' },
  columns: [{ id: 'value', label: 'What I value', cell: 'text' }],
  write: 'others-rows',
};

const LABEL_ROWS: GridKindInput = {
  kind: 'grid',
  rows: {
    kind: 'labels',
    labels: [
      { id: 'alpha', label: 'Alpha' },
      { id: 'beta', label: 'Beta' },
    ],
  },
  columns: [
    { id: 'note', label: 'Note', cell: 'text' },
    { id: 'done', label: 'Done', cell: 'tick' },
  ],
  write: 'any',
};

function accept(host: SessionHost, from: string, command: Command) {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`expected accept, got ${result.reason}: ${command.type}`);
  return result.events;
}

function refuse(host: SessionHost, from: string, command: Command, reason: string): void {
  const result = host.run(from, command);
  expect(result.accepted, `expected ${reason} for ${command.type}`).toBe(false);
  if (!result.accepted) expect(result.reason).toBe(reason);
}

function sheetOf(host: SessionHost, owner: string, stepId = 'step-1') {
  return host.state.artifacts.find(
    (artifact) =>
      artifact.artifactId === 'sheet' && artifact.owner === owner && artifact.stepId === stepId,
  );
}

describe('grid: own-row (ADR 0043)', () => {
  it('lets a person fill their own row with every cell type, merged into one value', () => {
    const host = started(gridPlan('own-row', OWN_ROW));
    accept(host, 'bob', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'bob',
      column: 'done',
      value: true,
    });
    accept(host, 'bob', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'bob',
      column: 'note',
      value: '  a line  ',
    });
    accept(host, 'bob', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'bob',
      column: 'score',
      value: 4,
    });
    expect(cellsOf(sheetOf(host, 'bob'))).toEqual({
      bob: { done: true, note: 'a line', score: 4 },
    });
    // Carol's own row is hers alone.
    accept(host, 'carol', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'carol',
      column: 'note',
      value: 'carol line',
    });
    expect(cellsOf(sheetOf(host, 'carol'))).toEqual({ carol: { note: 'carol line' } });
    expect(cellsOf(sheetOf(host, 'bob'))).toEqual({
      bob: { done: true, note: 'a line', score: 4 },
    });
  });

  it('refuses another person’s row, an unknown row, an unknown column and bad cell values', () => {
    const host = started(gridPlan('own-row-guards', OWN_ROW));
    refuse(
      host,
      'bob',
      { type: 'setCell', artifactId: 'sheet', row: 'carol', column: 'note', value: 'mine' },
      'invalid',
    );
    refuse(
      host,
      'bob',
      { type: 'setCell', artifactId: 'sheet', row: 'ghost', column: 'note', value: 'mine' },
      'unknown-peer',
    );
    refuse(
      host,
      'bob',
      { type: 'setCell', artifactId: 'sheet', row: 'bob', column: 'ghost', value: 'mine' },
      'invalid',
    );
    refuse(
      host,
      'bob',
      { type: 'setCell', artifactId: 'sheet', row: 'bob', column: 'done', value: 'yes' },
      'invalid',
    );
    refuse(
      host,
      'bob',
      { type: 'setCell', artifactId: 'sheet', row: 'bob', column: 'note', value: '   ' },
      'empty-note',
    );
    refuse(
      host,
      'bob',
      {
        type: 'setCell',
        artifactId: 'sheet',
        row: 'bob',
        column: 'note',
        value: 'x'.repeat(141),
      },
      'invalid',
    );
    refuse(
      host,
      'bob',
      { type: 'setCell', artifactId: 'sheet', row: 'bob', column: 'score', value: 6 },
      'invalid',
    );
    refuse(
      host,
      'bob',
      { type: 'setCell', artifactId: 'sheet', row: 'bob', column: 'score', value: 2.5 },
      'invalid',
    );
    expect(sheetOf(host, 'bob')).toBeUndefined();
  });

  it('clears one cell with null or false and keeps the others', () => {
    const host = started(gridPlan('own-row-clear', OWN_ROW));
    accept(host, 'bob', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'bob',
      column: 'done',
      value: true,
    });
    accept(host, 'bob', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'bob',
      column: 'note',
      value: 'keep',
    });
    accept(host, 'bob', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'bob',
      column: 'done',
      value: false,
    });
    expect(cellsOf(sheetOf(host, 'bob'))).toEqual({ bob: { note: 'keep' } });
    accept(host, 'bob', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'bob',
      column: 'note',
      value: null,
    });
    expect(cellsOf(sheetOf(host, 'bob'))).toEqual({});
    // Posting a note never writes a grid.
    refuse(host, 'bob', { type: 'postNote', artifactId: 'sheet', text: 'not a cell' }, 'invalid');
  });

  it('carries the author’s cells into a later step that declares the grid', () => {
    const host = started(gridPlan('own-row-carry', OWN_ROW, { steps: 2 }));
    accept(host, 'bob', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'bob',
      column: 'note',
      value: 'carried',
    });
    accept(host, 'alice', { type: 'advanceStep' });
    expect(cellsOf(sheetOf(host, 'bob', 'step-2'))).toEqual({ bob: { note: 'carried' } });
  });
});

describe('grid: others-rows and any (ADR 0043)', () => {
  it('others-rows lets a person write in everyone’s row except their own, and keeps each author', () => {
    const host = started(gridPlan('others-rows', OTHERS_ROWS));
    accept(host, 'bob', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'carol',
      column: 'value',
      value: 'you listen well',
    });
    accept(host, 'alice', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'carol',
      column: 'value',
      value: 'you keep us on track',
    });
    refuse(
      host,
      'bob',
      {
        type: 'setCell',
        artifactId: 'sheet',
        row: 'bob',
        column: 'value',
        value: 'me',
      },
      'invalid',
    );
    // One artifact per author: both entries in Carol's row stay separate.
    expect(cellsOf(sheetOf(host, 'bob'))).toEqual({ carol: { value: 'you listen well' } });
    expect(cellsOf(sheetOf(host, 'alice'))).toEqual({
      carol: { value: 'you keep us on track' },
    });
  });

  it('any writes label rows, keeps multiple authors in a cell and refuses undeclared labels', () => {
    const host = started(gridPlan('any-body', LABEL_ROWS));
    accept(host, 'bob', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'alpha',
      column: 'note',
      value: 'from bob',
    });
    accept(host, 'carol', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'alpha',
      column: 'note',
      value: 'from carol',
    });
    accept(host, 'bob', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'beta',
      column: 'done',
      value: true,
    });
    refuse(
      host,
      'bob',
      { type: 'setCell', artifactId: 'sheet', row: 'gamma', column: 'note', value: 'x' },
      'invalid',
    );
    expect(cellsOf(sheetOf(host, 'bob'))).toEqual({
      alpha: { note: 'from bob' },
      beta: { done: true },
    });
    expect(cellsOf(sheetOf(host, 'carol'))).toEqual({ alpha: { note: 'from carol' } });
  });

  it('rows from a notes artifact are its live cards', () => {
    const kind: GridKindInput = {
      kind: 'grid',
      rows: { kind: 'notes', of: 'ideas' },
      columns: [{ id: 'done', label: 'Done', cell: 'tick' }],
      write: 'any',
    };
    const host = started(gridPlan('notes-rows', kind));
    accept(host, 'bob', { type: 'postNote', artifactId: 'ideas', text: 'first idea' });
    const card = host.state.artifacts.find(
      (artifact) => artifact.artifactId === 'ideas' && artifact.noteId !== undefined,
    );
    if (card?.noteId === undefined) throw new Error('no posted card');
    accept(host, 'carol', {
      type: 'setCell',
      artifactId: 'sheet',
      row: card.noteId,
      column: 'done',
      value: true,
    });
    expect(cellsOf(sheetOf(host, 'carol'))).toEqual({ [card.noteId]: { done: true } });
    refuse(
      host,
      'carol',
      { type: 'setCell', artifactId: 'sheet', row: 'n-missing', column: 'done', value: true },
      'unknown-note',
    );
    accept(host, 'bob', { type: 'deleteNote', artifactId: 'ideas', noteId: card.noteId });
    refuse(
      host,
      'carol',
      { type: 'setCell', artifactId: 'sheet', row: card.noteId, column: 'done', value: true },
      'unknown-note',
    );
  });
});

describe('grid: held reveal and readable output (ADR 0043)', () => {
  it('holds values when declared held, releases them, and posts later writes open', () => {
    const host = started(gridPlan('held-grid', OTHERS_ROWS, { held: true }));
    accept(host, 'bob', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'carol',
      column: 'value',
      value: 'held line',
    });
    expect(sheetOf(host, 'bob')?.held).toBe(true);
    accept(host, 'alice', { type: 'release', artifactId: 'sheet' });
    expect(sheetOf(host, 'bob')?.held).toBe(false);
    accept(host, 'bob', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'alice',
      column: 'value',
      value: 'open now',
    });
    expect(sheetOf(host, 'bob')?.held).toBeUndefined();
  });

  it('does not count a grid whose cells were all cleared as a gate contribution', () => {
    const plan = oneStep({
      id: 'grid-gate',
      steps: [
        {
          id: 'step-1',
          title: 'Step 1',
          prompt: 'Fill the grid before the gate closes.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          tempo: { kind: 'async', gate: { quorum: 2, hand: true, silence: 'abstain' } },
          artifacts: [
            {
              id: 'sheet',
              kind: OWN_ROW,
              label: 'Sheet',
              scope: 'participant',
              carry: 'none',
            },
          ],
          visibility: 'all',
        },
      ],
    });
    const host = started(plan);
    accept(host, 'bob', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'bob',
      column: 'note',
      value: 'draft',
    });
    accept(host, 'bob', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'bob',
      column: 'note',
      value: null,
    });
    expect(cellsOf(sheetOf(host, 'bob'))).toEqual({});
    expect(host.state.gate?.closed).toBeNull();
    // Carol is only the first contributor who has a non-empty cell; the gate stays open.
    const carolEvents = accept(host, 'carol', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'carol',
      column: 'note',
      value: 'carol line',
    });
    expect(carolEvents.map((entry) => entry.event.type)).toEqual(['cellSet']);
    expect(host.state.gate?.closed).toBeNull();
    // Bob writing a cell again makes two contributors and closes the quorum.
    const bobEvents = accept(host, 'bob', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'bob',
      column: 'note',
      value: 'real line',
    });
    expect(bobEvents.map((entry) => entry.event.type)).toEqual(['cellSet', 'gateClosed']);
    expect(host.state.gate?.closed?.reason).toBe('quorum');
  });

  it('reads as one line per written cell, naming its row, column, value and author', () => {
    const host = started(gridPlan('readable-grid', LABEL_ROWS));
    accept(host, 'bob', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'alpha',
      column: 'note',
      value: 'ship it',
    });
    accept(host, 'carol', {
      type: 'setCell',
      artifactId: 'sheet',
      row: 'beta',
      column: 'done',
      value: true,
    });
    const step = host.state.string.structures[0]?.steps[0];
    const declared = step?.artifacts.find((artifact) => artifact.id === 'sheet');
    if (step === undefined || declared === undefined) throw new Error('no grid declaration');
    const values = host.state.artifacts.filter(
      (artifact) => artifact.stepId === step.id && artifact.artifactId === 'sheet',
    );
    expect(linesOf(host.state, declared, values, values, step.artifacts)).toEqual([
      'Alpha — Note: “ship it” (bob)',
      'Beta — Done: ticked (carol)',
    ]);
  });
});
