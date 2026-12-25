import { describe, expect, it } from 'vitest';

import { RunSheet } from './run-sheet.svelte.js';

function trackingStorage() {
  const reads: string[] = [];
  const storage = {
    getItem(key: string): string | null {
      reads.push(key);
      return null;
    },
    setItem(): void {},
    removeItem(): void {},
    clear(): void {},
    key(): string | null {
      return null;
    },
    get length(): number {
      return reads.length;
    },
  } as Storage;
  return { storage, reads };
}

describe('RunSheet', () => {
  it('reads the saved draft only while the instructions sheet is open before start', () => {
    const { storage, reads } = trackingStorage();
    const runSheet = new RunSheet();
    const allowed = {
      sheet: 'instructions' as const,
      preStart: true,
      running: false,
      isHost: true,
      storage,
      roomId: 'room_1',
    };
    expect(runSheet.stringFor({ ...allowed, sheet: 'chat' })).toBeNull();
    expect(runSheet.stringFor({ ...allowed, preStart: false })).toBeNull();
    expect(runSheet.stringFor({ ...allowed, running: true })).toBeNull();
    expect(runSheet.stringFor({ ...allowed, isHost: false })).toBeNull();
    expect(reads).toEqual([]);

    expect(runSheet.stringFor(allowed)).toBeNull();
    expect(reads).toEqual(['libcon.builder.string.room_1']);
  });

  it('returns no run sheet rows without a string', () => {
    expect(new RunSheet().structuresFor(null)).toEqual([]);
  });
});
