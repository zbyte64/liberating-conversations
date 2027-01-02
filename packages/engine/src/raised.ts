/**
 * What was raised against a proposal before it was agreed (ADR 0081 §4): who said not yet or
 * objected, why, and whether the words changed after. The record of a decision keeps it, because
 * "agreed by everyone" alone hides that it took a second pass and what that pass was about.
 */
import type { ConsentCardState } from './consent.js';
import type { DecisionRaised, SessionState } from './model.js';

/** The snapshot for one agreed proposal, by display name; undefined when nobody raised anything. */
export function decisionRaisedOf(
  state: SessionState,
  card: Pick<ConsentCardState, 'raised' | 'version'>,
): DecisionRaised | undefined {
  const first = card.raised[0];
  if (first === undefined) return undefined;
  const nameOf = (peer: string): string =>
    state.roster.find((member) => member.peer === peer)?.name ?? peer;
  return {
    by: card.raised.map(({ peer, option, reason }) => ({
      name: nameOf(peer),
      option,
      ...(reason !== undefined ? { reason } : {}),
    })),
    changed: card.version > first.version,
  };
}

/** What one person raised, as words: `Bo said not yet: “Who keeps it?”`. */
export function raisedEntryText(entry: DecisionRaised['by'][number]): string {
  const said = `${entry.name} ${entry.option === 'object' ? 'objected' : 'said not yet'}`;
  return entry.reason === undefined ? said : `${said}: “${entry.reason}”`;
}

/** What came of it: whether the proposal's own words changed before everyone agreed. */
export function raisedOutcomeText(raised: DecisionRaised): string {
  return raised.changed
    ? 'The proposal was changed, then agreed.'
    : 'It was then agreed in the same words.';
}

/** The snapshot as one line a reader sees. */
export function raisedLine(raised: DecisionRaised): string {
  return `Raised before it was agreed: ${raised.by.map(raisedEntryText).join('; ')}. ${raisedOutcomeText(raised)}`;
}
