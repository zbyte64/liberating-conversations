import type { SealedView } from '@libcon/agent-peer';

/** When a held ballot's values open, as a phrase that follows "open" or "opens". */
export function revealOpenPhrase(
  reveal: SealedView['reveal'] | 'gate' | undefined,
  pronoun: 'it' | 'them' = 'it',
): string {
  if (reveal === 'release') return `when the facilitator releases ${pronoun}`;
  if (reveal === 'gate') return 'when the gate closes';
  return 'when this step ends';
}

/**
 * The line a held ballot shows while its tallies are hidden (ADR 0035 §3): how many people cast
 * something, never what they cast, and when the values open.
 */
export function sealedSentence(
  entry: {
    readonly cast: number;
    readonly reveal: SealedView['reveal'] | 'gate';
  },
  did: 'voted' | 'answered' = 'voted',
): string {
  // No noun: it holds for people and for the agents of an assembly, beside either word.
  const count =
    entry.cast === 0
      ? `Nobody has ${did} yet`
      : `${entry.cast} ${entry.cast === 1 ? 'has' : 'have'} ${did}`;
  return `${count} · opens ${revealOpenPhrase(entry.reveal)}`;
}

/** The sealed status of one artifact id, when it is still held. */
export function sealedOf(
  sealed: readonly SealedView[],
  artifactId: string | undefined,
): SealedView | undefined {
  if (artifactId === undefined) return undefined;
  return sealed.find((entry) => entry.artifactId === artifactId);
}

/** The first points of a sealed voter count, for compact controls. */
export function sealedCount(sealed: readonly SealedView[], artifactId: string | undefined): number {
  return sealedOf(sealed, artifactId)?.cast ?? 0;
}
