/**
 * Pin persistence for the design review gallery: one browser-storage entry, keyed by screen ID.
 * The gallery is a dev tool and pins are browser-local; nothing here leaves the device.
 */
import {
  PIN_SEVERITIES,
  PIN_TAGS,
  type FeedbackPin,
  type PinSeverity,
  type PinTag,
} from './feedback.js';

export const PIN_STORAGE_KEY = 'libcon.gallery.pins';
/** The review's general notes: one prose string for the whole review. */
export const REVIEW_NOTES_STORAGE_KEY = 'libcon.gallery.notes';

export type PinMap = Readonly<Record<string, readonly FeedbackPin[]>>;

export interface PinStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isRect(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  const rect = value as Record<string, unknown>;
  return (
    isFiniteNumber(rect['x']) &&
    isFiniteNumber(rect['y']) &&
    isFiniteNumber(rect['width']) &&
    isFiniteNumber(rect['height'])
  );
}

function isBoard(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  const board = value as Record<string, unknown>;
  return (
    isFiniteNumber(board['scrollTop']) &&
    isFiniteNumber(board['scrollHeight']) &&
    isFiniteNumber(board['clientHeight'])
  );
}

/**
 * Stored pins are the reviewer's data: pins saved before `scope`, `rect` or `board` existed
 * still load, so those fields are optional here. Anything present must be well formed.
 */
function isPin(value: unknown): value is FeedbackPin {
  if (value === null || typeof value !== 'object') return false;
  const pin = value as Record<string, unknown>;
  const base =
    typeof pin['id'] === 'string' &&
    typeof pin['screenId'] === 'string' &&
    typeof pin['number'] === 'number' &&
    typeof pin['comment'] === 'string' &&
    typeof pin['severity'] === 'string' &&
    (PIN_SEVERITIES as readonly string[]).includes(pin['severity']) &&
    (pin['tag'] === undefined ||
      (typeof pin['tag'] === 'string' && (PIN_TAGS as readonly string[]).includes(pin['tag']))) &&
    (pin['board'] === undefined || isBoard(pin['board']));
  if (!base) return false;
  if (pin['scope'] === 'screen') return true;
  return (
    pin['scope'] === undefined &&
    typeof pin['x'] === 'number' &&
    typeof pin['y'] === 'number' &&
    typeof pin['selector'] === 'string' &&
    typeof pin['text'] === 'string' &&
    (pin['rect'] === undefined || isRect(pin['rect']))
  );
}

/** Load the pin map, ignoring anything malformed so a stale entry cannot break the gallery. */
export function loadPinMap(storage: PinStorage | null | undefined): PinMap {
  if (!storage) return {};
  try {
    const raw = storage.getItem(PIN_STORAGE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const map: Record<string, readonly FeedbackPin[]> = {};
    for (const [screenId, pins] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(pins)) continue;
      const valid = pins.filter(isPin);
      if (valid.length > 0) map[screenId] = valid;
    }
    return map;
  } catch {
    return {};
  }
}

/** Persist the pin map. */
export function savePinMap(pins: PinMap, storage: PinStorage | null | undefined): void {
  if (!storage) return;
  try {
    storage.setItem(PIN_STORAGE_KEY, JSON.stringify(pins));
  } catch {
    // Storage may be unavailable or full; the in-memory pins stay usable for this visit.
  }
}

/** Load the review's general notes; empty when none are stored or storage is unreadable. */
export function loadReviewNotes(storage: PinStorage | null | undefined): string {
  if (!storage) return '';
  try {
    return storage.getItem(REVIEW_NOTES_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

/** Persist the review's general notes. */
export function saveReviewNotes(notes: string, storage: PinStorage | null | undefined): void {
  if (!storage) return;
  try {
    storage.setItem(REVIEW_NOTES_STORAGE_KEY, notes);
  } catch {
    // Storage may be unavailable or full; the notes stay in the textarea for this visit.
  }
}

/** A stable unique id for a new pin. */
export function newPinId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pin-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
}

/** Narrow a stored string to a known severity (for form bindings). */
export function isPinSeverity(value: string): value is PinSeverity {
  return (PIN_SEVERITIES as readonly string[]).includes(value);
}

/** Narrow a stored string to a known tag (for form bindings). */
export function isPinTag(value: string): value is PinTag {
  return (PIN_TAGS as readonly string[]).includes(value);
}
