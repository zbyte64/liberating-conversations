/**
 * The public catalogue's client-side entry builder (ADR 0072 §2–§3): the entry comes only from
 * what the group consented to in its charter, plus the human roster and who is online. A room
 * that has not agreed `visibility: 'listed'` has no entry, so the web client cannot publish it.
 */
import type { CatalogueEntryInput, CatalogueKnock } from '@libcon/protocol';

import { charterOf, humanMemberCount } from './charter.js';
import type { SessionState } from './model.js';

/** What the entry needs beside the session state: the knock-only door for a `knock` group. */
export interface CatalogueEntryOptions {
  /**
   * The knock-only link target (ADR 0070): `roomId` and `knockKeyOf(roomKey, knockEpoch)`.
   * Required for `joinRule: 'knock'`, ignored for `invite`.
   */
  readonly knock?: CatalogueKnock;
}

/**
 * The public entry for a listed group, or null unless the charter agrees `visibility: 'listed'`
 * and has the name, aim and languages a listing carries. Every field comes from the charter and
 * the roster: no free text, no roster names, no history.
 */
export function catalogueEntryOf(
  state: SessionState,
  online: number,
  options: CatalogueEntryOptions = {},
): CatalogueEntryInput | null {
  const charter = charterOf(state);
  if (charter === null || charter.visibility !== 'listed') return null;
  const name = charter.name?.trim() ?? '';
  const aim = charter.aim?.trim() ?? '';
  const languages = [...(charter.languages ?? [])];
  if (name === '' || aim === '' || languages.length === 0) return null;
  const joinRule = charter.joinRule === 'knock' ? 'knock' : 'invite';
  if (joinRule === 'knock' && options.knock === undefined) return null;
  const members = humanMemberCount(state);
  const cap = charter.size ?? 40;
  const countedOnline = Number.isFinite(online) ? Math.trunc(online) : 0;
  return {
    name,
    aim,
    assembly: state.assembly === 'agents',
    languages,
    members,
    cap,
    joinRule,
    online: Math.max(0, Math.min(members, countedOnline)),
    ...(joinRule === 'knock' && options.knock !== undefined ? { knock: { ...options.knock } } : {}),
  };
}

/**
 * How many human members are connected right now. Agents, guests and unclaimed invites never
 * count, so an agent that stays awake does not keep a group listed (ADR 0072 §2).
 */
export function onlineHumanCount(
  state: Pick<SessionState, 'roster'>,
  present: (peer: string) => boolean,
): number {
  return state.roster.filter(
    (member) =>
      member.agent !== true &&
      member.invited !== true &&
      member.kind !== 'guest' &&
      member.guest === undefined &&
      present(member.peer),
  ).length;
}
