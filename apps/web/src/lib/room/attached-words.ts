import type { ArtifactView } from '@libcon/agent-peer';
import { revealOpenPhrase } from '#lib/surfaces/sealed';

/** What a group of hung cards says in place of cards, and whether its count can be told. */
export interface AttachedWords {
  /** The line of a group with no cards to show. */
  readonly empty: string;
  /**
   * True while other people's cards are kept back: a count of the cards on screen would read as
   * a count of the cards written.
   */
  readonly partial: boolean;
}

/** One hung card in the declaration's own word: "First tests" holds a "first test". */
export function attachedNoun(artifact: ArtifactView | undefined): string {
  const raw = (artifact?.declarationLabel ?? artifact?.label ?? 'note').trim().toLowerCase();
  return raw.endsWith('s') && !raw.endsWith('ss') ? raw.slice(0, -1) : raw;
}

/**
 * The words of a group that holds no cards: nobody has written one yet, others' cards are still
 * kept back, or the writing is over and this group got none.
 */
export function attachedWords(artifact: ArtifactView | undefined): AttachedWords {
  const noun = attachedNoun(artifact);
  if (artifact?.readOnly === true) return { empty: `Nobody wrote a ${noun} here.`, partial: false };
  if (artifact?.reveal !== undefined && artifact.reveal !== 'never') {
    return {
      empty: `What others write here opens ${revealOpenPhrase(artifact.reveal)}.`,
      partial: true,
    };
  }
  return { empty: `No ${noun}s here yet.`, partial: false };
}
