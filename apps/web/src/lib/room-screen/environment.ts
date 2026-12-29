import type { HistoryStore } from '#lib/history';
import type { OwnerStateStore } from '#lib/owner-state';
import type { SessionStore } from '#lib/rejoin';
import type { KnockEntry, RoomState } from '#lib/room-session';

export type { KnockEntry, RoomState };

/**
 * What the room screen and its controller need from the browser: where this page lives, the
 * room's key and link secrets read from the address bar, and the local stores (preferences,
 * the opt-in restore cache, saved session history). The live route builds one from `window`;
 * the gallery passes in-memory stores, so the real room screen renders from plain data with
 * no network or browser storage of its own.
 */
export interface RoomEnvironment {
  readonly roomId: string;
  /** The origin this browser opened (no trailing slash): invite and socket URLs use it. */
  readonly origin: string;
  /** False when the page has no Web Crypto (an insecure origin): the room says why instead. */
  readonly secure: boolean;
  /** Local preferences: display name, ink, builder draft, rejoin token, restore switch. */
  readonly localStorage: Storage;
  /** Tab-scoped handoff: the remembered room key, room-created flag and guest secret. */
  readonly sessionStorage: Storage;
  /** The opt-in restore cache for this device (IndexedDB in a browser). */
  readonly sessionStore: SessionStore;
  /** Saved sessions on this device (IndexedDB in a browser). */
  readonly historyStore: HistoryStore;
  /** The owner's last committed state, sealed on this device (IndexedDB in a browser). */
  readonly ownerStore: OwnerStateStore;
  /** The address-bar fragment the page opened with (for the key and secret reads). */
  readonly hash: string;
  /** The key this tab holds for the room, or null when the link carried none. */
  readonly roomKey: string | null;
  /** The knock key from a `#n=` link (ADR 0070), or null. A knock-only visitor has no room key. */
  readonly knockKey: string | null;
  /** The personal-link member secret, when this visit came from one. */
  readonly memberSecret: string | null;
  /** The guest-link secret, when this visit came from one. */
  readonly guestSecret: string | null;
  /** True when this tab just created the room on the home page. */
  readonly createdHere: boolean;
  /** True when this browser has hosted this room before. */
  readonly hostedHere: boolean;
  /** The room kind the invite announces (ADR 0073 §1): `'agents'` or null when people. */
  readonly assembly: 'agents' | null;
  /** Cloudflare Turnstile site key for the listing panel and catalogue actions. */
  readonly turnstileSiteKey: string;
  /** The invite link for this room, when a key is known. */
  readonly inviteUrl: string;
  /** The relay socket address shown in connection details. */
  readonly signalingUrl: string;
  /** Drop the key and secrets from the address bar once they are in memory. */
  stripSecrets(): void;
  /** Keep a guest link's secret for this tab across reloads. */
  rememberGuestSecret(secret: string): void;
}
