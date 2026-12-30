/**
 * Who was there when a decision was recorded (ADR 0081): who agreed, whose silence counted under
 * the room's lazy-consent rule, who had left, and who was in the room without a say.
 */
import { isConsentEligible, type ConsentCardState } from './consent.js';
import type { DecisionPresence, SessionState } from './model.js';

/** The presence snapshot for one agreed proposal, by display name; empty lists are left out. */
export function decisionPresenceOf(
  state: SessionState,
  card: Pick<ConsentCardState, 'agree' | 'lazyConsent'>,
): DecisionPresence {
  const nameOf = (peer: string): string =>
    state.roster.find((member) => member.peer === peer)?.name ?? peer;
  // Someone who left and came back (same peer or same seat) is here, not gone.
  const here = new Set(
    state.roster.flatMap((member) =>
      member.seat !== undefined ? [member.peer, member.seat] : [member.peer],
    ),
  );
  const since = state.entryStartedAt ?? 0;
  const left: string[] = [];
  for (const departure of state.departures ?? []) {
    if (departure.at < since) continue;
    const who = departure.seat ?? departure.peer;
    if (here.has(departure.peer) || here.has(who)) continue;
    here.add(who);
    left.push(departure.name);
  }
  const notDeciding = state.roster
    .filter((member) => member.guest === undefined && !isConsentEligible(state, member))
    .map((member) => member.name);
  const silent = card.lazyConsent.map(nameOf);
  return {
    agreed: card.agree.map(nameOf),
    ...(silent.length > 0 ? { silent } : {}),
    ...(left.length > 0 ? { left } : {}),
    ...(notDeciding.length > 0 ? { notDeciding } : {}),
  };
}

/** The snapshot as one line a reader sees ("Agreed: Ada, Bo · Left before the decision: Dee"). */
export function presenceLine(presence: DecisionPresence): string {
  const parts = [`Agreed: ${presence.agreed.join(', ') || 'nobody'}`];
  if (presence.silent !== undefined) {
    parts.push(`Silent under the lazy-consent rule: ${presence.silent.join(', ')}`);
  }
  if (presence.left !== undefined)
    parts.push(`Left before the decision: ${presence.left.join(', ')}`);
  if (presence.notDeciding !== undefined) {
    parts.push(`In the room without a say: ${presence.notDeciding.join(', ')}`);
  }
  return parts.join(' · ');
}
