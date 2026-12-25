/**
 * Pin persistence for the design review gallery: one localStorage entry, keyed by screen ID.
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

export type PinMap = Readonly<Record<string, readonly FeedbackPin[]>>;

export interface PinStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function isPin(value: unknown): value is FeedbackPin {
  if (value === null || typeof value !== 'object') return false;
  const pin = value as Record<string, unknown>;
  return (
    typeof pin['id'] === 'string' &&
    typeof pin['screenId'] === 'string' &&
    typeof pin['number'] === 'number' &&
    typeof pin['x'] === 'number' &&
    typeof pin['y'] === 'number' &&
    typeof pin['selector'] === 'string' &&
    typeof pin['text'] === 'string' &&
    typeof pin['comment'] === 'string' &&
    typeof pin['severity'] === 'string' &&
    (PIN_SEVERITIES as readonly string[]).includes(pin['severity']) &&
    (pin['tag'] === undefined ||
      (typeof pin['tag'] === 'string' && (PIN_TAGS as readonly string[]).includes(pin['tag'])))
  );
}

/** Load the pin map, ignoring anything malformed so a stale entry cannot break the gallery. */
export function loadPinMap(
  storage: PinStorage | null | undefined = globalThis.localStorage,
): PinMap {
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
export function savePinMap(
  pins: PinMap,
  storage: PinStorage | null | undefined = globalThis.localStorage,
): void {
  if (!storage) return;
  try {
    storage.setItem(PIN_STORAGE_KEY, JSON.stringify(pins));
  } catch {
    // Storage may be unavailable or full; the in-memory pins stay usable for this visit.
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
