<script lang="ts">
  // The open circle (ADR 0035 §13): the room's question, the chairs around the ring with a
  // free-seat control for anyone seated, and the observations pad. It is shown whenever the
  // step declares open seats, whatever the stage itself would be.
  import type { FlowView } from '@libcon/agent-peer';

  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';
  import type { BoardCard } from './board';
  import type { OpenSeatsState, Seat } from './spotlight';
  import SpotlightCarriedQuestions from './SpotlightCarriedQuestions.svelte';
  import SpotlightPad from './SpotlightPad.svelte';
  import SpotlightQuestionCard from './SpotlightQuestionCard.svelte';
  import SpotlightQuestionForm from './SpotlightQuestionForm.svelte';

  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly seatState: OpenSeatsState;
    readonly seatPoints: readonly Seat[];
    readonly currentQuestion: BoardCard | undefined;
    readonly questionId: string | undefined;
    readonly carriedQuestions: readonly BoardCard[];
    readonly carriedQuestionsLabel: string;
    readonly observationId: string | undefined;
    readonly observations: readonly BoardCard[];
  }

  let {
    view,
    ownPeerId,
    seatState,
    seatPoints,
    currentQuestion,
    questionId,
    carriedQuestions,
    carriedQuestionsLabel,
    observationId,
    observations,
  }: Props = $props();

  const actions = useRoomActions();
</script>

<section class="seat-mode" data-testid="seat-mode" aria-label="Open circle">
  <!-- The circle (scene-main) and the observations pad (scene-side): side by side on a wide
       board (surfaces-core.css `.scene-split`). -->
  <div class="scene-split">
    <div class="scene-main">
      {#if currentQuestion !== undefined}
        <SpotlightQuestionCard {view} card={currentQuestion} testId="seat-question" />
      {:else if view.canFacilitate}
        <SpotlightQuestionForm {view} {questionId} {currentQuestion} />
      {:else}
        <p class="spot-line" data-testid="seat-question-empty">No question framed yet.</p>
      {/if}
      <p class="spot-line" data-testid="seat-count">
        {seatState.filled} of {seatState.seats} seated
      </p>
      {#if seatState.promptFree}
        <p class="seat-prompt" role="status" data-testid="seat-full-prompt">
          The circle is full. If you are seated, please free a chair when it is your turn to step
          out, so someone else can join.
        </p>
      {/if}
      <div class="seat-ring" data-testid="seat-circle">
        {#each seatState.chairs as chair, index (index)}
          {@const point = seatPoints[index] ?? { x: 0.5, y: 0.5 }}
          {#if chair.peer !== undefined}
            <div
              class="seat-chair"
              class:mine={chair.mine}
              data-testid="seat-chair"
              data-peer={chair.peer}
              data-mine={chair.mine ? 'true' : undefined}
              style:left="{point.x * 100}%"
              style:top="{point.y * 100}%"
            >
              <span class="seat-name" data-testid="seat-name">{chair.name}</span>
              {#if chair.mine}<span class="seat-you">you</span>{/if}
              {#if seatState.canFree && !chair.mine}
                <button
                  type="button"
                  class="btn btn-xs"
                  data-testid="free-seat"
                  data-peer={chair.peer}
                  onclick={() => actions.dispatch(build.leaveSeat(chair.peer))}
                >
                  Free seat
                </button>
              {/if}
            </div>
          {:else}
            <span
              class="seat-empty"
              data-testid="seat-empty"
              style:left="{point.x * 100}%"
              style:top="{point.y * 100}%"
            >
              Open seat
            </span>
          {/if}
        {/each}
      </div>
      {#if view.agent}
        <p class="spot-line" data-testid="seat-agent-note">Agents observe and never take a seat.</p>
      {:else if seatState.mine}
        <button
          type="button"
          class="btn btn-sm min-h-[2.75rem] self-center"
          data-testid="leave-seat"
          onclick={() => actions.dispatch(build.leaveSeat())}
        >
          Leave seat
        </button>
      {:else}
        <button
          type="button"
          class="btn btn-primary btn-sm min-h-[2.75rem] self-center"
          data-testid="take-seat"
          disabled={!seatState.canTake}
          onclick={() => actions.dispatch(build.takeSeat())}
        >
          Take seat
        </button>
      {/if}
    </div>
    <div class="scene-side">
      {#if observationId !== undefined}
        <SpotlightPad
          {view}
          {ownPeerId}
          artifactId={observationId}
          cards={observations}
          testId="spotlight-observations"
          readOnly={false}
          emptyText="Write what you observe…"
        />
      {/if}
      <SpotlightCarriedQuestions {view} cards={carriedQuestions} label={carriedQuestionsLabel} />
    </div>
  </div>
</section>

<style>
  .seat-mode {
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
  }
  .seat-prompt {
    margin: 0;
    align-self: center;
    max-width: 42rem;
    padding: 0.4rem 0.8rem;
    border-radius: var(--radius-field, 0.625rem);
    background: color-mix(in oklab, var(--color-accent) 18%, var(--color-base-200));
    text-align: center;
    font-size: 0.875rem;
  }
  .seat-ring {
    position: relative;
    flex: 1 1 16rem;
    width: min(100%, 44rem);
    min-height: 15rem;
    margin-inline: auto;
  }
  .seat-chair,
  .seat-empty {
    position: absolute;
    translate: -50% -50%;
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    gap: 0.15rem;
    max-width: 11rem;
    padding: 0.45rem 0.7rem;
    border-radius: var(--radius-field, 0.625rem);
    text-align: center;
    font-size: 0.875rem;
    font-weight: 600;
  }
  .seat-chair {
    border: 1.5px solid var(--color-base-content);
    background: var(--color-base-200);
  }
  .seat-chair.mine {
    background: var(--color-base-content);
    color: var(--color-base-100);
  }
  .seat-chair.mine .btn {
    color: var(--color-base-100);
  }
  .seat-empty {
    border: 1.5px dashed color-mix(in oklab, var(--color-base-content) 45%, transparent);
    color: color-mix(in oklab, var(--color-base-content) 65%, transparent);
    font-weight: 400;
  }
  .seat-name {
    overflow-wrap: anywhere;
  }
  .seat-you {
    font-size: 0.75rem;
    font-weight: 700;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    opacity: 0.8;
  }
  .spot-line {
    margin: 0;
    text-align: center;
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
  @media (max-width: 47.99rem) {
    .seat-mode {
      flex: none;
      min-height: 0;
    }
    .seat-ring {
      flex: none;
      height: clamp(9rem, 30cqh, 15rem);
      min-height: 0;
    }
  }
</style>
