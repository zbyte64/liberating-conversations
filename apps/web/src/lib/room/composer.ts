import type { ArtifactView } from '@libcon/agent-peer';

/** The draft state a step's composer holds, keyed by step identity so a new step starts clean. */
export interface ComposerDraftState {
  /** `structureIndex:stepId:round`: a change clears every draft. */
  stepKey: string;
  drafts: Record<string, string>;
  dueDrafts: Record<string, string>;
  chosenSlots: Record<string, string>;
}

/** The identity of one step sitting: structure, step and round. */
export function composerStepKey(view: {
  readonly structureIndex: number;
  readonly stepId: string;
  readonly round: number;
}): string {
  return `${view.structureIndex}:${view.stepId}:${view.round}`;
}

/** A fresh, empty draft state for `stepKey` (a stale build must never be reposted). */
export function resetComposerDrafts(stepKey: string): ComposerDraftState {
  return { stepKey, drafts: {}, dueDrafts: {}, chosenSlots: {} };
}

/** Keep the drafts while the sitting is the same; clear them when it changes. */
export function refreshComposerDrafts(
  state: ComposerDraftState,
  stepKey: string,
): ComposerDraftState {
  return state.stepKey === stepKey ? state : resetComposerDrafts(stepKey);
}

/** Whether a notes artifact takes many cards per person (`multiple: true`). */
export function isManyCards(artifact: ArtifactView): boolean {
  return artifact.kind === 'notes' && artifact.multiple === true;
}

/** True when a card was born in the step it currently sits in (never a carried card). */
export function bornInStep(card: ArtifactView): boolean {
  return (card.bornStepId ?? card.stepId) === card.stepId;
}

/** This person's own cards of the artifact, for the selected slot, in write order. */
export function ownCardsOf(
  artifacts: readonly ArtifactView[],
  artifact: ArtifactView,
  ownPeerId: string,
  slotId: string | undefined,
): ArtifactView[] {
  return artifacts.filter(
    (candidate) =>
      candidate.artifactId === artifact.artifactId &&
      candidate.kind === 'notes' &&
      candidate.owner === ownPeerId &&
      candidate.text !== '' &&
      (slotId === undefined ? candidate.slot === undefined : candidate.slot === slotId),
  );
}

/** What a step's notes composer does: always add (many), or edit one born-here answer (one). */
export interface ComposerCards {
  readonly multiple: boolean;
  /**
   * The single card edited in place for a one-answer artifact: present only when exactly one
   * card was born in this step. A carried card is never edited here, and two born-here cards
   * are ambiguous, so the composer starts empty and adds.
   */
  readonly editable?: ArtifactView;
  /** The person's cards for the "Your cards" list of a many-card artifact, in write order. */
  readonly cards: readonly ArtifactView[];
}

/** The card rule for one notes artifact in the running step. */
export function composerCardsFor(
  artifacts: readonly ArtifactView[],
  artifact: ArtifactView,
  ownPeerId: string,
  slotId: string | undefined,
): ComposerCards {
  const own = ownCardsOf(artifacts, artifact, ownPeerId, slotId);
  if (isManyCards(artifact)) {
    return { multiple: true, cards: own };
  }
  const born = own.filter(bornInStep);
  return {
    multiple: false,
    ...(born.length === 1 ? { editable: born[0] } : {}),
    cards: born,
  };
}

/** What saving the composer does: append a card, or edit the one born-here answer. */
export function composerSaveTarget(
  rule: ComposerCards,
  editable: ArtifactView | undefined,
): { readonly kind: 'add' } | { readonly kind: 'edit'; readonly noteId: string } {
  if (rule.multiple) return { kind: 'add' };
  return editable?.noteId !== undefined
    ? { kind: 'edit', noteId: editable.noteId }
    : { kind: 'add' };
}

export interface CommitmentSave {
  readonly text: string;
  readonly due?: string;
}

/**
 * The commitment a save posts: the typed text, or the existing promise's text when the field
 * is blank (a date-only change); `null` when there is neither text nor a promise to keep.
 */
export function commitmentSaveOf(
  typed: string,
  dueInput: string,
  existing: ArtifactView | undefined,
): CommitmentSave | null {
  const text = typed.trim() !== '' ? typed.trim() : (existing?.text ?? '').trim();
  if (text === '') return null;
  const due = dueInput.trim();
  return { text, ...(due !== '' ? { due } : {}) };
}

/** True when the save would leave the existing promise and its date exactly as they were. */
export function commitmentUnchanged(
  existing: ArtifactView | undefined,
  save: CommitmentSave,
): boolean {
  return existing !== undefined && existing.text === save.text && existing.dueDate === save.due;
}
