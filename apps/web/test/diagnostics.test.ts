import { beforeEach, describe, expect, it } from 'vitest';

import {
  TRACE_LIMIT,
  exposeDiagnostics,
  trace,
  traceClear,
  traceTail,
  traceText,
  type DiagnosticsApi,
} from '../src/lib/diagnostics.js';

/**
 * The page trace the browser tests read on failure: it must be bounded (a long session cannot
 * grow it), one line per event (an attachment is text), and readable through the one surface a
 * test has (`window.__libcon`).
 */
describe('the page trace', () => {
  beforeEach(() => traceClear());

  it('keeps only the most recent events', () => {
    for (let index = 0; index < TRACE_LIMIT + 25; index += 1) trace('test', String(index), index);
    const all = traceTail(TRACE_LIMIT + 25);
    expect(all).toHaveLength(TRACE_LIMIT);
    // The newest event is last, and the oldest ones fell off the front.
    expect(all.at(-1)).toEqual({
      at: TRACE_LIMIT + 24,
      source: 'test',
      detail: `${TRACE_LIMIT + 24}`,
      count: 1,
    });
    expect(all[0]?.detail).toBe('25');
  });

  it('folds a repeated event into one line with a count', () => {
    // A feedback loop repeats the same event hundreds of times a second. Recorded flat, it
    // would evict the history that explains it; recorded once with a count, it is the clue.
    for (let index = 1; index <= 300; index += 1) trace('send', 'p2:flow-knock', index);
    trace('page', 'mount', 301);
    expect(traceTail()).toHaveLength(2);
    expect(traceTail()[0]).toMatchObject({ source: 'send', count: 300, at: 300 });
    expect(traceText(1)).toBe('301 page mount');
    expect(traceText()).toContain('300 send p2:flow-knock (x300)');
  });

  it('flattens an object detail, so one event is one line', () => {
    trace('flow', { from: 'p2', type: 'flow-election' }, 5);
    trace('page', 'mount', 6);
    expect(traceText()).toBe(
      ['5 flow {"from":"p2","type":"flow-election"}', '6 page mount'].join('\n'),
    );
  });

  it('exposes a read-only tail to a browser test', () => {
    const target: { __libcon?: DiagnosticsApi } = {};
    exposeDiagnostics(target);
    trace('promote', { peer: 'p2', term: 2 }, 10);
    expect(target.__libcon?.tail()).toEqual([
      { at: 10, source: 'promote', detail: '{"peer":"p2","term":2}', count: 1 },
    ]);
    expect(target.__libcon?.text(1)).toBe('10 promote {"peer":"p2","term":2}');
  });
});
