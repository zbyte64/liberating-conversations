/**
 * View preferences (`lib/ui/view-prefs.ts`) are per device: the pure helpers decide what is
 * loaded, store and mirror the choice on <html>, and whether `auto` resolves to the column view.
 */
import { describe, expect, it } from 'vitest';

import {
  applyCalm,
  applySimpleChoice,
  columnFor,
  loadCalm,
  loadSimpleChoice,
} from '#lib/ui/view-prefs';

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const values = new Map(Object.entries(initial));
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => {
      values.delete(key);
    },
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

function fakeRoot(): HTMLElement {
  const attributes = new Map<string, string>();
  return {
    attributes,
    setAttribute: (name: string, value: string) => {
      attributes.set(name, value);
    },
    removeAttribute: (name: string) => {
      attributes.delete(name);
    },
    hasAttribute: (name: string) => attributes.has(name),
    getAttribute: (name: string) => attributes.get(name) ?? null,
  } as unknown as HTMLElement;
}

describe('view prefs: simple choice', () => {
  it('loads auto when nothing valid was stored', () => {
    expect(loadSimpleChoice(memoryStorage())).toBe('auto');
    expect(loadSimpleChoice(memoryStorage({ 'libcon.simple': 'maybe' }))).toBe('auto');
    expect(loadSimpleChoice(memoryStorage({ 'libcon.simple': 'on' }))).toBe('on');
    expect(loadSimpleChoice(memoryStorage({ 'libcon.simple': 'off' }))).toBe('off');
  });

  it('stores on and off, and clears both storage and <html> for auto', () => {
    const storage = memoryStorage();
    const root = fakeRoot();
    applySimpleChoice('on', storage, root);
    expect(storage.getItem('libcon.simple')).toBe('on');
    expect(root.getAttribute('data-simple')).toBe('on');

    applySimpleChoice('off', storage, root);
    expect(storage.getItem('libcon.simple')).toBe('off');
    expect(root.getAttribute('data-simple')).toBe('off');

    applySimpleChoice('auto', storage, root);
    expect(storage.getItem('libcon.simple')).toBeNull();
    expect(root.getAttribute('data-simple')).toBeNull();
  });

  it('resolves auto to the column view only on a narrow screen', () => {
    expect(columnFor('auto', true)).toBe(true);
    expect(columnFor('auto', false)).toBe(false);
    expect(columnFor('on', false)).toBe(true);
    expect(columnFor('off', true)).toBe(false);
  });
});

describe('view prefs: calm mode', () => {
  it('loads true only when switched on', () => {
    expect(loadCalm(memoryStorage())).toBe(false);
    expect(loadCalm(memoryStorage({ 'libcon.calm': 'off' }))).toBe(false);
    expect(loadCalm(memoryStorage({ 'libcon.calm': 'on' }))).toBe(true);
  });

  it('mirrors calm mode on <html> and clears it again', () => {
    const storage = memoryStorage();
    const root = fakeRoot();
    applyCalm(true, storage, root);
    expect(storage.getItem('libcon.calm')).toBe('on');
    expect(root.hasAttribute('data-calm')).toBe(true);

    applyCalm(false, storage, root);
    expect(storage.getItem('libcon.calm')).toBeNull();
    expect(root.hasAttribute('data-calm')).toBe(false);
  });
});
