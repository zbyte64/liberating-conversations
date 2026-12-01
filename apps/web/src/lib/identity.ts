/**
 * Per-session local preferences. No accounts, no server: a display name typed once is kept
 * in `localStorage` so the next visit prefills it, and the host remembers the rooms it
 * created. Everything here can be wiped by clearing site data.
 */

const NAME_KEY = 'libcon.displayName';
const HOSTED_KEY = 'libcon.hostedRooms';

/** Read a value from a Storage, tolerating private modes and disabled storage. */
function read(storage: Storage | undefined, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(storage: Storage | undefined, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {
    // Storage full or disabled: the app still works, it just does not remember.
  }
}

/** The display name chosen last time on this device (free text, per session). */
export function loadDisplayName(storage: Storage | undefined = globalThis.localStorage): string {
  return read(storage, NAME_KEY) ?? '';
}

export function saveDisplayName(
  name: string,
  storage: Storage | undefined = globalThis.localStorage,
): void {
  const trimmed = name.trim().slice(0, 64);
  if (trimmed !== '') write(storage, NAME_KEY, trimmed);
}

const CREATED_KEY_PREFIX = 'libcon.createdRoom.';

/** Hand off "this tab just created this room" from the home page to the room page. */
export function markRoomCreated(
  roomId: string,
  storage: Storage | null | undefined = globalThis.sessionStorage,
): void {
  try {
    storage?.setItem(`${CREATED_KEY_PREFIX}${roomId}`, '1');
  } catch {
    // Storage disabled: the room page falls back to the name/role form.
  }
}

/** Read-and-clear the handoff: true once, only in the tab that created the room. */
export function consumeRoomCreated(
  roomId: string,
  storage: Storage | null | undefined = globalThis.sessionStorage,
): boolean {
  try {
    const key = `${CREATED_KEY_PREFIX}${roomId}`;
    const marked = storage?.getItem(key) != null;
    if (marked) storage?.removeItem(key);
    return marked;
  } catch {
    return false;
  }
}

/** Room IDs this browser hosted from this device (so it can reopen the lobby). */
export function loadHostedRooms(storage: Storage | undefined = globalThis.localStorage): string[] {
  const raw = read(storage, HOSTED_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === 'string')
      : [];
  } catch {
    return [];
  }
}

export function rememberHostedRoom(
  roomId: string,
  storage: Storage | undefined = globalThis.localStorage,
): void {
  const rooms = loadHostedRooms(storage).filter((entry) => entry !== roomId);
  rooms.unshift(roomId);
  write(storage, HOSTED_KEY, JSON.stringify(rooms.slice(0, 20)));
}
