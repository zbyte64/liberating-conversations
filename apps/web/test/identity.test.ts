import { describe, expect, it } from 'vitest';

import {
  consumeRoomCreated,
  loadDisplayName,
  loadHostedRooms,
  markRoomCreated,
  rememberHostedRoom,
  saveDisplayName,
} from '../src/lib/identity';

/** A minimal in-memory Storage. */
function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key: string) => data.get(key) ?? null,
    key: (index: number) => [...data.keys()][index] ?? null,
    removeItem: (key: string) => void data.delete(key),
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe('local identity preferences', () => {
  it('remembers the display name across visits, trimmed and bounded', () => {
    const storage = memoryStorage();
    expect(loadDisplayName(storage)).toBe('');
    saveDisplayName('  Ada Lovelace  ', storage);
    expect(loadDisplayName(storage)).toBe('Ada Lovelace');
    saveDisplayName('x'.repeat(200), storage);
    expect(loadDisplayName(storage)).toHaveLength(64);
    saveDisplayName('   ', storage);
    expect(loadDisplayName(storage)).toBe('x'.repeat(64));
  });

  it('survives storage that throws (private mode)', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    } as unknown as Storage;
    expect(loadDisplayName(broken)).toBe('');
    expect(() => saveDisplayName('Ada', broken)).not.toThrow();
  });

  it('lists hosted rooms most recent first, without duplicates', () => {
    const storage = memoryStorage();
    const roomA = 'raaaaaaaaaaaaaaaaaaaa';
    const roomB = 'rbbbbbbbbbbbbbbbbbbb';
    rememberHostedRoom(roomA, storage);
    rememberHostedRoom(roomB, storage);
    rememberHostedRoom(roomA, storage);
    expect(loadHostedRooms(storage)).toEqual([roomA, roomB]);
  });

  it('ignores corrupt host history', () => {
    const storage = memoryStorage();
    storage.setItem('libcon.hostedRooms', '{not json');
    expect(loadHostedRooms(storage)).toEqual([]);
    storage.setItem('libcon.hostedRooms', JSON.stringify([1, 'room', null]));
    expect(loadHostedRooms(storage)).toEqual(['room']);
  });
});

describe('created-room handoff', () => {
  it('reads back once, in the tab that created the room', () => {
    const storage = memoryStorage();
    const roomId = 'rccccccccccccccccccc';
    markRoomCreated(roomId, storage);
    expect(consumeRoomCreated(roomId, storage)).toBe(true);
    expect(consumeRoomCreated(roomId, storage)).toBe(false);
  });

  it('is false for a room this tab did not create', () => {
    const storage = memoryStorage();
    markRoomCreated('rccccccccccccccccccc', storage);
    expect(consumeRoomCreated('rotherrrrrrrrrrrrrrr', storage)).toBe(false);
    expect(consumeRoomCreated('rccccccccccccccccccc', memoryStorage())).toBe(false);
  });

  it('survives storage that throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    } as unknown as Storage;
    expect(() => markRoomCreated('rccccccccccccccccccc', broken)).not.toThrow();
    expect(consumeRoomCreated('rccccccccccccccccccc', broken)).toBe(false);
    expect(consumeRoomCreated('rccccccccccccccccccc', null)).toBe(false);
  });
});
