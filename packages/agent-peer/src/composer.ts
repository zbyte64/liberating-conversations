import type { ArtifactView } from './view/types.js';

/**
 * The cards an `attachTo` notes artifact can hang on in the running step: the live cards of
 * the target artifact, in their existing order, each once. Empty while the target has nothing
 * to hang on (or for an artifact that does not attach).
 */
export function attachTargetsOf(
  artifacts: readonly ArtifactView[],
  artifact: Pick<ArtifactView, 'attachTo'>,
): ArtifactView[] {
  if (artifact.attachTo === undefined) return [];
  const seen = new Set<string>();
  const targets: ArtifactView[] = [];
  for (const candidate of artifacts) {
    if (candidate.artifactId !== artifact.attachTo) continue;
    if (candidate.kind !== 'notes' && candidate.kind !== 'links') continue;
    if (candidate.noteId === undefined || candidate.text.trim() === '') continue;
    if (candidate.attachedTo !== undefined) continue;
    if (seen.has(candidate.noteId)) continue;
    seen.add(candidate.noteId);
    targets.push(candidate);
  }
  return targets;
}

/**
 * The placeholder for a step composer's writing field. A commitment names the artifact's own
 * label ("My challenge…", never a hard-coded "My next step"), as the step declares it: the value
 * at hand may be another member's, whose label has lost its "My". On a coarse pointer or the
 * column view `bare` drops the Enter suffix, which phones never use and which wraps.
 */
export function composerPlaceholder(
  artifact: Pick<ArtifactView, 'kind' | 'label'> & Partial<Pick<ArtifactView, 'declarationLabel'>>,
  options: {
    readonly buildCard?: boolean;
    readonly multiple?: boolean;
    readonly bare?: boolean;
  } = {},
): string {
  const add = options.buildCard !== true && (artifact.kind === 'list' || options.multiple === true);
  const suffix = options.bare === true ? '' : add ? ' Enter to add' : ' Enter to save';
  if (options.buildCard === true) return `Build on the card above…${suffix}`;
  if (artifact.kind === 'list') return `Add to the list…${suffix}`;
  if (artifact.kind === 'commitment') {
    const label = (artifact.declarationLabel ?? artifact.label).trim();
    return `${label !== '' ? label : 'My next step'}…${suffix}`;
  }
  return options.multiple === true ? `Add a card…${suffix}` : `Write it…${suffix}`;
}
