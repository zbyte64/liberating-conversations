<script lang="ts">
  // The verdict board's record step: the round's agreed decisions read back from the tally,
  // each proposal marked recorded or unrecorded with its driver, review date and rule.
  import type { ArtifactView, FlowView } from '@libcon/agent-peer';

  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { inkOfCard, tiltOf } from './board';
  import { effectiveTopicMeta } from './topics';

  interface Props {
    readonly view: FlowView;
    readonly proposalCards: readonly ArtifactView[];
    readonly isResolveStep: boolean;
  }

  let { view, proposalCards, isResolveStep }: Props = $props();

  function topicMetaOf(card: ArtifactView): string | undefined {
    return card.topic === true
      ? effectiveTopicMeta(
          { outcome: card.outcome, timeBoxMinutes: card.timeBoxMinutes },
          view.topicDefaults,
        )
      : undefined;
  }
</script>

<section class="flex min-w-0 flex-col gap-3" data-testid="decisions-panel">
  <div class="prompt-stack">
    <ZonePrompt
      structureId={view.structureId}
      groupId="decisions"
      label="Decisions"
      count={proposalCards.length}
      noun="proposal"
      answers={false}
    />
    {#if proposalCards.length === 0}
      <p class="text-base-content/70">No proposals were written in this round.</p>
    {:else}
      <ul class="verdict-list">
        {#each proposalCards as card (card.noteId)}
          {@const decisionSymbols = symbolsOf(card.text)}
          {@const decision = view.artifacts.find(
            (artifact) =>
              artifact.kind === 'notes' &&
              artifact.artifactId === 'decisions' &&
              artifact.text === card.text,
          )}
          {@const topicMeta = topicMetaOf(card)}
          <li
            class="verdict-card"
            data-testid="decision-card"
            data-note={card.noteId}
            data-recorded={decision !== undefined ? 'true' : 'false'}
          >
            <article
              class="proposal-sheet note-face panel-note"
              data-note-id={card.noteId}
              style:background={inkOfCard(card, view.roster)}
              style:--tilt="{tiltOf(card.noteId ?? '')}deg"
            >
              <p class="proposal-text note-text">
                {#if decisionSymbols}
                  <span class="note-symbol" aria-hidden="true">
                    {decisionSymbols.join(' ')}
                  </span>
                  <span class="sr-only">{card.text}</span>
                {:else}
                  {card.text}
                {/if}
              </p>
              <footer class="note-foot">
                <span class="note-author">{card.ownerName}</span>
              </footer>
            </article>
            <div class="note-strip">
              {#if topicMeta !== undefined}
                <p class="proposal-meta" data-testid="proposal-topic-meta">{topicMeta}</p>
              {/if}
              {#if card.driver !== undefined}
                <p class="proposal-meta" data-testid="decision-driver">{card.driver}</p>
              {/if}
              {#if (isResolveStep && card.version !== undefined && card.version > 1) || card.review !== undefined || card.rule === 'lazy-consent'}
                <p class="flex flex-wrap gap-x-2 text-xs text-base-content/75">
                  {#if isResolveStep && card.version !== undefined && card.version > 1}
                    <span class="note-meta">version {card.version}</span>
                  {/if}
                  {#if card.review !== undefined}
                    <span class="note-meta" data-testid="decision-review">
                      review {card.review}
                    </span>
                  {/if}
                  {#if card.rule === 'lazy-consent'}
                    <span class="note-meta" data-testid="decision-rule">lazy-consent rule</span>
                  {/if}
                </p>
              {/if}
              {#if decision === undefined}
                <p class="verdict-outcome" data-testid="decision-unrecorded">
                  <strong>Not recorded</strong>
                  <span class="opacity-75"> · the proposal did not reach consent.</span>
                </p>
              {:else}
                <p class="verdict-outcome" data-testid="decision-recorded">
                  <strong>Recorded</strong>
                  <span class="opacity-75"> · agreed by consent.</span>
                </p>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</section>
