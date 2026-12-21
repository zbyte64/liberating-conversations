/**
 * The participant's chosen note ink. It defaults to their roster ink (`colorIndexOf`), is
 * remembered per room in localStorage, and is mirrored onto the flow session so every note it
 * posts carries the chosen colour. A plain Svelte store (not component state) so both the
 * board's composer and the anchor's StepComposer read the same choice.
 */
import { derived, get, writable } from 'svelte/store';

import { colorIndexOf, NOTE_COLORS, type InkMember } from '#lib/surfaces/board';

/** The localStorage key prefix; one entry per room, so a new room starts from the roster ink. */
export const INK_STORAGE_PREFIX = 'libcon.ink.';

/** The slice of `Storage` this module needs (a browser passes `localStorage`). */
export interface InkStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** The part of a flow session the ink choice talks to. */
export interface InkFlow {
  setPreferredInk(ink: number | null): void;
  readonly preferredInk?: number | null;
}

export interface InkChoiceState {
  readonly roomId: string;
  /** The ink the person explicitly chose; null until they choose one. */
  readonly chosen: number | null;
  /** The roster ink the person falls back to. */
  readonly selfInk: number;
}

/** The localStorage key a room's ink choice lives under. */
export function inkStorageKey(roomId: string): string {
  return `${INK_STORAGE_PREFIX}${roomId}`;
}

/** True for a valid `NOTE_COLORS` index (0–5). */
export function isInkIndex(ink: unknown): ink is number {
  return typeof ink === 'number' && Number.isInteger(ink) && ink >= 0 && ink < NOTE_COLORS.length;
}

/** Read the stored ink choice for a room; anything malformed is no choice. */
export function readStoredInk(storage: InkStorage | undefined, roomId: string): number | null {
  if (storage === undefined || roomId === '') return null;
  try {
    const raw = storage.getItem(inkStorageKey(roomId));
    if (raw === null) return null;
    const parsed = Number(raw);
    return isInkIndex(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Persist the ink choice for a room, or remove it when the person returns to their roster ink. */
export function writeStoredInk(
  storage: InkStorage | undefined,
  roomId: string,
  ink: number | null,
): void {
  if (storage === undefined || roomId === '') return;
  try {
    if (ink === null) storage.removeItem(inkStorageKey(roomId));
    else storage.setItem(inkStorageKey(roomId), String(ink));
  } catch {
    // A browser that refuses storage still keeps the choice for this tab.
  }
}

function browserStorage(): InkStorage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

const state = writable<InkChoiceState>({ roomId: '', chosen: null, selfInk: 0 });

/** The raw ink-choice state (room, explicit choice, roster default). */
export const inkChoice = { subscribe: state.subscribe };

/** The ink the person's next card will carry: their chosen ink, else their roster ink. */
export const preferredInk = derived(state, ($state) => $state.chosen ?? $state.selfInk);

let storage: InkStorage | undefined;
let flow: InkFlow | null = null;

function applyToFlow(): void {
  if (flow === null) return;
  const ink = get(preferredInk);
  if (flow.preferredInk !== undefined && flow.preferredInk === ink) return;
  flow.setPreferredInk(ink);
}

/** Load the room's remembered ink choice. Call once on mount (browser storage is required). */
export function initInkChoice(
  roomId: string,
  target: InkStorage | undefined = browserStorage(),
): number | null {
  storage = target;
  const chosen = readStoredInk(target, roomId);
  state.update((current) => ({ ...current, roomId, chosen }));
  return chosen;
}

/** Set the roster ink this person falls back to (called when the flow roster is known). */
export function configureInkRoster(selfPeerId: string, roster?: readonly InkMember[]): void {
  const selfInk = selfPeerId === '' ? 0 : colorIndexOf(selfPeerId, roster);
  let changed = false;
  state.update((current) => {
    if (current.selfInk === selfInk) return current;
    changed = true;
    return { ...current, selfInk };
  });
  if (changed) applyToFlow();
}

/** Pick an ink (0–5), or `null` for the roster default; persists it and updates the flow. */
export function chooseInk(ink: number | null): void {
  if (ink !== null && !isInkIndex(ink)) return;
  let roomId = '';
  state.update((current) => {
    roomId = current.roomId;
    return { ...current, chosen: ink };
  });
  writeStoredInk(storage, roomId, ink);
  applyToFlow();
}

/** Bind or clear the flow session whose preferred ink follows this choice. */
export function attachInkFlow(next: InkFlow | null): void {
  flow = next;
  applyToFlow();
}

/** The current effective ink; useful outside a Svelte component (and in tests). */
export function currentInk(): number {
  return get(preferredInk);
}
