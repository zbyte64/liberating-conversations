import { describe, expect, it } from 'vitest';

import {
  canProposeProcessChange,
  processChangeOptionsFor,
  type ProcessChangeOptionsInput,
} from '#lib/room/process-change-options';

const step = (overrides: Partial<ProcessChangeOptionsInput> = {}): ProcessChangeOptionsInput => ({
  stepId: 'all',
  summary: null,
  tempo: 'sync',
  timerPolicy: { extendable: true },
  timerRunning: true,
  timerPaused: false,
  cohort: null,
  proposals: [],
  stopped: false,
  ...overrides,
});

const summary = (overrides: Partial<ProcessChangeOptionsInput> = {}): ProcessChangeOptionsInput =>
  step({
    stepId: '',
    tempo: 'sync',
    timerRunning: false,
    summary: { last: false, next: { structureId: 'check-in', title: 'Check-in' } },
    ...overrides,
  });

const ids = (view: ProcessChangeOptionsInput): string[] =>
  processChangeOptionsFor(view).map((option) => option.id);

describe('process-change options (ADR 0054)', () => {
  it('offers extend, skip, repeat and other on an ordinary sync step', () => {
    expect(ids(step())).toEqual(['extend', 'skip', 'repeat', 'other']);
  });

  it('does not offer extend on async steps, unextendable steps, or when there is no timer', () => {
    expect(ids(step({ tempo: 'async', timerRunning: false }))).toEqual(['skip', 'repeat', 'other']);
    expect(ids(step({ timerPolicy: { extendable: false } }))).toEqual(['skip', 'repeat', 'other']);
    expect(ids(step({ timerRunning: false, timerPaused: false }))).toEqual([
      'skip',
      'repeat',
      'other',
    ]);
    expect(ids(step({ timerRunning: false, timerPaused: true }))).toContain('extend');
  });

  it('does not offer extend or repeat inside a cohort span', () => {
    expect(ids(step({ cohort: { id: 'node-1' }, tempo: 'async' }))).toEqual(['skip', 'other']);
  });

  it('offers next-structure on a summary unless an agenda expansion is open', () => {
    expect(ids(summary())).toEqual(['next-structure', 'other']);
    expect(
      ids(summary({ summary: { last: false, next: {}, nextBlocked: 'agenda expansion open' } })),
    ).toEqual(['other']);
    expect(ids(summary({ proposals: [{ kind: 'agenda-expansion' }] }))).toEqual(['other']);
    expect(ids(summary({ summary: { last: true, next: null } }))).toEqual([]);
    expect(ids(summary({ stopped: true }))).toEqual([]);
  });

  it('lets only contributing humans propose', () => {
    expect(canProposeProcessChange({ ...step(), agent: false, capabilities: ['contribute'] })).toBe(
      true,
    );
    expect(canProposeProcessChange({ ...step(), agent: true, capabilities: ['contribute'] })).toBe(
      false,
    );
    expect(canProposeProcessChange({ ...step(), agent: false, capabilities: ['observe'] })).toBe(
      false,
    );
  });
});
