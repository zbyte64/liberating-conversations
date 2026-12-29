/**
 * The four need flags (ADR 0064 §2), worded as what the flagger needs rather than what the
 * author is. Views never name flaggers and never show a count before the threshold.
 */
import type { FlagNeed } from '@libcon/engine';

export interface FlagNeedOption {
  readonly need: FlagNeed;
  /** What the flagger needs, in the first person. */
  readonly label: string;
  /** The short wording the author sees when the card is withheld. */
  readonly withheldWord: string;
}

export const FLAG_NEED_OPTIONS: readonly FlagNeedOption[] = [
  { need: 'safety', label: 'I need safety', withheldWord: 'safety' },
  { need: 'respect', label: 'I need respect', withheldWord: 'respect' },
  { need: 'on-topic', label: 'I need us to stay on topic', withheldWord: 'on-topic' },
  { need: 'privacy', label: 'I need privacy', withheldWord: 'privacy' },
];

/** The first-person label for one need. */
export function flagNeedLabel(need: FlagNeed): string {
  return FLAG_NEED_OPTIONS.find((option) => option.need === need)?.label ?? need;
}
