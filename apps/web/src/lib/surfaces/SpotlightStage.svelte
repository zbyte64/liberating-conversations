<script lang="ts">
  // Wise Crowds' stage (Phase 8): one surface for the whole structure, drawn by the step it is on.
  // Reflect is one challenge card with a "ready" toggle; select is the volunteers' cards and three
  // client slots; each round is a stage (the client's chair, the consultant arc, the challenge
  // note) whose pads follow the step: consultants' advice, the client's takeaways, observers'
  // private observations, then the satellites' shared board. Each stage's view lives in its own
  // component beside the shared pure rules in `spotlight.ts`.
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import type { BoardCard } from './board';
  import { carriedLabel, fishbowlQuestionOf } from './fishbowl';
  import { asCard, type SurfaceProps } from './props';
  import {
    clientQueue,
    inRound,
    openSeatsState,
    ownChallengeOf,
    roundCount,
    seatCircle,
    stageOf,
  } from './spotlight';
  import SpotlightCarriedQuestions from './SpotlightCarriedQuestions.svelte';
  import SpotlightEarlier from './SpotlightEarlier.svelte';
  import SpotlightQuestionCard from './SpotlightQuestionCard.svelte';
  import SpotlightQuestionForm from './SpotlightQuestionForm.svelte';
  import SpotlightReflect from './SpotlightReflect.svelte';
  import SpotlightRound from './SpotlightRound.svelte';
  import SpotlightSeat from './SpotlightSeat.svelte';
  import SpotlightSelect from './SpotlightSelect.svelte';

  let { view, ownPeerId }: SurfaceProps = $props();

  const column = $derived(viewPrefs.column);
  const stage = $derived(stageOf(view.stepId));
  const rounds = $derived(roundCount(view.structureSteps.map((step) => step.id)));
  const nameOf = (peer: string): string =>
    view.roster.find((entry) => entry.peer === peer)?.name ?? '';

  const spotlight = $derived(view.spotlights.find((entry) => entry.round === stage.round));
  const client = $derived(spotlight?.client);
  const consultants = $derived(spotlight?.consultants ?? []);
  const members = $derived(view.myGroup?.members ?? []);
  const observers = $derived(
    members.filter((peer) => peer !== client && !consultants.includes(peer)),
  );
  const amClient = $derived(view.role === 'client');
  const facilitating = $derived(view.canFacilitate);
  const queue = $derived(clientQueue(rounds, view.spotlights, stage.round, nameOf));

  /** Cards of one artifact as board cards, in the order the view gives them. */
  const cardsOf = (artifactId: string): BoardCard[] =>
    view.artifacts.flatMap((value) => {
      const card = value.artifactId === artifactId ? asCard(value) : null;
      return card === null ? [] : [card];
    });

  const volunteers = $derived(cardsOf('challenge'));
  const clientCandidates = $derived(volunteers.filter((card) => card.status === 'ready'));
  const ownChallenges = $derived(ownChallengeOf(cardsOf('challenge'), ownPeerId, 'reflect'));
  /** My challenge born in Reflect; a carried-in card is never edited as my answer. */
  const own = $derived(ownChallenges.mine);
  const carriedChallenges = $derived(ownChallenges.carried);
  const clientChallenge = $derived(volunteers.find((card) => card.owner === client));
  const allAdvice = $derived(cardsOf('advice'));
  const advice = $derived(inRound(allAdvice, stage.round));
  /** My own advice from earlier rounds stays with me, read-only. */
  const earlierAdvice = $derived(
    allAdvice.filter(
      (card) => card.owner === ownPeerId && !advice.some((shown) => shown.noteId === card.noteId),
    ),
  );
  const allTakeaways = $derived(cardsOf('takeaways').filter((card) => card.owner === ownPeerId));
  const takeaways = $derived(inRound(allTakeaways, stage.round));
  /** My own takeaways from earlier rounds stay private to me, read-only. */
  const earlierTakeaways = $derived(
    allTakeaways.filter((card) => !takeaways.some((shown) => shown.noteId === card.noteId)),
  );
  const allObservations = $derived(cardsOf('observations'));
  const observations = $derived(inRound(allObservations, stage.round));
  const myObservations = $derived(observations.filter((card) => card.owner === ownPeerId));
  /** My own observations from earlier rounds stay visible to me, read-only. */
  const earlierObservations = $derived(
    allObservations.filter(
      (card) =>
        card.owner === ownPeerId && !observations.some((shown) => shown.noteId === card.noteId),
    ),
  );
  /** My own challenge, shown when it is not the one on the stage for this round. */
  const ownChallenge = $derived(volunteers.find((card) => card.owner === ownPeerId));
  /** The stage table carries the client's challenge on these steps; elsewhere it is not shown. */
  const clientChallengeOnStage = $derived(
    clientChallenge !== undefined &&
      (stage.kind === 'pick' ||
        stage.kind === 'share' ||
        stage.kind === 'consult' ||
        stage.kind === 'takeaways'),
  );

  /** The open-seat circle (Fishbowl, ADR 0035 §13): shown whenever the step declares it. */
  const openSeats = $derived(view.openSeats);
  const agentPeers = $derived(
    view.roster.filter((entry) => entry.agent).map((entry) => entry.peer),
  );
  const seatState = $derived(
    openSeats === undefined
      ? undefined
      : openSeatsState({
          seats: openSeats.seats,
          seated: openSeats.seated,
          ownPeerId,
          agent: view.agent,
          canFacilitate: view.canFacilitate,
          agentPeers,
          nameOf: (peer) => nameOf(peer) || 'Someone',
        }),
  );
  const seatPoints = $derived(seatState === undefined ? [] : seatCircle(seatState.seats));

  /** The question card a Fishbowl frame or circle shows, when the step declares one. */
  const questionId = $derived(
    view.artifacts.find((value) => value.artifactId === 'question' && value.kind === 'notes')
      ?.artifactId ??
      view.artifacts.find((value) => value.kind === 'notes' && value.artifactId !== 'observations')
        ?.artifactId,
  );
  const questionCards = $derived(questionId === undefined ? [] : cardsOf(questionId));
  const observationId = $derived(
    view.artifacts.find((value) => value.artifactId === 'observations' && value.kind === 'notes')
      ?.artifactId,
  );
  const questionSteps = $derived(view.structureSteps.map((step) => step.id));
  const fishbowlQuestion = $derived(fishbowlQuestionOf(questionCards, questionSteps));
  const currentQuestion = $derived(fishbowlQuestion.current);
  const carriedQuestions = $derived(fishbowlQuestion.carried);
  const carriedQuestionsLabel = $derived(carriedLabel(carriedQuestions));
</script>

<div
  class="spot"
  data-testid="spotlight-stage"
  data-stage={seatState ? 'open-seats' : stage.kind}
  data-column={column ? '' : undefined}
>
  {#if seatState}
    <SpotlightSeat
      {view}
      {ownPeerId}
      {seatState}
      {seatPoints}
      {currentQuestion}
      {questionId}
      {carriedQuestions}
      {carriedQuestionsLabel}
      {observationId}
      {observations}
    />
  {:else if stage.kind === 'reflect'}
    <SpotlightReflect {view} {own} {carriedChallenges} />
  {:else if stage.kind === 'select'}
    <SpotlightSelect {view} {volunteers} {queue} />
  {:else if stage.kind === 'pick' || stage.kind === 'share' || stage.kind === 'consult' || stage.kind === 'takeaways' || stage.kind === 'satellites'}
    <SpotlightRound
      {view}
      {ownPeerId}
      {stage}
      {client}
      {consultants}
      {nameOf}
      {observers}
      {amClient}
      {facilitating}
      {clientCandidates}
      {clientChallenge}
      {advice}
      {takeaways}
      {myObservations}
      {observations}
    />
  {:else if stage.kind === 'other'}
    <section class="seat-frame" data-testid="spotlight-question-frame">
      {#if currentQuestion !== undefined}
        <SpotlightQuestionCard {view} card={currentQuestion} testId="spotlight-question" />
      {/if}
      {#if view.canFacilitate}
        <SpotlightQuestionForm {view} {questionId} {currentQuestion} />
      {:else if currentQuestion === undefined}
        <p class="spot-line" data-testid="spotlight-question-waiting">No question framed yet.</p>
      {/if}
      <SpotlightCarriedQuestions {view} cards={carriedQuestions} label={carriedQuestionsLabel} />
    </section>
  {/if}

  <SpotlightEarlier
    {view}
    {ownPeerId}
    {stage}
    {ownChallenge}
    {clientChallenge}
    {clientChallengeOnStage}
    {earlierAdvice}
    {earlierTakeaways}
    {earlierObservations}
  />
</div>

<style>
  .spot {
    display: flex;
    flex-direction: column;
    gap: clamp(0.6rem, 2cqh, 1rem);
    /* Size to content so a pad or the ring never spills out of the frame; the stage scrolls. */
    height: auto;
    min-height: 100%;
    width: 100%;
    min-width: 0;
    color: var(--color-base-content);
  }
  .spot :global(.spot-line) {
    margin: 0;
    text-align: center;
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
  .seat-frame {
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
  }
  .spot :global(.spot-pad) {
    display: flex;
    flex: none;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }
  /* A pad's board holds at least one note plus its composer; a pad never collapses or spills. */
  .spot :global(.spot-pad .board-frame) {
    flex: none;
    height: auto;
    min-height: var(--note-min-h);
  }
  .spot :global(.spot-pad .board-frame .board-wrap) {
    flex: none;
  }
  .spot :global(.spot-pad .board-frame .note-board) {
    flex: none;
    min-height: var(--note-min-h);
    overflow: visible;
  }
  .spot :global(.spot-pad > .prompt-stack) {
    flex: none;
    min-height: 0;
  }
  .spot[data-column] {
    height: auto;
  }
  .spot[data-column] :global(.spot-cards > li),
  .spot[data-column] :global(.spot-note),
  .spot[data-column] :global(.spot-mine) {
    width: min(100%, var(--note-col-w));
    min-height: var(--note-col-min-h);
  }
  .spot[data-column] :global(.spot-note) {
    width: 100%;
  }
  .spot[data-column] :global(.spot-pad) {
    flex: none;
    min-height: 0;
  }
  /* On a phone the open circle is compact and the observations board takes its natural height,
     so the stage scrolls as one region and the notes are readable above the dock. */
  @media (max-width: 47.99rem) {
    .spot[data-stage='open-seats'] {
      height: auto;
      min-height: 100%;
    }
    .spot[data-stage='open-seats'] :global(.seat-mode) {
      flex: none;
      min-height: 0;
    }
    .spot[data-stage='open-seats'] :global(.seat-ring) {
      flex: none;
      height: clamp(9rem, 30cqh, 15rem);
      min-height: 0;
    }
    .spot[data-stage='open-seats'] :global(.spot-pad) {
      flex: none;
      min-height: 0;
    }
    .spot[data-stage='open-seats'] :global(.spot-pad .board-frame) {
      flex: none;
      height: auto;
    }
    .spot[data-stage='open-seats'] :global(.spot-pad .board-wrap) {
      flex: none;
    }
    .spot[data-stage='open-seats'] :global(.spot-pad .note-board) {
      flex: none;
      min-height: 7rem;
      overflow: visible;
    }
  }
</style>
