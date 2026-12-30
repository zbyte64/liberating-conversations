import { attachTargetsOf, type ArtifactView, type FlowView } from '@libcon/agent-peer';

import {
  composerCardsFor,
  EMPTY_PROPOSAL_EXTRAS,
  proposalExtrasOf,
  sourceDraftOf,
  validCharterOf,
  validRoomRuleOf,
  type ComposerCards,
  type ComposerWriterState,
  type ProposalExtras,
  type SourceDraft,
} from '#lib/room/composer';

/** The facts a running step gives the composer for deriving artifact behaviour. */
export interface ComposerStepContext {
  readonly artifacts: readonly ArtifactView[];
  readonly ownPeerId: string;
  readonly routing: FlowView['routing'] | undefined;
  readonly myCard: FlowView['myCard'] | undefined;
}

/** The routed card a build composer hangs on: undefined outside a build, null with no card. */
export interface ComposerBuildCard {
  readonly noteId: string;
  readonly text: string;
}

export type WriterLookup = (artifact: ArtifactView) => ComposerWriterState;

const WRITABLE: Record<string, true> = { notes: true, commitment: true, list: true };

/**
 * Each declared artifact that takes words, once, in declaration order. An `attachTo` notes
 * artifact composes in an ordinary step (hanging each idea on a dimension or question); in a
 * build round only the build hanging on the routed card composes.
 */
export function declaredArtifacts(
  artifacts: readonly ArtifactView[],
  routing: FlowView['routing'] | undefined,
  excludeArtifacts: readonly string[],
): ArtifactView[] {
  return artifacts.filter(
    (artifact, index) =>
      WRITABLE[artifact.kind] === true &&
      !(
        routing?.action === 'build' &&
        artifact.kind === 'notes' &&
        artifact.attachTo !== undefined &&
        artifact.attachTo !== routing.of
      ) &&
      !(routing?.action === 'build' && artifact.artifactId === routing.of) &&
      !excludeArtifacts.includes(artifact.artifactId) &&
      artifacts.findIndex((candidate) => candidate.artifactId === artifact.artifactId) === index,
  );
}

/** The artifacts this person may write (read-only and facilitator-only ones render nothing). */
export function declaredOf(
  declaredAll: readonly ArtifactView[],
  writerOf: WriterLookup,
): ArtifactView[] {
  return declaredAll.filter((artifact) => !writerOf(artifact).hide);
}

/** Hidden artifacts that have something to say beyond "read-only" (the board already says that). */
export function hiddenLabelsOf(
  declaredAll: readonly ArtifactView[],
  writerOf: WriterLookup,
): string[] {
  return declaredAll.flatMap((artifact) => {
    if (artifact.readOnly === true) return [];
    const writer = writerOf(artifact);
    return writer.hide && writer.label !== undefined ? [writer.label] : [];
  });
}

/**
 * The one artifact this composer writes: the chosen one while it is writable in this step,
 * else the first one this person may write, so a step with Topic and Clarifying question has
 * one composed field with a segmented choice instead of two stacked composers.
 */
export function activeArtifactOf(
  declared: readonly ArtifactView[],
  chosenArtifact: string | null,
  writerOf: WriterLookup,
): ArtifactView | undefined {
  if (declared.length === 0) return undefined;
  const chosen = declared.find((artifact) => artifact.artifactId === chosenArtifact);
  if (chosen !== undefined) return chosen;
  return declared.find((artifact) => !writerOf(artifact).disabled) ?? declared[0];
}

/** The selected slot of a slotted notes artifact, or undefined for any other artifact. */
export function slotIdOf(
  artifact: ArtifactView,
  chosenSlots: Readonly<Record<string, string>>,
): string | undefined {
  if (artifact.kind !== 'notes' || artifact.slots === undefined || artifact.slots.length === 0) {
    return undefined;
  }
  return chosenSlots[artifact.artifactId] ?? artifact.slots[0]?.id;
}

/** The draft key: one draft per artifact, or per slot when the artifact is slotted. */
export function draftKeyOf(artifact: ArtifactView, slotId: string | undefined): string {
  return `${artifact.artifactId}\u0000${slotId ?? ''}`;
}

/** The starter text shown before the cursor and stored at the front of the full sentence. */
export function prefixOf(artifact: ArtifactView, slotId: string | undefined): string {
  if (artifact.prefix === undefined && (artifact.slots === undefined || slotId === undefined)) {
    return '';
  }
  const slot = artifact.slots?.find((candidate) => candidate.id === slotId);
  return `${artifact.prefix ?? ''}${slot?.prefix ?? ''}`;
}

/** What the field holds when an existing saved sentence already starts with the prefix. */
export function tailOf(text: string, prefix: string): string {
  return prefix !== '' && text.startsWith(prefix) ? text.slice(prefix.length) : text;
}

/** The full sentence stored for what is currently typed, prefix included once. */
export function fullNoteText(raw: string, prefix: string): string {
  const trimmed = raw.trim();
  if (prefix === '' || trimmed.startsWith(prefix)) return trimmed;
  return `${prefix}${trimmed}`;
}

/** The full sentence stored for what is currently in a slot's draft field. */
export function fullTextOf(
  artifact: ArtifactView,
  raw: string,
  slotId: string | undefined,
): string {
  return fullNoteText(raw, prefixOf(artifact, slotId));
}

/** This person's own answer to a participant-scoped commitment, if any. */
export function myCommitmentOf(
  artifacts: readonly ArtifactView[],
  artifact: ArtifactView,
  ownPeerId: string,
): ArtifactView | undefined {
  if (artifact.scope !== 'participant') return undefined;
  return artifacts.findLast(
    (candidate) =>
      candidate.artifactId === artifact.artifactId &&
      candidate.owner === ownPeerId &&
      candidate.text !== '',
  );
}

/**
 * The routed card a build artifact's composer hangs on: undefined for an ordinary artifact,
 * null when this person was handed no card (fewer cards than writers this round).
 */
export function buildCardOf(
  context: Pick<ComposerStepContext, 'routing' | 'myCard'>,
  artifact: ArtifactView,
): ComposerBuildCard | null | undefined {
  const { routing, myCard } = context;
  if (
    routing?.action !== 'build' ||
    artifact.kind !== 'notes' ||
    artifact.attachTo !== routing.of
  ) {
    return undefined;
  }
  return myCard ?? null;
}

/**
 * The build this person wrote in this round, hanging on the card handed to them. A build
 * carried in from an earlier round keeps that round's card and is never edited here.
 */
export function roundBuildOf(
  artifacts: readonly ArtifactView[],
  artifact: ArtifactView,
  ownPeerId: string,
  buildCard: ComposerBuildCard | null,
): ArtifactView | undefined {
  if (buildCard === null) return undefined;
  return artifacts.findLast(
    (candidate) =>
      candidate.artifactId === artifact.artifactId &&
      candidate.owner === ownPeerId &&
      candidate.kind === 'notes' &&
      candidate.text !== '' &&
      candidate.attachedTo === buildCard.noteId &&
      (candidate.bornStepId ?? candidate.stepId) === candidate.stepId,
  );
}

/**
 * The one card this composer edits in place, following the selected slice of the artifact:
 * a build round's own build (born in this round, hanging on the handed card), or a single
 * answer born in this step. A carried card is never edited here.
 */
export function editableOf(
  context: ComposerStepContext,
  artifact: ArtifactView,
  slotId: string | undefined,
): ArtifactView | undefined {
  const buildCard = buildCardOf(context, artifact);
  if (buildCard !== undefined) {
    return roundBuildOf(context.artifacts, artifact, context.ownPeerId, buildCard);
  }
  return composerCardsFor(context.artifacts, artifact, context.ownPeerId, slotId).editable;
}

/** The card rule for one notes artifact in the running step. */
export function ruleOf(
  context: ComposerStepContext,
  artifact: ArtifactView,
  slotId: string | undefined,
): ComposerCards {
  return composerCardsFor(context.artifacts, artifact, context.ownPeerId, slotId);
}

/** The cards an `attachTo` notes artifact can hang on (empty in a routed build round). */
export function attachTargetsOfArtifact(
  context: ComposerStepContext,
  artifact: ArtifactView,
): readonly ArtifactView[] {
  if (buildCardOf(context, artifact) !== undefined) return [];
  return attachTargetsOf(context.artifacts, artifact);
}

/** The target card this artifact's next card hangs on, or undefined when none exists. */
export function attachTargetOf(
  targets: readonly ArtifactView[],
  attachChoice: Readonly<Record<string, string>>,
  artifactId: string,
): string | undefined {
  const chosen = attachChoice[artifactId];
  return targets.find((target) => target.noteId === chosen)?.noteId ?? targets[0]?.noteId;
}

/** The target card a notes save hangs on, or undefined outside `attachTo` and build rounds. */
export function attachedToOf(
  context: ComposerStepContext,
  artifact: ArtifactView,
  buildCard: ComposerBuildCard | null | undefined,
  attachChoice: Readonly<Record<string, string>>,
): string | undefined {
  if (buildCard !== undefined) return buildCard?.noteId;
  if (artifact.attachTo === undefined) return undefined;
  return attachTargetOf(
    attachTargetsOfArtifact(context, artifact),
    attachChoice,
    artifact.artifactId,
  );
}

/** True when the artifact's field may take a save in this step. */
export function canWriteOf(
  artifact: ArtifactView,
  buildCard: ComposerBuildCard | null | undefined,
  attachTarget: string | undefined,
): boolean {
  return (
    buildCard !== null &&
    (artifact.attachTo === undefined || buildCard !== undefined || attachTarget !== undefined)
  );
}

/** The proposal extras selected for one artifact, defaulting to empty. */
export function extraFor(
  extras: Readonly<Record<string, ProposalExtras | undefined>>,
  artifactId: string,
): ProposalExtras {
  return extras[artifactId] ?? EMPTY_PROPOSAL_EXTRAS;
}

/** The extras map with one field of one artifact's extras replaced. */
export function patchExtra(
  extras: Readonly<Record<string, ProposalExtras | undefined>>,
  artifactId: string,
  patch: Partial<ProposalExtras>,
): Record<string, ProposalExtras | undefined> {
  return {
    ...extras,
    [artifactId]: { ...(extras[artifactId] ?? EMPTY_PROPOSAL_EXTRAS), ...patch },
  };
}

/** The extras map with one artifact's extras cleared to their empty defaults. */
export function resetExtra(
  extras: Readonly<Record<string, ProposalExtras | undefined>>,
  artifactId: string,
): Record<string, ProposalExtras | undefined> {
  return { ...extras, [artifactId]: { ...EMPTY_PROPOSAL_EXTRAS } };
}

/** True when a note edit changes proposal metadata as well as its text. */
export function proposalMetadataChanged(
  artifact: ArtifactView,
  extra: ProposalExtras,
  editable: ArtifactView | undefined,
): boolean {
  const roomRule = artifact.roomRules === true ? validRoomRuleOf(extra) : null;
  const existingRoomRule = artifact.roomRules === true ? (editable?.roomRule ?? null) : null;
  const charter = artifact.charterProposals === true ? validCharterOf(extra) : null;
  const existingCharter = artifact.charterProposals === true ? (editable?.charter ?? null) : null;
  return (
    extra.driver.trim() !== (editable?.driver ?? '') ||
    extra.followUp.trim() !== (editable?.followUp ?? '') ||
    extra.review.trim() !== (editable?.review ?? '') ||
    (extra.rule && (artifact.rules ?? []).includes('lazy-consent')) !==
      (editable?.rule === 'lazy-consent') ||
    JSON.stringify(roomRule) !== JSON.stringify(existingRoomRule) ||
    JSON.stringify(charter) !== JSON.stringify(existingCharter)
  );
}

/** The draft text for a slot: the existing born-here card's tail, or empty. */
export function draftForSlot(
  context: ComposerStepContext,
  artifact: ArtifactView,
  slotId: string | undefined,
): string {
  const editable = editableOf(context, artifact, slotId);
  return editable === undefined ? '' : tailOf(editable.text, prefixOf(artifact, slotId));
}

export interface ComposerPrefillInput {
  readonly declared: readonly ArtifactView[];
  readonly context: ComposerStepContext;
  readonly drafts: Readonly<Record<string, string>>;
  readonly dueDrafts: Readonly<Record<string, string>>;
  readonly chosenSlots: Readonly<Record<string, string>>;
  readonly extras: Readonly<Record<string, ProposalExtras | undefined>>;
  readonly sourceDrafts?: Readonly<Record<string, SourceDraft | undefined>>;
}

export interface ComposerPrefillResult {
  readonly drafts: Record<string, string>;
  readonly dueDrafts: Record<string, string>;
  readonly extras: Record<string, ProposalExtras | undefined>;
  readonly sourceDrafts: Record<string, SourceDraft>;
  readonly changed: boolean;
}

/**
 * Prefill the drafts the step shows from this person's existing cards: an answer born here is
 * edited in place, and a commitment keeps its promise text so a date-only change works.
 */
export function prefillComposerDrafts(input: ComposerPrefillInput): ComposerPrefillResult {
  const drafts = { ...input.drafts };
  const dueDrafts = { ...input.dueDrafts };
  const sourceDrafts: Record<string, SourceDraft> = {};
  for (const [key, value] of Object.entries(input.sourceDrafts ?? {})) {
    if (value !== undefined) sourceDrafts[key] = value;
  }
  let extras = input.extras;
  let extrasCopied = false;
  let changed = false;
  const mutableExtras = (): Record<string, ProposalExtras | undefined> => {
    if (!extrasCopied) {
      extras = { ...extras };
      extrasCopied = true;
    }
    return extras as Record<string, ProposalExtras | undefined>;
  };
  for (const artifact of input.declared) {
    const slotId = slotIdOf(artifact, input.chosenSlots);
    const key = draftKeyOf(artifact, slotId);
    if (artifact.kind === 'notes') {
      if (drafts[key] !== undefined) continue;
      const editable = editableOf(input.context, artifact, slotId);
      if (editable !== undefined) {
        drafts[key] = tailOf(editable.text, prefixOf(artifact, slotId));
        changed = true;
        if (extras[artifact.artifactId] === undefined) {
          mutableExtras()[artifact.artifactId] = proposalExtrasOf(editable);
        }
        if (artifact.sources !== undefined && editable.source !== undefined) {
          sourceDrafts[key] = sourceDraftOf(editable.source);
          changed = true;
        }
      }
    } else if (artifact.kind === 'commitment') {
      const mine = myCommitmentOf(input.context.artifacts, artifact, input.context.ownPeerId);
      // The promise text is prefilled so a date-only change keeps it (ADR 0035 §11).
      if (drafts[key] === undefined && mine !== undefined) {
        drafts[key] = mine.text;
        changed = true;
      }
      if (dueDrafts[artifact.artifactId] === undefined && mine?.dueDate !== undefined) {
        dueDrafts[artifact.artifactId] = mine.dueDate;
        changed = true;
      }
    }
  }
  return { drafts, dueDrafts, extras, sourceDrafts, changed };
}

/** True when the composer's current draft matches the card it edits, or just saved. */
export function answerSavedOf(input: {
  readonly artifact: ArtifactView;
  readonly draft: string | undefined;
  readonly slotId: string | undefined;
  readonly mine: ArtifactView | undefined;
  readonly savedKey: string | null;
  readonly key: string;
}): boolean {
  const draft = input.draft ?? '';
  return (
    (input.mine !== undefined &&
      fullTextOf(input.artifact, draft, input.slotId) === input.mine.text) ||
    (input.savedKey === input.key && draft === '')
  );
}
