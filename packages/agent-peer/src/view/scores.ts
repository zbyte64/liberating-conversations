/** Score and rating projections: 25/10 routing, released score rankings and the countdown. */
import {
  ratingOf,
  routedTo,
  routingOrder,
  type Artifact,
  type RoutedCard,
  type SessionState,
  type StepPlan,
  type StructurePlan,
} from '@libcon/engine';

import { rankCards, type RatedCard, type RatingView } from '../ratings.js';
import { ratedIdsOf } from './helpers.js';
import type { FlowView } from './types.js';

/** Everything the view reads from the current step's ratings and routing. */
export interface ScoreProjection {
  readonly ratingIds: ReadonlySet<string>;
  readonly myCard: FlowView['myCard'];
  readonly myScore: FlowView['myScore'];
  readonly routing: FlowView['routing'];
  readonly ratings: readonly RatingView[];
  readonly countdown: boolean;
  readonly releasable: FlowView['releasable'];
}

/** Project the current step's routing, released scores and countdown from the state. */
export function projectScores(
  state: SessionState,
  viewer: {
    readonly peer: string;
    readonly step: StepPlan | undefined;
    readonly structure: StructurePlan | undefined;
    readonly inEntry: (value: Artifact) => boolean;
    readonly nameOfOwner: (owner: string) => string;
  },
): ScoreProjection {
  const { peer, step, structure, inEntry, nameOfOwner } = viewer;
  // 25/10 Crowdsourcing: a rating is a score for one card, not a harvest entry. The routing
  // hands each card to a stranger in a rating round; the countdown totals the released scores.
  const ratingsOf = new Map(
    (structure?.steps ?? []).map((candidate) => [candidate.id, new Set(ratedIdsOf(candidate))]),
  );
  const ratingIds = step === undefined ? new Set<string>() : (ratingsOf.get(step.id) ?? new Set());
  const routing = step?.routing;
  const routedCards: RoutedCard[] = [];
  const cardText = new Map<string, string>();
  const cardSource = new Map<string, NonNullable<Artifact['source']>>();
  for (const value of state.artifacts) {
    if (
      routing === undefined ||
      value.stepId !== step?.id ||
      value.artifactId !== routing.of ||
      value.noteId === undefined ||
      value.deleted === true
    ) {
      continue;
    }
    routedCards.push({ noteId: value.noteId, owner: value.owner });
    cardText.set(value.noteId, value.text);
    if (value.source !== undefined) cardSource.set(value.noteId, value.source);
  }
  const dealt =
    routing === undefined
      ? null
      : routedTo(routingOrder(routedCards), routing.round, peer, routing.deal ?? 'rotate');
  const myCard =
    dealt === null
      ? null
      : {
          noteId: dealt.noteId,
          text: cardText.get(dealt.noteId) ?? '',
          ...(cardSource.get(dealt.noteId) !== undefined
            ? { source: { ...(cardSource.get(dealt.noteId) as NonNullable<Artifact['source']>) } }
            : {}),
        };
  const myRating = state.artifacts.find(
    (value) => value.stepId === step?.id && value.owner === peer && ratingIds.has(value.artifactId),
  );
  const myScore = dealt === null || myRating === undefined ? null : ratingOf(myRating).score;
  const routingView =
    routing === undefined || structure === undefined
      ? null
      : {
          round: routing.round,
          rounds: structure.steps.filter((candidate) => candidate.routing?.of === routing.of)
            .length,
          of: routing.of,
          action: routing.action ?? 'rate',
          deal: routing.deal ?? 'rotate',
        };
  const noteIds = new Set(
    step?.artifacts.filter((artifact) => artifact.kind === 'notes').map((artifact) => artifact.id),
  );
  const cards: RatedCard[] = state.artifacts.flatMap((value) =>
    noteIds.has(value.artifactId) && value.noteId !== undefined && value.deleted !== true
      ? [
          {
            noteId: value.noteId,
            text: value.text,
            ...(value.source !== undefined ? { source: { ...value.source } } : {}),
            ownerName: nameOfOwner(value.owner),
            mine: value.owner === peer,
          },
        ]
      : [],
  );
  const released = state.outputs.flatMap((value) =>
    inEntry(value) &&
    ratingsOf.get(value.stepId)?.has(value.artifactId) === true &&
    value.held !== true &&
    value.deleted !== true
      ? [
          {
            ...ratingOf(value),
            rater: value.owner,
            round: (structure?.steps ?? []).findIndex((candidate) => candidate.id === value.stepId),
          },
        ]
      : [],
  );
  const ratings = rankCards(cards, released);
  const stepPos = (structure?.steps ?? []).findIndex((candidate) => candidate.id === step?.id);
  const countdown =
    routing === undefined &&
    stepPos > 0 &&
    (structure?.steps ?? [])
      .slice(0, stepPos)
      .some((candidate) => ratedIdsOf(candidate).length > 0);
  const releasable = (structure?.steps ?? []).flatMap((candidate) =>
    ratedIdsOf(candidate).flatMap((artifactId) =>
      state.outputs.some(
        (value) =>
          inEntry(value) &&
          value.stepId === candidate.id &&
          value.artifactId === artifactId &&
          value.held === true &&
          value.deleted !== true,
      )
        ? [{ stepId: candidate.id, artifactId }]
        : [],
    ),
  );

  return { ratingIds, myCard, myScore, routing: routingView, ratings, countdown, releasable };
}
