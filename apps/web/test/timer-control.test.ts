import { describe, expect, it } from 'vitest';

import { MAX_CHANGE_MS, parseClock, timeChange } from '#lib/room/timer-control';

describe('parseClock', () => {
  it('reads minutes and seconds, tolerating surrounding spaces', () => {
    expect(parseClock('4:30')).toBe(270_000);
    expect(parseClock('12:05')).toBe(725_000);
    expect(parseClock(' 0:45 ')).toBe(45_000);
  });

  it('refuses text that is not a clock time', () => {
    expect(parseClock('4:75')).toBeUndefined();
    expect(parseClock('4.30')).toBeUndefined();
    expect(parseClock('soon')).toBeUndefined();
    expect(parseClock('')).toBeUndefined();
  });
});

describe('timeChange', () => {
  it('turns a typed target into the change from the time left now', () => {
    expect(timeChange(240_000, '5:00')).toEqual({ ok: true, byMs: 60_000 });
    expect(timeChange(300_000, '4:00')).toEqual({ ok: true, byMs: -60_000 });
  });

  it('is a zero change when the typed time is already the time left', () => {
    expect(timeChange(270_000, '4:30')).toEqual({ ok: true, byMs: 0 });
  });

  it('refuses a target of zero, and one further than the engine accepts', () => {
    expect(timeChange(60_000, '0:00').ok).toBe(false);
    expect(timeChange(0, formatClock(MAX_CHANGE_MS + 1_000)).ok).toBe(false);
  });

  it('explains a text that is not a clock time', () => {
    const result = timeChange(60_000, 'soon');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problem).toMatch(/minutes and seconds/);
  });
});

/** A clock text for a length in milliseconds, for the bound test only. */
function formatClock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
