/**
 * The facilitator console's release controls, derived from session state alone (never from a
 * click remembered in the browser): a release button reads its held count, is disabled at 0,
 * and the "on the wall" status appears only when released cards really exist.
 */
import type { FlowView } from '@libcon/agent-peer';

export interface ReleaseViewState {
  readonly artifactId: string;
  readonly count: number;
  readonly label: string;
  readonly disabled: boolean;
  /** "Ideas are on the wall" once released cards exist in the view; null before any. */
  readonly status: string | null;
  readonly hasReleased: boolean;
}

/** An artifact label in the third person: "My takeaways" / "Our idea" -> "takeaways"/"idea". */
export function thirdPersonNoun(label: string): string {
  const stripped = label.replace(/^(My|Our)\s+/i, '');
  return stripped === '' ? label : `${stripped[0]?.toLowerCase() ?? ''}${stripped.slice(1)}`;
}

function plural(noun: string, count: number): string {
  if (count === 1 || noun.endsWith('s')) return noun;
  return `${noun}s`;
}

/** The button's label at the current held count: "Release 2 ideas", or the empty-wall text. */
export function releaseLabel(view: FlowView, artifactId: string): string {
  const count = view.heldCounts?.[artifactId] ?? 0;
  if (count === 0) return 'No ideas held yet';
  const raw =
    view.artifacts.find((artifact) => artifact.artifactId === artifactId)?.label ??
    view.scores.find((score) => score.artifactId === artifactId)?.label;
  const noun = plural(raw === undefined ? artifactId : thirdPersonNoun(raw), count);
  return `Release ${count} ${noun}`;
}

/** Whether a value of the artifact carries released content (not an empty placeholder). */
function hasContent(value: FlowView['artifacts'][number]): boolean {
  if (value.kind === 'list') return value.entries.length > 0;
  const text = value.text.trim();
  if (text === '') return false;
  if (text === '[]' || text === '{}') return false;
  return true;
}

/** Everything the console needs to draw one held artifact's release state. */
export function releaseState(view: FlowView, artifactId: string): ReleaseViewState {
  const count = view.heldCounts?.[artifactId] ?? 0;
  const hasReleased =
    view.artifacts.some(
      (artifact) =>
        artifact.artifactId === artifactId && artifact.held !== true && hasContent(artifact),
    ) || view.scores.some((score) => score.artifactId === artifactId && score.revealed);
  return {
    artifactId,
    count,
    label: releaseLabel(view, artifactId),
    disabled: count === 0,
    status: hasReleased ? 'Ideas are on the wall' : null,
    hasReleased,
  };
}
