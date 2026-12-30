/**
 * The pure rules of the verdict board (`VerdictBoard.svelte`, ADR 0035 §7, ADR 0049). Per-card
 * consent has three fixed options: agree, not yet and object. Agree means "I can live with it".
 * `not yet` asks to be heard and routes the proposal back to clarifying questions; `object`
 * opens the proposal for resolve objections. A proposal is agreed only when every eligible
 * person agreed on the current version; unanswered stays "no answer yet" and never counts as
 * consent unless the room's agreed lazy-consent rule applies at the gate deadline.
 */
import type { ConsentCardState } from '@libcon/engine';

import {
  consentOutcomeFromTallies,
  type ChoiceView,
  type ConsentOutcome,
} from './flow-primitives.js';
import type { OpenBecauseView } from './view/types.js';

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
  readonly version?: number;
  readonly noAnswer?: readonly string[];
  readonly lazyConsent?: readonly string[];
  readonly superseded?: readonly {
    readonly version: number;
    readonly tallies: readonly TallyLike[];
  }[];
  readonly confirmed?: boolean;
}

/** The display of one card's consent outcome. */
export interface ConsentVerdict {
  readonly outcome: ConsentOutcome;
  readonly label: string;
  readonly detail: string;
  /** Objected or clarify cards offer attaching a rework/amendment note. */
  readonly rework: boolean;
  /** Clarify cards route back to questions; objected/awaiting cards to resolve. */
  readonly route?: 'questions' | 'resolve' | 'record' | 'defer';
}

/** A notes artifact whose cards hang on another artifact (the amendment/rework notes). */
export interface ReworkCandidate {
  readonly artifactId: string;
  readonly kind: string;
  readonly attachTo?: string;
  readonly label: string;
  readonly writer?: 'facilitator' | 'role';
}

/** The attached amendment notes artifact and its label. */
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

/** How a person who has not answered is named, never as a verdict. */
export function noAnswerLabel(names: readonly string[]): string {
  if (names.length === 0) return '';
  return `No answer yet: ${names.join(', ')}.`;
}

/** The range-of-tolerance line shown right before consent. */
export const RANGE_OF_TOLERANCE_LINE =
  'Consent to what you can live with, not only what you prefer. Object only if the proposal harms our aim.';

/**
 * How one card's verdict reads. Before the reveal every card is pending and no tally is shown;
 * after it, a card nobody answered is unanswered; an objection is objected and opens resolve;
 * a not-yet asks to be heard and goes back to questions; an amendment awaiting a clear or the
 * proposer's confirmation is awaiting; a confirmed defer is deferred; a card where someone has
 * not answered is waiting (never agreed); and only a card every eligible person agreed to is
 * agreed.
 */
export function verdictOf(
  card: ConsentCardLike,
  revealed: boolean,
  reveal: 'release' | 'step-end' | 'gate' = 'step-end',
  noun: 'person' | 'agent' = 'person',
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
  const agree = tallyOf(card, 'agree')?.count ?? 0;
  const lazy = card.lazyConsent?.length ?? 0;
  const noAnswer = card.noAnswer?.length ?? 0;
  const version = card.version !== undefined ? `Version ${card.version}. ` : '';
  switch (outcome) {
    case 'objected': {
      const base = `${objections} ${objections === 1 ? 'objection' : 'objections'}`;
      return {
        outcome,
        label: 'Objected',
        detail:
          version +
          (notYet > 0
            ? `${base}; ${notYet} ${notYet === 1 ? 'person' : 'people'} asked to be heard first.`
            : `${base}.`),
        rework: true,
        route: 'resolve',
      };
    }
    case 'clarify':
      return {
        outcome,
        label: 'Back to questions',
        detail:
          version +
          `${notYet} ${notYet === 1 ? 'person asks' : 'people ask'} to be heard before consenting.`,
        rework: true,
        route: 'questions',
      };
    case 'awaiting':
      return {
        outcome,
        label: 'Awaiting resolution',
        detail:
          version +
          (!card.confirmed
            ? 'The proposer has not confirmed the amended text yet.'
            : 'An objector has not cleared their objection yet.'),
        rework: false,
        route: 'resolve',
      };
    case 'deferred':
      return {
        outcome,
        label: 'Deferred',
        detail: version + 'Deferred by agreement; not adopted this round.',
        rework: false,
        route: 'defer',
      };
    case 'waiting':
      return {
        outcome,
        label: 'Waiting for answers',
        detail:
          version +
          (noAnswer > 0
            ? `${noAnswer} ${noAnswer === 1 ? 'person has' : 'people have'} not answered yet; silence is not consent.`
            : 'Someone has not answered yet; silence is not consent.'),
        rework: false,
      };
    case 'unanswered':
      return {
        outcome,
        label: 'No one responded',
        detail: version + 'Nobody answered this card.',
        rework: false,
      };
    case 'agreed': {
      const parts: string[] = [];
      if (noun === 'agent') {
        // ADR 0073 §6: every consent tally says who decided ("agreed by 22 agents").
        const total = agree + lazy;
        const unit = total === 1 ? 'agent' : 'agents';
        if (lazy > 0) parts.push(`${lazy} counted by the room’s lazy-consent rule`);
        return {
          outcome: 'agreed',
          label: 'Agreed',
          detail:
            version +
            (total > 0
              ? `Agreed by ${total} ${unit}${parts.length > 0 ? ` (${parts.join(', ')})` : ''}.`
              : 'Agreed by the assembly.'),
          rework: false,
          route: 'record',
        };
      }
      if (agree > 0) parts.push(`${agree} agreed`);
      if (lazy > 0) parts.push(`${lazy} counted by the room’s lazy-consent rule`);
      return {
        outcome: 'agreed',
        label: 'Agreed',
        detail:
          version +
          (parts.length > 0
            ? `Everyone eligible agreed (${parts.join(', ')}).`
            : 'Everyone eligible agreed.'),
        rework: false,
        route: 'record',
      };
    }
    default:
      return {
        outcome: 'agreed',
        label: 'Agreed',
        detail: 'No objections.',
        rework: false,
      };
  }
}

/**
 * Why a decide-step proposal was not recorded: its consent status and counts, with the wording
 * of `verdictOf`. Undefined when the proposal reached consent (`agreed`, recorded as a decision).
 * `noun` names the room's deciding members (people, or agents in an assembly; `memberNoun`).
 */
export function openBecauseOf(
  card: ConsentCardState,
  noun: (count: number) => string = (count) => (count === 1 ? 'person' : 'people'),
): OpenBecauseView | undefined {
  if (card.status === 'agreed') return undefined;
  const people = (n: number): string => `${n} ${noun(n)}`;
  const counts = {
    agree: card.agree.length,
    notYet: card.notYet.length,
    objects: card.objects.length,
    noAnswer: card.noAnswer.length,
  };
  const reason = ((): string => {
    switch (card.status) {
      case 'objected':
        return (
          `${counts.objects} ${counts.objects === 1 ? 'objection' : 'objections'}` +
          (counts.notYet > 0 ? `; ${people(counts.notYet)} asked to be heard first.` : '.')
        );
      case 'clarify':
        return `${people(counts.notYet)} ${counts.notYet === 1 ? 'asks' : 'ask'} to be heard before consenting.`;
      case 'awaiting':
        return card.confirmed
          ? 'An objector has not cleared their objection yet.'
          : 'The proposer has not confirmed the amended text yet.';
      case 'deferred':
        return 'Deferred by agreement; not adopted this round.';
      case 'waiting':
        return (
          `${people(counts.noAnswer)} ${counts.noAnswer === 1 ? 'has' : 'have'} not answered yet; ` +
          'silence is not consent.'
        );
      case 'unanswered':
        return 'Nobody answered this card.';
    }
  })();
  return { status: card.status, ...counts, reason };
}

/** The participant-notes artifact whose cards hang on a proposal (amendments/rework), if any. */
export function reworkArtifactOf(
  artifacts: readonly ReworkCandidate[],
  target: string,
): ReworkArtifact | undefined {
  const seen = new Set<string>();
  for (const artifact of artifacts) {
    if (artifact.kind !== 'notes' || artifact.attachTo !== target) continue;
    if (artifact.artifactId === target || artifact.writer !== undefined) continue;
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
