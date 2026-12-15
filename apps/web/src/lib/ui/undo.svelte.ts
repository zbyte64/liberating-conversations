import { getContext, setContext } from 'svelte';

/**
 * The room's undo: one stack per browser, holding what *this* participant did in the current
 * step (post, edit, move, tear off a note; a dot; a mark). The rail's Undo button and Ctrl+Z
 * pop it. A surface pushes an entry right after it sends a command, with the inverse command
 * as `undo`. The room clears the stack when the step changes, so an undo never reaches into
 * a step that has moved on.
 */
export interface UndoEntry {
  /** What the button will undo, read as its label/tooltip: "Undo: delete “Rotate who…”". */
  readonly label: string;
  readonly undo: () => void;
}

const LIMIT = 50;

export class UndoStack {
  entries = $state<UndoEntry[]>([]);

  get top(): UndoEntry | undefined {
    return this.entries.at(-1);
  }

  push(entry: UndoEntry): void {
    this.entries = [...this.entries.slice(-(LIMIT - 1)), entry];
  }

  /** Undo the most recent entry. False when there was nothing to undo. */
  undo(): boolean {
    const entry = this.entries.at(-1);
    if (entry === undefined) return false;
    this.entries = this.entries.slice(0, -1);
    entry.undo();
    return true;
  }

  /** Drop an entry that no longer applies (e.g. its window closed and it committed). */
  remove(entry: UndoEntry): void {
    this.entries = this.entries.filter((candidate) => candidate !== entry);
  }

  clear(): void {
    this.entries = [];
  }
}

const KEY = Symbol('libcon.undo');

export function setUndoContext(stack: UndoStack): UndoStack {
  return setContext(KEY, stack);
}

/** The room's undo stack, or undefined outside a room (a surface still works without it). */
export function getUndoContext(): UndoStack | undefined {
  return getContext<UndoStack | undefined>(KEY);
}
