import { indexedDbHistoryStore } from '#lib/history';
import { consumeRoomCreated, loadHostedRooms } from '#lib/identity';
import { indexedDbOwnerStateStore } from '#lib/owner-state';
import { indexedDbSessionStore } from '#lib/rejoin';
import { resolveRoomKey, stripKeyFromAddress } from '#lib/room-client';
import {
  buildInviteUrl,
  readAssemblyFromHash,
  readGuestSecretFromHash,
  readKnockKeyFromHash,
  readMemberSecretFromHash,
  recallGuestSecret,
  rememberGuestSecret as storeGuestSecret,
  toRoomWebSocketUrl,
} from '#lib/urls';

import type { RoomEnvironment } from './environment';

/**
 * The live room environment: read from the browser address bar and the browser's own stores.
 * Call it on mount (the key and secrets never reach the server).
 */
export function browserRoomEnvironment(
  roomId: string,
  options: { readonly turnstileSiteKey: string },
): RoomEnvironment {
  const origin = window.location.origin;
  const hash = window.location.hash;
  const localStorage = window.localStorage;
  const sessionStorage = window.sessionStorage;
  const indexedDb = window.indexedDB;
  const roomKey = resolveRoomKey(hash, roomId, sessionStorage);
  const secure = window.isSecureContext;
  const knockKey = secure && roomKey === null ? readKnockKeyFromHash(hash) : null;
  const memberSecret = roomKey === null ? null : readMemberSecretFromHash(hash);
  const guestSecret =
    secure && roomKey !== null && memberSecret === null
      ? (readGuestSecretFromHash(hash) ?? recallGuestSecret(roomId, sessionStorage))
      : null;
  const createdHere = consumeRoomCreated(roomId, sessionStorage);
  const hostedHere = loadHostedRooms(localStorage).includes(roomId);
  const assembly = readAssemblyFromHash(hash);
  return {
    roomId,
    origin,
    secure,
    localStorage,
    sessionStorage,
    sessionStore: indexedDbSessionStore(indexedDb),
    historyStore: indexedDbHistoryStore(indexedDb),
    ownerStore: indexedDbOwnerStateStore(indexedDb),
    hash,
    roomKey,
    knockKey,
    memberSecret,
    guestSecret,
    createdHere,
    hostedHere,
    assembly,
    turnstileSiteKey: options.turnstileSiteKey,
    inviteUrl: secure && roomKey !== null ? buildInviteUrl(origin, roomId, roomKey, assembly) : '',
    signalingUrl: toRoomWebSocketUrl(origin, roomId),
    stripSecrets(): void {
      stripKeyFromAddress(hash);
    },
    rememberGuestSecret(secret: string): void {
      storeGuestSecret(roomId, secret, sessionStorage);
    },
  };
}
