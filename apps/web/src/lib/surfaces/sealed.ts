import type { SealedView } from '@libcon/agent-peer';

/**
 * The line a held ballot shows while its tallies are hidden (ADR 0035 §3): how many people cast
 * something, never what they cast, and when the values open.
 */
export function sealedSentence(entry: Pick<SealedView, 'cast' | 'reveal'>): string {
  const count = `${entry.cast} ${entry.cast === 1 ? 'has' : 'have'} voted`;
  return entry.reveal === 'step-end'
    ? `${count} · opens when this step ends`
    : `${count} · opens when the facilitator releases it`;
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
