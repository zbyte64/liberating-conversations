import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  arrowNudge,
  arrowVector,
  isArrowKey,
  submitOnEnter,
} from '#lib/surfaces/interaction/keyboard';
import { framePoint, pastDistance, withinSlop } from '#lib/surfaces/interaction/pointer';
import { createTearWindow } from '#lib/surfaces/interaction/tear.svelte';

describe('pointer geometry', () => {
  const rect = { left: 100, top: 50, width: 200, height: 100 };

  it('reads a press inside a frame as fractions and marks it inside', () => {
    expect(framePoint(rect, { x: 200, y: 100 })).toEqual({
      point: { x: 0.5, y: 0.5 },
      inside: true,
    });
  });

  it('clamps a press outside the frame but remembers it was outside', () => {
    expect(framePoint(rect, { x: 50, y: 400 })).toEqual({
      point: { x: 0, y: 1 },
      inside: false,
    });
  });

  it('has no place before the frame is laid out', () => {
    expect(framePoint({ ...rect, width: 0 }, { x: 150, y: 80 })).toBeNull();
    expect(framePoint({ ...rect, height: 0 }, { x: 150, y: 80 })).toBeNull();
  });

  it('treats the drag threshold as met exactly at the distance', () => {
    expect(pastDistance({ x: 0, y: 0 }, { x: 3, y: 0 }, 4)).toBe(false);
    expect(pastDistance({ x: 0, y: 0 }, { x: 4, y: 0 }, 4)).toBe(true);
    expect(pastDistance({ x: 0, y: 0 }, { x: 0, y: 0 }, 0)).toBe(true);
  });

  it('keeps a finger that wanders past the slop out of a long press', () => {
    expect(withinSlop({ x: 0, y: 0 }, { x: 3, y: 4 }, 5)).toBe(true);
    expect(withinSlop({ x: 0, y: 0 }, { x: 3, y: 4 }, 4.9)).toBe(false);
  });
});

describe('keyboard helpers', () => {
  it('maps each arrow key to a unit direction', () => {
    expect(arrowVector('ArrowLeft')).toEqual([-1, 0]);
    expect(arrowVector('ArrowUp')).toEqual([0, -1]);
    expect(arrowVector('Enter')).toBeUndefined();
    expect(isArrowKey('ArrowDown')).toBe(true);
    expect(isArrowKey(' ')).toBe(false);
  });

  it('nudges a place by the key step and clamps it to the board', () => {
    expect(arrowNudge({ x: 0.5, y: 0.5 }, 'ArrowRight', 0.02)).toEqual({ x: 0.52, y: 0.5 });
    expect(arrowNudge({ x: 0.99, y: 0.01 }, 'ArrowDown', 0.1)).toEqual({ x: 0.99, y: 0.11 });
    expect(arrowNudge({ x: 0.05, y: 0.5 }, 'ArrowLeft', 0.1)).toEqual({ x: 0, y: 0.5 });
    expect(arrowNudge({ x: 0.5, y: 0.5 }, 'Enter', 0.1)).toBeNull();
  });

  it('submits the form on Enter and leaves Shift+Enter for a new line', () => {
    const submit = vi.fn();
    const target = { form: { requestSubmit: submit } };
    const enter = (init: Partial<KeyboardEvent>) =>
      ({
        key: 'Enter',
        shiftKey: false,
        isComposing: false,
        currentTarget: target,
        preventDefault: vi.fn(),
        ...init,
      }) as unknown as KeyboardEvent;

    expect(submitOnEnter(enter({}))).toBe(true);
    expect(submit).toHaveBeenCalledOnce();
    expect(submitOnEnter(enter({ shiftKey: true }))).toBe(false);
    expect(submitOnEnter(enter({ isComposing: true }))).toBe(false);
    expect(submit).toHaveBeenCalledOnce();
  });
});

describe('the tear-off undo window', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function stack() {
    const entries: { label: string; undo: () => void }[] = [];
    return {
      entries,
      push: (entry: { label: string; undo: () => void }) => {
        entries.push(entry);
      },
      remove: (entry: { label: string; undo: () => void }) => {
        const index = entries.indexOf(entry);
        if (index >= 0) entries.splice(index, 1);
      },
    };
  }

  it('holds an item for the window, then commits it and drops the undo entry', () => {
    const undo = stack();
    const commit = vi.fn();
    const restore = vi.fn();
    const window = createTearWindow({
      undo,
      ms: 5_000,
      label: (item, held) => `${held ? 'Undo: delete' : 'Undo: restore'} "${item}"`,
      commit,
      restore,
    });
    window.tear('a');
    expect(window.torn).toBe('a');
    expect(undo.entries[0]?.label).toBe('Undo: delete "a"');
    vi.advanceTimersByTime(4_999);
    expect(commit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(window.torn).toBeNull();
    expect(commit).toHaveBeenCalledWith('a');
    expect(undo.entries).toHaveLength(0);
  });

  it('undoes inside the window without deleting and keeps the item', () => {
    const undo = stack();
    const commit = vi.fn();
    const restore = vi.fn();
    const window = createTearWindow({
      undo,
      label: (_item, held) => (held ? 'delete' : 'restore'),
      commit,
      restore,
    });
    window.tear('a');
    expect(window.undo()).toBe('a');
    expect(restore).toHaveBeenCalledWith('a', true);
    expect(commit).not.toHaveBeenCalled();
    expect(window.torn).toBeNull();
    expect(undo.entries).toHaveLength(0);
    vi.advanceTimersByTime(10_000);
    expect(commit).not.toHaveBeenCalled();
  });

  it('keeps the undo entry after commit when undo re-creates the item', () => {
    const undo = stack();
    const commit = vi.fn();
    const restore = vi.fn();
    const window = createTearWindow({
      undo,
      undoAfterCommit: true,
      label: (_item, held) => (held ? 'delete' : 'restore'),
      commit,
      restore,
    });
    window.tear('a');
    vi.advanceTimersByTime(5_000);
    expect(commit).toHaveBeenCalledWith('a');
    expect(undo.entries[0]?.label).toBe('restore');
    expect(window.undo()).toBe('a');
    expect(restore).toHaveBeenCalledWith('a', false);
  });

  it('commits a previous tear when another item is torn, and drops everything on dispose', () => {
    const undo = stack();
    const commit = vi.fn();
    const window = createTearWindow({
      undo,
      label: (item, held) => `${held ? 'held' : 'restored'} ${item}`,
      commit,
      restore: vi.fn(),
    });
    window.tear('a');
    window.tear('b');
    expect(commit).toHaveBeenCalledWith('a');
    expect(window.torn).toBe('b');
    expect(undo.entries).toHaveLength(1);
    window.dispose();
    expect(commit).toHaveBeenCalledWith('b');
    expect(window.torn).toBeNull();
    expect(undo.entries).toHaveLength(0);
  });
});
