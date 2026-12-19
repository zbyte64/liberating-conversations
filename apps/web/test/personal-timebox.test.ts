import { describe, expect, it } from 'vitest';

import {
  clearPersonalTimebox,
  formatPersonalLength,
  personalRemainingMs,
  personalTimeboxKey,
  readPersonalTimebox,
  writePersonalTimebox,
  type TimeboxStorage,
} from '#lib/room/personal-timebox';

function memoryStorage(): TimeboxStorage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}

describe('the personal timebox', () => {
  it('keys a timebox by room and step', () => {
    expect(personalTimeboxKey('room_abc', '0:solo:1')).toBe('libcon.timebox.room_abc.0:solo:1');
    expect(personalTimeboxKey('room_abc', '0:solo:1')).not.toBe(
      personalTimeboxKey('room_abc', '0:pairs:1'),
    );
  });

  it('round-trips a started timebox through session storage and clears it', () => {
    const storage = memoryStorage();
    const key = personalTimeboxKey('room_abc', '0:solo:1');
    expect(readPersonalTimebox(storage, key)).toBeNull();
    const box = { endsAt: 100_000, durationMs: 60_000 };
    writePersonalTimebox(storage, key, box);
    expect(readPersonalTimebox(storage, key)).toEqual(box);
    expect(personalRemainingMs(box, 40_000)).toBe(60_000);
    expect(personalRemainingMs(box, 120_000)).toBe(0);
    clearPersonalTimebox(storage, key);
    expect(readPersonalTimebox(storage, key)).toBeNull();
  });

  it('ignores storage that is malformed or refuses access', () => {
    const storage = memoryStorage();
    storage.setItem('bad', 'not json');
    expect(readPersonalTimebox(storage, 'bad')).toBeNull();
    storage.setItem('shape', JSON.stringify({ endsAt: 'soon', durationMs: 1000 }));
    expect(readPersonalTimebox(storage, 'shape')).toBeNull();
    const throwing: TimeboxStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    expect(readPersonalTimebox(throwing, 'key')).toBeNull();
    expect(() => writePersonalTimebox(throwing, 'key', { endsAt: 1, durationMs: 1 })).not.toThrow();
    expect(() => clearPersonalTimebox(throwing, 'key')).not.toThrow();
  });

  it('names a length in plain words for the start button', () => {
    expect(formatPersonalLength(600_000)).toBe('10 min');
    expect(formatPersonalLength(90_000)).toBe('1 min 30 s');
    expect(formatPersonalLength(45_000)).toBe('45 s');
  });
});
