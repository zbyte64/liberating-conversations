import type { ArtifactView } from '@libcon/agent-peer';
import {
  readCardSource,
  SOURCE_REQUIRED_DETAIL,
  type CardSource,
  type Charter,
  type RoomRule,
} from '@libcon/engine';
import { charterSchema, roomRuleSchema } from '@libcon/structures';

/** A card's source as its composer edits it (ADR 0074 §1): the link and citation fields. */
export interface SourceDraft {
  readonly url: string;
  readonly cite: string;
}

/** No source typed yet. */
export const EMPTY_SOURCE_DRAFT: SourceDraft = { url: '', cite: '' };

/** The source fields prefilled from a stored card's source. */
export function sourceDraftOf(source: CardSource | undefined): SourceDraft {
  return { url: source?.url ?? '', cite: source?.cite ?? '' };
}

/** The raw source the fields name, or undefined when both are empty. */
function draftSourceOf(draft: SourceDraft): CardSource | undefined {
  const url = draft.url.trim();
  const cite = draft.cite.trim();
  if (url === '' && cite === '') return undefined;
  return {
    ...(url !== '' ? { url } : {}),
    ...(cite !== '' ? { cite } : {}),
  };
}

/**
 * Validate the source fields with the engine's own rules (https only, no credentials, the
 * length caps), so early feedback matches the host. Empty is fine unless the board requires a
 * source; the host stays authoritative.
 */
export function readSourceDraft(
  draft: SourceDraft | undefined,
  options: { readonly required: boolean },
):
  | { readonly ok: true; readonly source: CardSource | undefined }
  | { readonly ok: false; readonly detail: string } {
  const raw = draftSourceOf(draft ?? EMPTY_SOURCE_DRAFT);
  if (raw === undefined) {
    return options.required
      ? { ok: false, detail: SOURCE_REQUIRED_DETAIL }
      : { ok: true, source: undefined };
  }
  const read = readCardSource(raw);
  return read.ok ? { ok: true, source: read.value } : read;
}

/** The live validation detail of a non-empty source draft, or null while it is empty/valid. */
export function sourceDraftIssue(draft: SourceDraft | undefined): string | null {
  const raw = draftSourceOf(draft ?? EMPTY_SOURCE_DRAFT);
  if (raw === undefined) return null;
  const read = readCardSource(raw);
  return read.ok ? null : read.detail;
}

/** True when the fields differ from the stored source (after trimming and validation). */
export function sourceDraftChanged(draft: SourceDraft, source: CardSource | undefined): boolean {
  const next = draftSourceOf(draft);
  const stored = source === undefined ? undefined : readCardSource(source);
  const value = stored !== undefined && stored.ok ? stored.value : undefined;
  return (value?.url ?? '') !== (next?.url ?? '') || (value?.cite ?? '') !== (next?.cite ?? '');
}

/** The source a new card posts: absent when the artifact declares no sources or the fields are empty. */
export function sourceAddOptions(
  artifact: Pick<ArtifactView, 'sources'>,
  draft: SourceDraft | undefined,
):
  | { readonly ok: true; readonly source?: CardSource }
  | { readonly ok: false; readonly detail: string } {
  if (artifact.sources === undefined) return { ok: true };
  const read = readSourceDraft(draft, { required: artifact.sources === 'required' });
  if (!read.ok) return read;
  return read.source === undefined ? { ok: true } : { ok: true, source: read.source };
}

/** What an edit sends for the source: unchanged (omit), a new source, or null to clear it. */
export function sourceEditOptions(
  artifact: Pick<ArtifactView, 'sources'>,
  draft: SourceDraft | undefined,
  existing: CardSource | undefined,
):
  | { readonly ok: true; readonly changed: boolean; readonly source?: CardSource | null }
  | { readonly ok: false; readonly detail: string } {
  if (artifact.sources === undefined) return { ok: true, changed: false };
  const current = draft ?? EMPTY_SOURCE_DRAFT;
  const read = readSourceDraft(current, { required: artifact.sources === 'required' });
  if (!read.ok) return read;
  if (!sourceDraftChanged(current, existing)) return { ok: true, changed: false };
  return read.source === undefined
    ? { ok: true, changed: true, source: null }
    : { ok: true, changed: true, source: read.source };
}

/** The draft state a step's composer holds, keyed by step identity so a new step starts clean. */
export interface ComposerDraftState {
  /** `structureIndex:stepId:round`: a change clears every draft. */
  stepKey: string;
  drafts: Record<string, string>;
  dueDrafts: Record<string, string>;
  chosenSlots: Record<string, string>;
  /** Source fields per draft key (ADR 0074 §1), for notes artifacts that declare `sources`. */
  sourceDrafts: Record<string, SourceDraft>;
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
  return { stepKey, drafts: {}, dueDrafts: {}, chosenSlots: {}, sourceDrafts: {} };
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

/**
 * True when a card is this person's own editable many-card note: its face text is the edit
 * button and its strip carries the × tear control (`OwnCardEditor`).
 */
export function canEditOwnCard(
  card: Pick<ArtifactView, 'kind' | 'multiple' | 'owner' | 'noteId' | 'text' | 'readOnly'>,
  ownPeerId: string,
): boolean {
  return (
    card.kind === 'notes' &&
    card.multiple === true &&
    card.owner === ownPeerId &&
    card.noteId !== undefined &&
    card.text.trim() !== '' &&
    card.readOnly !== true
  );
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
}

/** Optional proposal metadata shown under a proposal composer (ADR 0049). */
export interface ProposalExtras {
  readonly driver: string;
  /** Who follows the proposal up, or `none yet` (ADR 0079); empty when not written. */
  readonly followUp: string;
  readonly review: string;
  readonly rule: boolean;
  /** A room rule being drafted on this proposal card (ADR 0063 §2), or null. */
  readonly roomRule: RoomRule | null;
  /** A charter field being drafted on this proposal card (ADR 0071 §1), or null. */
  readonly charter?: Charter | null;
}

/** No proposal extras selected yet. */
export const EMPTY_PROPOSAL_EXTRAS: ProposalExtras = {
  driver: '',
  followUp: '',
  review: '',
  rule: false,
  roomRule: null,
  charter: null,
};

/** The metadata an existing proposal card already carries, for editing. */
export function proposalExtrasOf(
  card:
    | Pick<ArtifactView, 'driver' | 'followUp' | 'review' | 'rule' | 'roomRule' | 'charter'>
    | undefined,
): ProposalExtras {
  return {
    driver: card?.driver ?? '',
    followUp: card?.followUp ?? '',
    review: card?.review ?? '',
    rule: card?.rule === 'lazy-consent',
    roomRule: card?.roomRule ?? null,
    charter: card?.charter ?? null,
  };
}

/** The valid room rule a draft extra carries, or null when it is absent or incomplete. */
export function validRoomRuleOf(extras: ProposalExtras | undefined): RoomRule | null {
  const rule = extras?.roomRule ?? null;
  if (rule === null) return null;
  return roomRuleSchema.safeParse(rule).success ? rule : null;
}

/** The valid charter field a draft extra carries, or null when absent or incomplete. */
export function validCharterOf(extras: ProposalExtras | undefined): Charter | null {
  const charter = extras?.charter ?? null;
  if (charter === null) return null;
  return charterSchema.safeParse(charter).success ? charter : null;
}

/** True when a notes artifact declares any proposal metadata field (ADR 0049, ADR 0063). */
export function proposalHasExtras(
  artifact: Pick<
    ArtifactView,
    | 'kind'
    | 'driverLine'
    | 'followUpLine'
    | 'reviewable'
    | 'rules'
    | 'roomRules'
    | 'charterProposals'
  >,
): boolean {
  return (
    artifact.kind === 'notes' &&
    (artifact.driverLine === true ||
      artifact.followUpLine !== undefined ||
      artifact.reviewable === true ||
      (artifact.rules ?? []).includes('lazy-consent') ||
      artifact.roomRules === true ||
      artifact.charterProposals === true)
  );
}

/** Options for posting a new proposal: only declared fields, and only non-empty values. */
export function proposalAddOptions(
  artifact: Pick<
    ArtifactView,
    'driverLine' | 'followUpLine' | 'reviewable' | 'rules' | 'roomRules' | 'charterProposals'
  >,
  extras: ProposalExtras | undefined,
): {
  readonly driver?: string;
  readonly followUp?: string;
  readonly review?: string;
  readonly rule?: 'lazy-consent';
  readonly roomRule?: RoomRule;
  readonly charter?: Charter;
} {
  const driver = (extras?.driver ?? '').trim();
  const followUp = (extras?.followUp ?? '').trim();
  const review = (extras?.review ?? '').trim();
  const roomRule = validRoomRuleOf(extras);
  const charter = validCharterOf(extras);
  return {
    ...(artifact.driverLine === true && driver !== '' ? { driver } : {}),
    ...(artifact.followUpLine !== undefined && followUp !== '' ? { followUp } : {}),
    ...(artifact.reviewable === true && review !== '' ? { review } : {}),
    ...((artifact.rules ?? []).includes('lazy-consent') && extras?.rule === true
      ? { rule: 'lazy-consent' as const }
      : {}),
    ...(artifact.roomRules === true && roomRule !== null ? { roomRule } : {}),
    ...(artifact.charterProposals === true && charter !== null ? { charter } : {}),
  };
}

/** Options for editing a proposal: declared fields are sent, null clears an emptied value. */
export function proposalEditOptions(
  artifact: Pick<
    ArtifactView,
    'driverLine' | 'followUpLine' | 'reviewable' | 'rules' | 'roomRules' | 'charterProposals'
  >,
  extras: ProposalExtras | undefined,
): {
  readonly driver?: string | null;
  readonly followUp?: string | null;
  readonly review?: string | null;
  readonly rule?: 'lazy-consent' | null;
  readonly roomRule?: RoomRule | null;
  readonly charter?: Charter | null;
} {
  const driver = (extras?.driver ?? '').trim();
  const followUp = (extras?.followUp ?? '').trim();
  const review = (extras?.review ?? '').trim();
  const allowsRule = (artifact.rules ?? []).includes('lazy-consent');
  const roomRule = validRoomRuleOf(extras);
  const charter = validCharterOf(extras);
  return {
    ...(artifact.driverLine === true ? { driver: driver === '' ? null : driver } : {}),
    ...(artifact.followUpLine !== undefined ? { followUp: followUp === '' ? null : followUp } : {}),
    ...(artifact.reviewable === true ? { review: review === '' ? null : review } : {}),
    ...(allowsRule ? { rule: extras?.rule === true ? ('lazy-consent' as const) : null } : {}),
    ...(artifact.roomRules === true ? { roomRule } : {}),
    ...(artifact.charterProposals === true ? { charter } : {}),
  };
}

/** The card rule for one notes artifact in the running step. */
export function composerCardsFor(
  artifacts: readonly ArtifactView[],
  artifact: ArtifactView,
  ownPeerId: string,
  slotId: string | undefined,
): ComposerCards {
  if (isManyCards(artifact)) return { multiple: true };
  const born = ownCardsOf(artifacts, artifact, ownPeerId, slotId).filter(bornInStep);
  return {
    multiple: false,
    ...(born.length === 1 ? { editable: born[0] } : {}),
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

/** What a step composer may do for one artifact: hide it, disable it, or let the person write. */
export interface ComposerWriterState {
  readonly disabled: boolean;
  readonly hide: boolean;
  readonly label?: string;
}

/**
 * Who may write one artifact, matching the engine's writer gate (ADR 0050). A role-scoped
 * artifact stays visible with a disabled composer and says how to take the seat.
 */
export function composerWriterState(input: {
  readonly artifact: Pick<ArtifactView, 'readOnly' | 'writer'>;
  readonly ownPeerId: string;
  readonly roleHolders: readonly string[];
  readonly canFacilitate: boolean;
  readonly nameOf: (peer: string) => string;
  readonly openSeat: boolean;
}): ComposerWriterState {
  const { artifact } = input;
  if (artifact.readOnly === true) {
    return { disabled: true, hide: true, label: 'Read-only in this step.' };
  }
  if (artifact.writer === 'facilitator' && !input.canFacilitate) {
    return { disabled: true, hide: true, label: 'Only the facilitator writes this.' };
  }
  if (artifact.writer !== 'role' || input.roleHolders.includes(input.ownPeerId)) {
    return { disabled: false, hide: false };
  }
  if (input.openSeat) {
    return {
      disabled: true,
      hide: false,
      label: 'Only the person in the seat writes here — take the seat to write',
    };
  }
  const holders = input.roleHolders.map((peer) => input.nameOf(peer)).join(', ');
  return {
    disabled: true,
    hide: false,
    label: holders === '' ? 'Only the role holder writes this.' : `Only ${holders} writes this.`,
  };
}
