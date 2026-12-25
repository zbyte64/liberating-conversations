/**
 * The tear-off undo window shared by the note board and the network map: an item torn off stays
 * in its local place for a few seconds, one undo entry is pushed on the room's stack, and when
 * the window closes the delete commits. Undo inside the window keeps the item; a surface that
 * re-creates after commit (`undoAfterCommit`) keeps its stack entry so undo posts it again at
 * its old place, while a surface whose items only need hiding lets the entry go with the window.
 */
import type { UndoEntry, UndoStack } from '#lib/ui/undo.svelte';

export interface TearWindowOptions<T> {
  /** The room's undo stack; undefined outside a room (the window still works). */
  readonly undo: Pick<UndoStack, 'push' | 'remove'> | undefined;
  /** How long the item is held before the delete commits (ms). */
  readonly ms?: number;
  /** The undo entry's label: `held` is true while the item is still only set aside. */
  readonly label: (item: T, held: boolean) => string;
  /** Commit the tear: the item is deleted for real. */
  readonly commit: (item: T) => void;
  /**
   * Undo the tear. `held` is true when the window was still open and the item never left;
   * false when it was already committed and must be created again.
   */
  readonly restore: (item: T, held: boolean) => void;
  /** Keep the undo entry after the window closes, so undo can create the item again. */
  readonly undoAfterCommit?: boolean;
}

export interface TearWindow<T> {
  /** The item currently set aside, reactive so the undo toast can show while it is held. */
  readonly torn: T | null;
  /** Set one item aside: commit any previous tear first, hold this one, push its undo entry. */
  tear(item: T): void;
  /** Close the window now, committing the held item (undo stays if `undoAfterCommit`). */
  flush(): void;
  /** Run the latest tear's undo and return the item it restored, or null when there is none. */
  undo(): T | null;
  /** End the window without restoring: commit the held item and drop its undo entry. */
  dispose(): void;
}

export function createTearWindow<T>(options: TearWindowOptions<T>): TearWindow<T> {
  const ms = options.ms ?? 5_000;
  const keepUndo = options.undoAfterCommit ?? false;
  let torn = $state.raw<T | null>(null);
  let entry: UndoEntry | undefined;
  let last: T | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function clearTimer(): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  }

  function forgetEntry(): void {
    if (entry !== undefined) options.undo?.remove(entry);
    entry = undefined;
  }

  /** Close the current window; `keepEntry` leaves the undo entry for re-creating after commit. */
  function close(keepEntry: boolean): void {
    clearTimer();
    const item = torn;
    torn = null;
    if (!keepEntry || !keepUndo) forgetEntry();
    if (item !== null) options.commit(item);
  }

  function restoreItem(item: T): void {
    clearTimer();
    const held = torn === item;
    forgetEntry();
    if (held) torn = null;
    options.restore(item, held);
  }

  function tear(item: T): void {
    close(keepUndo);
    last = item;
    torn = item;
    entry = {
      get label() {
        return options.label(item, torn === item);
      },
      undo: () => restoreItem(item),
    };
    options.undo?.push(entry);
    timer = setTimeout(() => close(keepUndo), ms);
  }

  return {
    get torn() {
      return torn;
    },
    tear,
    flush: () => close(keepUndo),
    undo() {
      if (entry === undefined) return null;
      const item = last;
      entry.undo();
      return item;
    },
    dispose: () => close(false),
  };
}
