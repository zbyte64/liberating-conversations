import type { FlowView } from '@libcon/agent-peer';

/**
 * The permitted harvest of a 15% session (Phase 7).
 *
 * The structure's social contract is that people share what they are willing to share: the
 * author marks a line "I am willing to share this", and the room's harvest shows those lines
 * and nothing else. The engine only stores tag strings, so the filter lives here — one pure
 * function, so the rule that decides what the room reads is unit-tested rather than buried in
 * a template.
 */

/** One entry of the harvest: the line, who wrote it, and where it was written. */
export interface PermittedEntry {
  readonly stepId: string;
  readonly owner: string;
  readonly ownerName: string;
  readonly text: string;
}

/** The flag an author sets to say a line may be shown to the room. */
export const SHARE_FLAG = 'share';

/**
 * The entries of `artifactId` that their own author flagged with {@link SHARE_FLAG}.
 *
 * A flag is keyed by (step, artifact, owner, entry), and so is a rung's entry, so an entry is
 * shared exactly when its own row carries the flag — a name-mentioned line, a line a
 * facilitator flagged, or a flag on a different step never counts.
 */
export function permittedEntries(
  rungs: FlowView['priorRungs'],
  entryTags: FlowView['entryTags'],
  artifactId: string | undefined,
): PermittedEntry[] {
  if (artifactId === undefined) return [];
  const shared = new Set(
    entryTags
      .filter((entry) => entry.tags.includes(SHARE_FLAG))
      .map(
        (entry) =>
          `${entry.stepId}\u0000${entry.artifactId}\u0000${entry.owner}\u0000${entry.entry}`,
      ),
  );
  return rungs
    .filter((rung) => rung.artifactId === artifactId)
    .flatMap((rung) =>
      rung.entries
        .filter((entry) =>
          shared.has(
            `${rung.stepId}\u0000${rung.artifactId}\u0000${entry.owner}\u0000${entry.text}`,
          ),
        )
        .map((entry) => ({
          stepId: rung.stepId,
          owner: entry.owner,
          ownerName: entry.ownerName,
          text: entry.text,
        })),
    );
}

/** The flags on one of this person's entries, from the structure's entry flags. */
export function flagsOf(
  entryTags: FlowView['entryTags'],
  artifactId: string | undefined,
  owner: string,
  entry: string,
): readonly string[] {
  const row = entryTags.find(
    (candidate) =>
      candidate.artifactId === artifactId && candidate.owner === owner && candidate.entry === entry,
  );
  return row?.tags ?? [];
}
