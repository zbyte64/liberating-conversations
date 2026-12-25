/**
 * The browser storage environment: the one place the app reads the browser's Web Storage and
 * IndexedDB globals. Modules and components take storage from a `RoomEnvironment` or as an
 * explicit parameter, so tests and previews inject in-memory stores with no browser at all.
 */

/** This browser's local preferences storage, or undefined when the page has none. */
export function browserPreferences(): Storage | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** This browser's tab-scoped storage, or undefined when the page has none. */
export function browserTabStore(): Storage | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
}

/** This browser's IndexedDB factory, or undefined when the page has none. */
export function browserDatabase(): IDBFactory | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    return globalThis.indexedDB;
  } catch {
    return undefined;
  }
}
