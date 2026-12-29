/**
 * The web client's catalogue entry: the engine's pure `catalogueEntryOf` plus the knock-only
 * link derived from the current room key and `knockEpoch` (ADR 0070, ADR 0072). A listed group
 * with a missing name, aim or languages has no entry, and a `knock` group without a room key
 * (for example a knock-only visitor before its tab stores the welcomed key) has none either.
 */
import type { CatalogueEntryInput } from '@libcon/protocol';
import { knockKeyOf } from '@libcon/protocol';
import { catalogueEntryOf, charterOf, type SessionState } from '@libcon/engine';

export interface RoomCatalogueEntryInput {
  readonly state: SessionState;
  readonly online: number;
  readonly roomId: string;
  readonly roomKey: string | null;
  readonly knockEpoch: number;
}

/** Build the signed entry's fields from the charter, roster, presence and knock link. */
export async function catalogueEntryForRoom(
  input: RoomCatalogueEntryInput,
): Promise<CatalogueEntryInput | null> {
  const { state, online, roomId, roomKey, knockEpoch } = input;
  const charter = charterOf(state);
  if (charter?.visibility !== 'listed') return null;
  let knock;
  if (charter.joinRule === 'knock') {
    if (roomKey === null || roomKey === '') return null;
    knock = { roomId, knockKey: await knockKeyOf(roomKey, knockEpoch) };
  }
  return catalogueEntryOf(state, online, knock === undefined ? {} : { knock });
}
