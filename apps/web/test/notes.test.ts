import { describe, expect, it } from 'vitest';

import { INK_NAMES, NOTE_COLORS, type InkMember } from '#lib/surfaces/board';
import { WORKSHOP_EMOJI, emojiFocusTarget, insertEmojiAtCaret } from '#lib/notes/emoji';
import { INK_OPTIONS, inkSwatchTarget } from '#lib/notes/ink-picker';
import {
  attachInkFlow,
  chooseInk,
  configureInkRoster,
  currentInk,
  initInkChoice,
  inkStorageKey,
  readStoredInk,
  writeStoredInk,
  type InkFlow,
  type InkStorage,
} from '#lib/notes/ink-choice.svelte';
import { replyIdsOf, stackReplies } from '#lib/notes/reply-stack';

const ROSTER: readonly InkMember[] = [
  { peer: 'ada', seat: 'seat-a', joinedAt: 1 },
  { peer: 'bo', seat: 'seat-b', joinedAt: 2 },
  { peer: 'cy', seat: 'seat-c', joinedAt: 3 },
];

class MemoryStorage implements InkStorage {
  readonly values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
}

class FakeFlow implements InkFlow {
  preferredInk: number | null = null;
  readonly calls: (number | null)[] = [];
  setPreferredInk(ink: number | null): void {
    this.calls.push(ink);
    this.preferredInk = ink;
  }
}

describe('the ink picker options', () => {
  it('offers the six named inks in palette order', () => {
    expect(INK_OPTIONS).toHaveLength(NOTE_COLORS.length);
    expect(INK_OPTIONS.map((option) => option.name)).toEqual([...INK_NAMES]);
    expect(INK_OPTIONS.map((option) => option.color)).toEqual([...NOTE_COLORS]);
    expect(INK_OPTIONS.map((option) => option.index)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('moves a radio selection with arrows, Home and End, wrapping at the ends', () => {
    expect(inkSwatchTarget(0, 'ArrowRight')).toBe(1);
    expect(inkSwatchTarget(5, 'ArrowRight')).toBe(0);
    expect(inkSwatchTarget(0, 'ArrowLeft')).toBe(5);
    expect(inkSwatchTarget(2, 'ArrowDown')).toBe(3);
    expect(inkSwatchTarget(2, 'ArrowUp')).toBe(1);
    expect(inkSwatchTarget(4, 'Home')).toBe(0);
    expect(inkSwatchTarget(1, 'End')).toBe(5);
    expect(inkSwatchTarget(1, 'Enter')).toBeNull();
  });
});

describe('the emoji picker', () => {
  it('offers a curated workshop palette with the requested emoji', () => {
    expect(WORKSHOP_EMOJI.length).toBeGreaterThanOrEqual(30);
    for (const emoji of ['👍', '❤️', '🎉', '💡', '❓', '❗', '✅', '❌', '⚠️', '🔥']) {
      expect(WORKSHOP_EMOJI).toContain(emoji);
    }
  });

  it('inserts at the caret and puts the caret after the emoji', () => {
    expect(insertEmojiAtCaret('hello world', '🌟', 5)).toEqual({
      value: 'hello🌟 world',
      caret: 5 + '🌟'.length,
    });
  });

  it('replaces the selected text and clamps an unknown selection to the end', () => {
    expect(insertEmojiAtCaret('hello world', '🎉', 0, 5)).toEqual({
      value: '🎉 world',
      caret: '🎉'.length,
    });
    expect(insertEmojiAtCaret('hello', '👍', null, null)).toEqual({
      value: 'hello👍',
      caret: 'hello👍'.length,
    });
    expect(insertEmojiAtCaret('hello', '👍', 99, 120)).toEqual({
      value: 'hello👍',
      caret: 'hello👍'.length,
    });
  });

  it('moves focus around the grid with arrows and Home/End', () => {
    const count = WORKSHOP_EMOJI.length;
    expect(emojiFocusTarget(0, 'ArrowRight')).toBe(1);
    expect(emojiFocusTarget(0, 'ArrowLeft')).toBe(count - 1);
    expect(emojiFocusTarget(count - 1, 'ArrowRight')).toBe(0);
    expect(emojiFocusTarget(0, 'ArrowDown')).toBe(6);
    expect(emojiFocusTarget(6, 'ArrowUp')).toBe(0);
    expect(emojiFocusTarget(7, 'Home')).toBe(0);
    expect(emojiFocusTarget(7, 'End')).toBe(count - 1);
    expect(emojiFocusTarget(7, 'Escape')).toBeNull();
  });
});

describe('the ink choice', () => {
  it('reads and writes one localStorage entry per room, ignoring malformed values', () => {
    const storage = new MemoryStorage();
    expect(readStoredInk(storage, 'room-a')).toBeNull();
    writeStoredInk(storage, 'room-a', 3);
    expect(storage.getItem(inkStorageKey('room-a'))).toBe('3');
    expect(readStoredInk(storage, 'room-a')).toBe(3);
    expect(readStoredInk(storage, 'room-b')).toBeNull();

    storage.setItem(inkStorageKey('room-a'), '9');
    expect(readStoredInk(storage, 'room-a')).toBeNull();
    storage.setItem(inkStorageKey('room-a'), 'mint');
    expect(readStoredInk(storage, 'room-a')).toBeNull();

    writeStoredInk(storage, 'room-a', null);
    expect(storage.getItem(inkStorageKey('room-a'))).toBeNull();
  });

  it('defaults to the roster ink, persists a choice, and restores it on re-entry', () => {
    const storage = new MemoryStorage();
    attachInkFlow(null);
    initInkChoice('room-a', storage);
    configureInkRoster('bo', ROSTER);
    expect(currentInk()).toBe(1);

    chooseInk(4);
    expect(currentInk()).toBe(4);
    expect(storage.getItem(inkStorageKey('room-a'))).toBe('4');

    // A reload of the same room restores the choice; another room starts at the roster ink.
    initInkChoice('room-a', storage);
    expect(currentInk()).toBe(4);
    initInkChoice('room-b', storage);
    expect(currentInk()).toBe(1);
  });

  it('mirrors the effective ink onto the flow session and clears on reset', () => {
    const storage = new MemoryStorage();
    const flow = new FakeFlow();
    attachInkFlow(null);
    initInkChoice('room-c', storage);
    configureInkRoster('cy', ROSTER);
    attachInkFlow(flow);
    expect(flow.preferredInk).toBe(2);

    chooseInk(5);
    expect(flow.preferredInk).toBe(5);
    expect(flow.calls.at(-1)).toBe(5);

    chooseInk(null);
    expect(storage.getItem(inkStorageKey('room-c'))).toBeNull();
    expect(flow.preferredInk).toBe(2);
    expect(flow.calls.at(-1)).toBe(2);
    // Re-attaching a fresh session applies the current choice again.
    const next = new FakeFlow();
    attachInkFlow(next);
    expect(next.preferredInk).toBe(2);
    attachInkFlow(null);
  });
});

describe('reply stacking', () => {
  const cards = [
    { noteId: 'a' },
    { noteId: 'b', replyTo: 'a' },
    { noteId: 'c' },
    { noteId: 'd', replyTo: 'a' },
    { noteId: 'e', replyTo: 'b' },
    { noteId: 'f', replyTo: 'missing' },
  ];

  it('stacks replies under their root in posting order and ranks roots only', () => {
    const stacks = stackReplies(cards);
    expect(stacks.map((stack) => stack.root.noteId)).toEqual(['a', 'c', 'f']);
    expect(stacks[0]?.replies.map((card) => card.noteId)).toEqual(['b', 'd', 'e']);
    expect(stacks[1]?.replies).toEqual([]);
    expect(stacks[2]?.replies).toEqual([]);
  });

  it('marks only cards whose parent is shown as replies', () => {
    expect([...replyIdsOf(cards)].sort()).toEqual(['b', 'd', 'e']);
  });

  it('keeps a cycle of two replies on the board as roots instead of losing them', () => {
    const cycle = [
      { noteId: 'x', replyTo: 'y' },
      { noteId: 'y', replyTo: 'x' },
    ];
    const stacks = stackReplies(cycle);
    expect(stacks.map((stack) => stack.root.noteId).sort()).toEqual(['x', 'y']);
    expect(stacks.every((stack) => stack.replies.length === 0)).toBe(true);
  });
});
