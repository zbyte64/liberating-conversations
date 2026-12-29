import { memoryHistoryStore, type HistoryStore } from '#lib/history';
import { memoryOwnerStateStore, type OwnerStateStore } from '#lib/owner-state';
import { memorySessionStore, type SessionStore } from '#lib/rejoin';
import { buildInviteUrl, rememberGuestSecret, toRoomWebSocketUrl } from '#lib/urls';

import type { RoomEnvironment } from './environment';

/** A tiny in-memory `Storage` (a preview passes one instead of the browser's). */
export function memoryStorage(initial: Readonly<Record<string, string>> = {}): Storage {
  const entries = new Map(Object.entries(initial));
  return {
    get length(): number {
      return entries.size;
    },
    clear(): void {
      entries.clear();
    },
    getItem(key: string): string | null {
      return entries.get(key) ?? null;
    },
    key(index: number): string | null {
      return [...entries.keys()][index] ?? null;
    },
    removeItem(key: string): void {
      entries.delete(key);
    },
    setItem(key: string, value: string): void {
      entries.set(key, String(value));
    },
  };
}

export interface MemoryEnvironmentOptions {
  readonly roomId: string;
  readonly origin?: string;
  readonly secure?: boolean;
  readonly localStorage?: Storage;
  readonly sessionStorage?: Storage;
  readonly sessionStore?: SessionStore;
  readonly historyStore?: HistoryStore;
  readonly ownerStore?: OwnerStateStore;
  readonly hash?: string;
  readonly roomKey?: string | null;
  readonly knockKey?: string | null;
  readonly memberSecret?: string | null;
  readonly guestSecret?: string | null;
  readonly createdHere?: boolean;
  readonly hostedHere?: boolean;
  readonly inviteUrl?: string;
  readonly signalingUrl?: string;
  readonly assembly?: 'agents' | null;
  readonly turnstileSiteKey?: string;
}

/** The in-memory room environment (the gallery and unit tests): no browser, no network. */
export function memoryRoomEnvironment(options: MemoryEnvironmentOptions): RoomEnvironment {
  const roomId = options.roomId;
  const origin = options.origin ?? 'https://gallery.local';
  const secure = options.secure ?? true;
  const localStorage = options.localStorage ?? memoryStorage();
  const sessionStorage = options.sessionStorage ?? memoryStorage();
  const roomKey = options.roomKey ?? null;
  return {
    roomId,
    origin,
    secure,
    localStorage,
    sessionStorage,
    sessionStore: options.sessionStore ?? memorySessionStore(),
    historyStore: options.historyStore ?? memoryHistoryStore(),
    ownerStore: options.ownerStore ?? memoryOwnerStateStore(),
    hash: options.hash ?? '',
    roomKey,
    knockKey: options.knockKey ?? null,
    memberSecret: options.memberSecret ?? null,
    guestSecret: options.guestSecret ?? null,
    createdHere: options.createdHere ?? false,
    hostedHere: options.hostedHere ?? false,
    assembly: options.assembly ?? null,
    turnstileSiteKey: options.turnstileSiteKey ?? '1x00000000000000000000AA',
    inviteUrl:
      options.inviteUrl ??
      (secure && roomKey !== null
        ? buildInviteUrl(origin, roomId, roomKey, options.assembly ?? null)
        : ''),
    signalingUrl: options.signalingUrl ?? toRoomWebSocketUrl(origin, roomId),
    stripSecrets(): void {
      // Nothing in the address bar in a preview.
    },
    rememberGuestSecret(secret: string): void {
      rememberGuestSecret(roomId, secret, sessionStorage);
    },
  };
}
