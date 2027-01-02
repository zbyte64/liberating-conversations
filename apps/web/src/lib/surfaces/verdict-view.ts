/**
 * The verdict board's pure view-model (ADR 0035 §7, ADR 0049). Turns one consent `ChoiceView`
 * and the step's proposal cards into what `VerdictBoard.svelte` renders: per-card outcome,
 * version, driver/review/rule metadata, earlier tallies kept in the trail, who has not
 * answered yet (never shown as a verdict) and who was counted by the room's lazy-consent rule.
 * No DOM, so `apps/web/test/verdict-board.test.ts` pins every rule.
 */
import {
  RANGE_OF_TOLERANCE_LINE,
  verdictOf,
  type ArtifactView,
  type ChoiceCardView,
  type ChoiceOptionTally,
  type ChoiceView,
  type ConsentOutcome,
  type FlowView,
  type WithheldView,
} from '@libcon/agent-peer';
import type { CardSource } from '@libcon/engine';
import {
  RANGE_OF_TOLERANCE_VIEW,
  rangeOfToleranceFor,
  type RangeOfToleranceView,
} from './range-of-tolerance';
import { effectiveTopicMeta } from './topics';

export interface VerdictCardModel {
  readonly noteId: string;
  readonly text: string;
  readonly owner: string;
  readonly ownerName: string;
  readonly withheld?: WithheldView;
  /** Where the proposal's claim comes from (ADR 0074 §1). */
  readonly source?: CardSource;
  readonly version: number;
  /** True when version/confirmed metadata should be shown (older votes exist or resolve step). */
  readonly showVersion: boolean;
  readonly driver?: string;
  /** Who follows the proposal up, or `none yet` (ADR 0079). */
  readonly followUp?: string;
  /** Proposals their authors folded into this one (ADR 0080). */
  readonly folded?: ArtifactView['folded'];
  /** What earlier steps of the round asked and said about it. */
  readonly heard?: ArtifactView['heard'];
  readonly review?: string;
  readonly rule?: 'lazy-consent';
  /** Effective outcome/time-box line for an agenda topic card, with agenda defaults applied. */
  readonly topicMeta?: string;
  readonly confirmed: boolean;
  readonly mine: string | null;
  readonly outcome: ConsentOutcome;
  readonly label: string;
  readonly detail: string;
  readonly rework: boolean;
  readonly route?: string;
  readonly tallies: readonly ChoiceOptionTally[];
  /** Names of eligible people who have not answered (never a verdict). */
  readonly noAnswerNames: readonly string[];
  /** Names of eligible people counted as consent by the room's lazy-consent rule. */
  readonly lazyConsentNames: readonly string[];
  /** Once open: the reasons given with this version's not yet and object answers. */
  readonly reasons: readonly {
    readonly name: string;
    readonly option: 'not-yet' | 'object';
    readonly reason: string;
  }[];
  /** Earlier versions' tallies, kept in the trail (D5). */
  readonly superseded: readonly { readonly version: number; readonly summary: string }[];
}

export interface VerdictBoardModel {
  readonly ariaLabel: string;
  readonly revealed: boolean;
  readonly lazyConsentRule?: { readonly text: string; readonly by?: string };
  readonly rangeLine: string | null;
  /** The "What can I live with?" disclosure, on consent choices only. */
  readonly rangeOfTolerance: RangeOfToleranceView | null;
  readonly cards: readonly VerdictCardModel[];
}

function nameOf(
  roster: readonly { readonly peer: string; readonly name: string }[],
  peer: string,
): string {
  return roster.find((member) => member.peer === peer)?.name ?? 'Someone (removed)';
}

/** The proposal card's own metadata from the step's artifact values. */
function proposalMeta(
  artifacts: readonly ArtifactView[],
  artifactId: string | undefined,
  noteId: string,
  topicDefaults?: FlowView['topicDefaults'],
): Pick<
  VerdictCardModel,
  | 'source'
  | 'driver'
  | 'followUp'
  | 'folded'
  | 'heard'
  | 'review'
  | 'rule'
  | 'confirmed'
  | 'version'
  | 'topicMeta'
> {
  if (artifactId === undefined) return { version: 1, confirmed: false };
  const card = artifacts.find(
    (artifact) => artifact.artifactId === artifactId && artifact.noteId === noteId,
  );
  const version = card?.version ?? 1;
  const topicMeta =
    card?.topic === true
      ? effectiveTopicMeta(
          { outcome: card.outcome, timeBoxMinutes: card.timeBoxMinutes },
          topicDefaults,
        )
      : undefined;
  return {
    version,
    confirmed: (card?.confirmedVersion ?? 0) >= version,
    ...(card?.source !== undefined ? { source: card.source } : {}),
    ...(card?.driver !== undefined ? { driver: card.driver } : {}),
    ...(card?.followUp !== undefined ? { followUp: card.followUp } : {}),
    ...(card?.folded !== undefined ? { folded: card.folded } : {}),
    ...(card?.heard !== undefined ? { heard: card.heard } : {}),
    ...(card?.review !== undefined ? { review: card.review } : {}),
    ...(card?.rule !== undefined ? { rule: card.rule } : {}),
    ...(topicMeta !== undefined ? { topicMeta } : {}),
  };
}

/** One card's full verdict-board model. */
export function verdictCardModel(options: {
  readonly card: ChoiceCardView;
  readonly revealed: boolean;
  readonly reveal: 'release' | 'step-end' | 'gate';
  readonly roster: readonly { readonly peer: string; readonly name: string }[];
  readonly proposalArtifactId?: string;
  readonly artifacts: readonly ArtifactView[];
  readonly optionLabels?: (optionId: string, fallback: string) => string;
  /** The running step id, so resolve steps keep version/confirmed visible. */
  readonly stepId?: string;
  /** Agenda defaults for a topic card's effective outcome/time-box meta. */
  readonly topicDefaults?: FlowView['topicDefaults'];
  /** The room kind (ADR 0073 §6): an assembly's agreed phrase names the agents. */
  readonly assembly?: 'agents' | null;
}): VerdictCardModel {
  const { card, revealed, reveal, roster, artifacts, proposalArtifactId } = options;
  const verdict = verdictOf(
    card,
    revealed,
    reveal,
    options.assembly === 'agents' ? 'agent' : 'person',
  );
  const meta = proposalMeta(artifacts, proposalArtifactId, card.noteId, options.topicDefaults);
  const label = options.optionLabels ?? ((id: string) => id);
  const superseded = (card.superseded ?? []).map((old) => ({
    version: old.version,
    summary: old.tallies
      .filter((tally) => tally.count > 0)
      .map((tally) => `${label(tally.option, tally.label)}: ${tally.count}`)
      .join(', '),
  }));
  return {
    noteId: card.noteId,
    text: card.text,
    owner: card.owner,
    ownerName: card.ownerName,
    ...(card.withheld !== undefined ? { withheld: card.withheld } : {}),
    ...((card.source ?? meta.source) ? { source: card.source ?? meta.source } : {}),
    version: meta.version,
    showVersion: (card.superseded?.length ?? 0) > 0 || options.stepId === 'resolve',
    ...(meta.driver !== undefined ? { driver: meta.driver } : {}),
    ...(meta.followUp !== undefined ? { followUp: meta.followUp } : {}),
    ...(meta.folded !== undefined ? { folded: meta.folded } : {}),
    ...(meta.heard !== undefined ? { heard: meta.heard } : {}),
    ...(meta.review !== undefined ? { review: meta.review } : {}),
    ...(meta.rule !== undefined ? { rule: meta.rule } : {}),
    ...(meta.topicMeta !== undefined ? { topicMeta: meta.topicMeta } : {}),
    confirmed: meta.confirmed,
    mine: card.mine,
    outcome: verdict.outcome,
    label: verdict.label,
    detail: verdict.detail,
    rework: verdict.rework,
    ...(verdict.route !== undefined ? { route: verdict.route } : {}),
    tallies: card.tallies,
    noAnswerNames: revealed ? (card.noAnswer ?? []).map((peer) => nameOf(roster, peer)) : [],
    lazyConsentNames: revealed ? (card.lazyConsent ?? []).map((peer) => nameOf(roster, peer)) : [],
    reasons: revealed
      ? (card.reasons ?? []).map((entry) => ({
          name: nameOf(roster, entry.peer),
          option: entry.option,
          reason: entry.reason,
        }))
      : [],
    superseded,
  };
}

/** The whole verdict board for one consent choice. */
export function verdictBoardModel(
  choice: ChoiceView,
  view: Pick<FlowView, 'sealed' | 'roster' | 'artifacts' | 'surface'> &
    Partial<Pick<FlowView, 'stepId' | 'topicDefaults' | 'assembly'>>,
  optionLabels: (optionId: string, fallback: string) => string,
  ariaLabel = 'Consent',
): VerdictBoardModel {
  const sealed = view.sealed.find((entry) => entry.artifactId === choice.artifactId);
  const reveal = sealed?.reveal ?? 'step-end';
  const proposalArtifactId = choice.of || undefined;
  return {
    ariaLabel,
    revealed: choice.revealed,
    ...(choice.lazyConsentRule !== undefined ? { lazyConsentRule: choice.lazyConsentRule } : {}),
    rangeLine: RANGE_OF_TOLERANCE_LINE,
    rangeOfTolerance: rangeOfToleranceFor(choice) ? RANGE_OF_TOLERANCE_VIEW : null,
    cards: choice.cards.map((card) =>
      verdictCardModel({
        card,
        revealed: choice.revealed,
        reveal,
        roster: view.roster,
        proposalArtifactId,
        artifacts: view.artifacts,
        optionLabels,
        ...(view.stepId !== undefined ? { stepId: view.stepId } : {}),
        ...(view.topicDefaults !== undefined ? { topicDefaults: view.topicDefaults } : {}),
        ...(view.assembly !== undefined ? { assembly: view.assembly } : {}),
      }),
    ),
  };
}

/** One attached note and the replies hanging under it, in write order. */
export interface AttachedThread {
  readonly note: ArtifactView;
  readonly replies: readonly ArtifactView[];
}

/**
 * Attached notes (questions or reactions) hanging on one proposal card, each with its replies.
 * Only notes with an id and visible text are threads; a reply is a note naming its question
 * through `replyTo`.
 */
export function attachedNotesOf(
  artifacts: readonly ArtifactView[],
  artifactId: string,
  cardId: string,
): AttachedThread[] {
  const notes = artifacts.filter(
    (artifact) =>
      artifact.artifactId === artifactId &&
      artifact.kind === 'notes' &&
      artifact.noteId !== undefined &&
      artifact.text.trim() !== '',
  );
  const roots = notes.filter((note) => note.attachedTo === cardId);
  return roots.map((note) => ({
    note,
    replies: notes.filter((reply) => reply.replyTo === note.noteId),
  }));
}

/** "2 of 3 decisions have nobody to follow them up yet.": said, never asked for (ADR 0079). */
export function openFollowUpsText(state: NonNullable<FlowView['openFollowUps']>): string {
  const open = state.open.length;
  if (state.decisions === 1) return 'This decision has nobody to follow it up yet.';
  if (open === state.decisions) return 'These decisions have nobody to follow them up yet.';
  return `${open} of ${state.decisions} decisions ${
    open === 1 ? 'has nobody to follow it up' : 'have nobody to follow them up'
  } yet.`;
}
