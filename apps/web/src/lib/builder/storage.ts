/**
 * The builder's browser copy: one local storage entry per room, holding the exported string
 * file as text (so a stored value is exactly what the Import button accepts). Keying by room
 * keeps a new room clean instead of inheriting the last one.
 */
import { exportDraft } from './build.js';
import { importDraft } from './import.js';
import type { BuilderDraft } from './model.js';

/**
 * Where the builder keeps its work in the browser: one local storage entry per room, the
 * exported string file as text (so a value in storage is exactly what the Import button
 * accepts). Keying by room keeps a new room clean instead of inheriting the last one.
 */
export const BUILDER_STORAGE_KEY = 'libcon.builder.string';

/** The browser storage key a room's builder draft lives under. */
export function builderStorageKey(roomId: string): string {
  return `${BUILDER_STORAGE_KEY}.${roomId}`;
}

/** The slice of `Storage` the builder needs (the environment passes its local store). */
export interface BuilderStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * Save a draft locally. A draft that does not build yet is still saved — that is the point of
 * autosave — as a builder document with the problems left for the screen to show; only a
 * malformed draft cannot be written. Returns the error, or undefined when the write stuck.
 */
export function saveLocally(
  draft: BuilderDraft,
  storage: BuilderStorage,
  roomId: string,
): string | undefined {
  try {
    const text = draft.entries.length === 0 ? JSON.stringify({ draft }) : exportDraft(draft);
    storage.setItem(builderStorageKey(roomId), text);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : 'the draft could not be saved';
  }
}

/** The draft saved locally for this room, if there is one and it still reads back. */
export function loadLocally(storage: BuilderStorage, roomId: string): BuilderDraft | undefined {
  const text = storage.getItem(builderStorageKey(roomId));
  if (text === null) return undefined;
  const read = importDraft(text);
  return read.ok ? read.draft : undefined;
}

/** Forget this room's locally saved draft. */
export function clearLocally(storage: BuilderStorage, roomId: string): void {
  storage.removeItem(builderStorageKey(roomId));
}
