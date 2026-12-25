<script lang="ts">
  // The boards kept from earlier rounds: my own challenge, and my earlier advice, takeaways
  // and observations, read-only, under the live stage.
  import type { FlowView } from '@libcon/agent-peer';

  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { inkOfCard, tiltOf, type BoardCard } from './board';
  import NoteBoard from './NoteBoard.svelte';
  import type { StageStep } from './spotlight';

  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly stage: StageStep;
    readonly ownChallenge: BoardCard | undefined;
    readonly clientChallenge: BoardCard | undefined;
    readonly clientChallengeOnStage: boolean;
    readonly earlierAdvice: readonly BoardCard[];
    readonly earlierTakeaways: readonly BoardCard[];
    readonly earlierObservations: readonly BoardCard[];
    /** True in the column view, where a challenge card takes the column width. */
    readonly column: boolean;
  }

  let {
    view,
    ownPeerId,
    stage,
    ownChallenge,
    clientChallenge,
    clientChallengeOnStage,
    earlierAdvice,
    earlierTakeaways,
    earlierObservations,
    column,
  }: Props = $props();
</script>

{#if stage.round > 0 || stage.kind === 'reflect'}
  {#if ownChallenge !== undefined && !(clientChallengeOnStage && ownChallenge.owner === clientChallenge?.owner)}
    {@const ownChallengeSymbols = symbolsOf(ownChallenge.text)}
    <section class="spot-pad" data-testid="spotlight-your-challenge">
      <div class="prompt-stack">
        <ZonePrompt
          structureId={view.structureId}
          groupId="challenge:mine"
          label="Your challenge"
          count={1}
          noun="card"
          answers={false}
        />
        <article
          class="note-face panel-note spot-mine"
          class:column
          data-testid="spotlight-challenge-card"
          data-note={ownChallenge.noteId}
          data-note-id={ownChallenge.noteId}
          style:background={inkOfCard(ownChallenge, view.roster)}
          style:--tilt="{tiltOf(ownChallenge.noteId)}deg"
        >
          {#if ownChallengeSymbols !== null}
            <p class="note-text symbol-text">
              <span class="symbol-glyphs" aria-hidden="true">
                {#each ownChallengeSymbols as symbol, symbolIndex (symbolIndex)}
                  <span>{symbol}</span>
                {/each}
              </span>
              <span class="sr-only">{ownChallenge.text}</span>
            </p>
          {:else}
            <p class="note-text">{ownChallenge.text}</p>
          {/if}
          <footer class="note-foot">
            <span class="note-author">{ownChallenge.ownerName}</span>
          </footer>
        </article>
      </div>
    </section>
  {/if}
  {#if earlierAdvice.length > 0}
    <section class="spot-pad" data-testid="spotlight-earlier-advice">
      <div class="prompt-stack">
        <ZonePrompt
          structureId={view.structureId}
          groupId="advice:mine"
          label="Your earlier advice"
          count={earlierAdvice.length}
          noun="card"
          answers={false}
        />
        <NoteBoard
          cards={earlierAdvice}
          {ownPeerId}
          roster={view.roster}
          stepId={view.stepId}
          readOnly
          testId="spotlight-earlier-advice-board"
        />
      </div>
    </section>
  {/if}
  {#if earlierTakeaways.length > 0}
    <section class="spot-pad" data-testid="spotlight-earlier-takeaways">
      <div class="prompt-stack">
        <ZonePrompt
          structureId={view.structureId}
          groupId="takeaways:mine"
          label="Your earlier takeaways"
          count={earlierTakeaways.length}
          noun="card"
          answers={false}
        />
        <NoteBoard
          cards={earlierTakeaways}
          {ownPeerId}
          roster={view.roster}
          stepId={view.stepId}
          readOnly
          testId="spotlight-earlier-takeaways-board"
        />
      </div>
    </section>
  {/if}
  {#if earlierObservations.length > 0}
    <section class="spot-pad" data-testid="spotlight-earlier-observations">
      <div class="prompt-stack">
        <ZonePrompt
          structureId={view.structureId}
          groupId="observations:mine"
          label="Your earlier observations"
          count={earlierObservations.length}
          noun="card"
          answers={false}
        />
        <NoteBoard
          cards={earlierObservations}
          {ownPeerId}
          roster={view.roster}
          stepId={view.stepId}
          readOnly
          testId="spotlight-earlier-observations-board"
        />
      </div>
    </section>
  {/if}
{/if}

<style>
  .spot-pad {
    display: flex;
    flex: none;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }
  .spot-pad > .prompt-stack {
    flex: none;
    min-height: 0;
  }
  .spot-mine {
    width: min(100%, var(--note-w));
    min-height: var(--note-min-h);
  }
  .spot-mine.column {
    width: min(100%, var(--note-col-w));
    min-height: var(--note-col-min-h);
  }
</style>
