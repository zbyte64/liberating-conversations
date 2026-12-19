/**
 * The pure rules of the verdict board (`VerdictBoard.svelte`, ADR 0035 §7). Per-card consent
 * has three fixed options: agree, not yet and object. A card is agreed when nobody objects;
 * a not-yet asks to be heard before the group settles; an objection opens the card for rework.
 * The wording and the rework lookup live here so the node tests can pin them without a DOM.
 */
import {
  consentOutcomeFromTallies,
  type ChoiceView,
  type ConsentOutcome,
} from './flow-primitives.js';

export { consentOutcomeFromTallies };

/** The fixed consent option ids (ADR 0035 §7). */
export const CONSENT_OPTION_IDS = ['agree', 'not-yet', 'object'] as const;

/** One option a person may press for a proposal. */
export interface ConsentOption {
  readonly id: string;
  readonly label: string;
}

/** The parts of a choice tally the verdict board reads. */
export interface TallyLike {
  readonly option: string;
  readonly label?: string;
  readonly count: number;
  readonly voters?: readonly string[];
}

/** The parts of a consent card the verdict board reads. */
export interface ConsentCardLike {
  readonly outcome?: ConsentOutcome;
  readonly tallies: readonly TallyLike[];
}

/** The display of one card's consent outcome. */
export interface ConsentVerdict {
  readonly outcome: ConsentOutcome;
  readonly label: string;
  readonly detail: string;
  /** Objected cards offer attaching a rework note. */
  readonly rework: boolean;
}

/** A notes artifact whose cards hang on another artifact (the rework notes of a consent round). */
export interface ReworkCandidate {
  readonly artifactId: string;
  readonly kind: string;
  readonly attachTo?: string;
  readonly label: string;
  readonly writer?: 'facilitator';
}

/** The rework notes artifact and its label. */
export interface ReworkArtifact {
  readonly artifactId: string;
  readonly label: string;
}

/** The label for a consent option, keeping the fixed three in our own words. */
export function consentOptionLabel(id: string, fallback = id): string {
  if (id === 'agree') return 'Agree';
  if (id === 'not-yet') return 'Not yet';
  if (id === 'object') return 'Object';
  return fallback;
}

/** The options a consent card offers, always agree, not yet and object in that order. */
export function consentOptions(choice: Pick<ChoiceView, 'options'>): ConsentOption[] {
  const byId = new Map(choice.options.map((option) => [option.id, option.label]));
  const fixed: ConsentOption[] = [
    { id: 'agree', label: consentOptionLabel('agree', byId.get('agree')) },
    { id: 'not-yet', label: consentOptionLabel('not-yet', byId.get('not-yet')) },
    { id: 'object', label: consentOptionLabel('object', byId.get('object')) },
  ];
  const known = new Set<string>(CONSENT_OPTION_IDS);
  const extra = choice.options
    .filter((option) => !known.has(option.id))
    .map((option) => ({ id: option.id, label: option.label }));
  return [...fixed.filter((option) => byId.has(option.id)), ...extra];
}

/** One option's tally on a card, or undefined when the view has no such option. */
export function tallyOf(
  card: Pick<ConsentCardLike, 'tallies'>,
  optionId: string,
): TallyLike | undefined {
  return card.tallies.find((tally) => tally.option === optionId);
}

/**
 * How one card's verdict reads. Before the reveal every card is pending and no tally is shown;
 * after it, a card nobody answered is unanswered, an objection makes the card objected (and
 * offers rework), and a card with no objections is agreed, naming anyone who asked to be heard
 * first.
 */
export function verdictOf(
  card: ConsentCardLike,
  revealed: boolean,
  reveal: 'release' | 'step-end' | 'gate' = 'step-end',
): ConsentVerdict {
  if (!revealed) {
    return {
      outcome: 'pending',
      label: 'Waiting for the reveal',
      detail:
        reveal === 'release'
          ? 'The verdict opens when the facilitator releases it.'
          : reveal === 'gate'
            ? 'The verdict opens when the gate closes.'
            : 'The verdict opens when this step ends.',
      rework: false,
    };
  }
  const outcome: ConsentOutcome =
    card.outcome !== undefined && card.outcome !== 'pending'
      ? card.outcome
      : consentOutcomeFromTallies(card.tallies);
  const objections = tallyOf(card, 'object')?.count ?? 0;
  const notYet = tallyOf(card, 'not-yet')?.count ?? 0;
  if (outcome === 'unanswered') {
    return {
      outcome,
      label: 'No one responded',
      detail: 'Nobody answered this card.',
      rework: false,
    };
  }
  if (outcome === 'objected') {
    const base = `${objections} ${objections === 1 ? 'objection' : 'objections'}`;
    return {
      outcome,
      label: 'Objected',
      detail:
        notYet > 0
          ? `${base}; ${notYet} ${notYet === 1 ? 'person' : 'people'} asked to be heard first.`
          : `${base}.`,
      rework: true,
    };
  }
  return {
    outcome: 'agreed',
    label: 'Agreed',
    detail:
      notYet > 0
        ? `No objections; ${notYet} ${notYet === 1 ? 'person' : 'people'} asked to be heard first.`
        : 'No objections.',
    rework: false,
  };
}

/** The participant-notes artifact whose cards hang on a proposal (the rework notes), if any. */
export function reworkArtifactOf(
  artifacts: readonly ReworkCandidate[],
  target: string,
): ReworkArtifact | undefined {
  const seen = new Set<string>();
  for (const artifact of artifacts) {
    if (artifact.kind !== 'notes' || artifact.attachTo !== target) continue;
    if (artifact.artifactId === target || artifact.writer === 'facilitator') continue;
    if (seen.has(artifact.artifactId)) continue;
    seen.add(artifact.artifactId);
    return { artifactId: artifact.artifactId, label: artifact.label };
  }
  return undefined;
}

/** The live rework notes attached to one proposal, in write order. */
export function reworkNotesFor<
  T extends {
    readonly artifactId: string;
    readonly attachedTo?: string;
    readonly text: string;
  },
>(notes: readonly T[], artifactId: string, cardId: string): T[] {
  return notes.filter(
    (note) =>
      note.artifactId === artifactId && note.attachedTo === cardId && note.text.trim() !== '',
  );
}
