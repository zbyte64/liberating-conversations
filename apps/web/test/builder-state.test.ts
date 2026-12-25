import { describe, expect, it } from 'vitest';

import { add } from '#lib/builder/draft';
import { newBuilder } from '#lib/builder/model';
import { BuilderDraftState } from '#lib/builder/state.svelte';
import { builderStorageKey, saveLocally, type BuilderStorage } from '#lib/builder/storage';

const ONE_TWO_FOUR_ALL = '1-2-4-all';

function memoryStorage(): BuilderStorage & { readonly values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}

function stateWith(storage: BuilderStorage, roomId = 'room_a'): BuilderDraftState {
  return new BuilderDraftState({ storage, roomId });
}

describe('builder state', () => {
  it('loads the draft saved for this room and says so', () => {
    const storage = memoryStorage();
    const saved = add(newBuilder({ id: 'saved' }), ONE_TWO_FOUR_ALL);
    saveLocally(saved, storage, 'room_a');

    const state = stateWith(storage);
    expect(state.draft.entries).toEqual([]);
    state.load();
    expect(state.draft.id).toBe('saved');
    expect(state.draft.entries).toHaveLength(1);
    expect(state.status).toBe('Loaded the string you built last in this browser.');
  });

  it('starts on the page’s draft when one is handed in', () => {
    const storage = memoryStorage();
    saveLocally(add(newBuilder({ id: 'saved' }), ONE_TWO_FOUR_ALL), storage, 'room_a');
    const initial = newBuilder({ id: 'initial' });
    const state = new BuilderDraftState({ storage, roomId: 'room_a', initial });
    state.load();
    expect(state.draft).toEqual(initial);
    expect(state.status).toBe('');
  });

  it('autosaves each change and coalesces a run of typing into one undo step', () => {
    const storage = memoryStorage();
    const state = stateWith(storage);

    state.pick(ONE_TWO_FOUR_ALL);
    expect(state.draft.entries).toHaveLength(1);
    expect(state.status).toBe('Saved in this browser.');
    expect(storage.getItem(builderStorageKey('room_a'))).not.toBeNull();
    expect(state.history).toHaveLength(1);

    state.setTitle('F');
    state.setTitle('Fr');
    state.setTitle('Fri');
    expect(state.history).toHaveLength(2);
    expect(storage.getItem(builderStorageKey('room_a'))).toContain('"title": "Fri"');

    state.undo();
    expect(state.draft.title).toBe('My LS string');
    expect(state.draft.entries).toHaveLength(1);
    expect(state.status).toBe('Undid the last change.');

    state.undo();
    expect(state.draft.entries).toEqual([]);
    expect(state.history).toHaveLength(0);
  });

  it('adopts an outside draft once and makes it undoable', () => {
    const state = stateWith(memoryStorage());
    state.pick(ONE_TWO_FOUR_ALL);
    const adopted = {
      draft: add(newBuilder({ id: 'adopted' }), 'fifteen-percent-solutions'),
      message: 'Accepted the proposal.',
    };
    state.adopt(adopted);
    expect(state.draft.id).toBe('adopted');
    expect(state.status).toBe('Accepted the proposal.');
    const historyAfterFirst = state.history.length;

    state.adopt(adopted);
    expect(state.history).toHaveLength(historyAfterFirst);
    state.undo();
    expect(state.draft.entries[0]?.structureId).toBe(ONE_TWO_FOUR_ALL);
  });

  it('imports a document, reports why one is refused, and exports the current draft', () => {
    const state = stateWith(memoryStorage());
    const bad = state.importText('{"hello":1}');
    expect(bad.ok).toBe(false);
    expect(state.draft.entries).toEqual([]);

    state.pick(ONE_TWO_FOUR_ALL);
    const text = state.exported();
    expect(text).toContain('libcon.ls-string');

    const fresh = stateWith(memoryStorage());
    const imported = fresh.importText(text ?? '');
    expect(imported.ok).toBe(true);
    expect(fresh.draft.entries.map((entry) => entry.structureId)).toEqual([ONE_TWO_FOUR_ALL]);
    expect(fresh.status).toBe('Imported.');
  });

  it('reports the unexportable reason and exposes entry issues', () => {
    const state = stateWith(memoryStorage());
    expect(state.exported()).toBe('the string is not valid yet: Add at least one structure.');
    expect(state.issueFor(-1)).toBe('Add at least one structure.');
    expect(state.issueFor(0)).toBeUndefined();
  });
});
