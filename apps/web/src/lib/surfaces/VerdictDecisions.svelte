<script lang="ts">
  // The verdict board's record step: the round's agreed decisions read back from the tally,
  // each proposal marked recorded or unrecorded with its driver, review date and rule.
  import { build, decisionCardId } from '@libcon/engine';
  import type { ArtifactView, FlowView } from '@libcon/agent-peer';
  import { Check } from '@lucide/svelte';

  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import CardSource from '#lib/notes/CardSource.svelte';
  import { canContribute } from '#lib/room/watching';
  import { useRoomActions } from '#lib/room-actions';
  import { symbolsOf } from '#lib/notes/symbol';
  import { inkOfCard, tiltOf } from './board';
  import { effectiveTopicMeta } from './topics';
  import { openFollowUpsText } from './verdict-view';
  import DriverLine from './DriverLine.svelte';
  import FollowUpLine from './FollowUpLine.svelte';
  import PresenceLine from './PresenceLine.svelte';
  import RaisedLine from './RaisedLine.svelte';

  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly proposalCards: readonly ArtifactView[];
    readonly isResolveStep: boolean;
    /** True in the column view, where each decision takes its own row. */
    readonly column: boolean;
  }

  let { view, ownPeerId, proposalCards, isResolveStep, column }: Props = $props();

  const actions = useRoomActions();
  /** Who may take a decision on here: a person who takes part, under their own name. */
  const takerName = $derived(
    !view.agent && canContribute(view)
      ? view.roster.find((member) => member.peer === ownPeerId)?.name
      : undefined,
  );
  const openFollowUps = $derived(view.openFollowUps);

  /** The board entry of a recorded decision: its follow-up changes when somebody takes it on. */
  function entryOf(decisionId: string | undefined) {
    if (decisionId === undefined) return undefined;
    return view.boards.flatMap((board) => board.notes).find((note) => note.noteId === decisionId);
  }

  /** The decision recorded from a proposal, in the words it was recorded with. */
  function decisionOf(card: ArtifactView): ArtifactView | undefined {
    if (card.noteId === undefined) return undefined;
    const id = decisionCardId(card.noteId, card.version ?? 1);
    return view.artifacts.find(
      (artifact) =>
        artifact.kind === 'notes' && artifact.artifactId === 'decisions' && artifact.noteId === id,
    );
  }

  const recorded = $derived(proposalCards.filter((card) => decisionOf(card) !== undefined).length);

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
      count={recorded}
      noun="decision"
    />
    {#if openFollowUps !== undefined}
      <p class="open-follow-ups" role="status" data-testid="open-follow-ups">
        {openFollowUpsText(openFollowUps)}
      </p>
    {/if}
    {#if proposalCards.length === 0}
      <p class="text-base-content/70">No proposals were written in this round.</p>
    {:else}
      <ul class="verdict-list note-grid" class:column>
        {#each proposalCards as card (card.noteId)}
          {@const decision = decisionOf(card)}
          {@const entry = entryOf(decision?.noteId)}
          {@const words = decision?.text ?? card.text}
          {@const decisionSymbols = symbolsOf(words)}
          {@const topicMeta = topicMetaOf(card)}
          {@const followUp = entry === undefined ? card.followUp : entry.followUp}
          {@const toTake = openFollowUps?.open.find((entry) => entry.proposal === card.noteId)}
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
                  <span class="sr-only">{words}</span>
                {:else}
                  {words}
                {/if}
              </p>
              {#if card.source !== undefined}
                <CardSource source={card.source} />
              {/if}
              <footer class="note-foot">
                <span class="note-author">{card.ownerName}</span>
              </footer>
              <div class="note-strip">
                {#if topicMeta !== undefined}
                  <p class="proposal-meta" data-testid="proposal-topic-meta">{topicMeta}</p>
                {/if}
                {#if card.driver !== undefined}
                  <DriverLine driver={card.driver} testid="decision-driver" />
                {/if}
                {#if followUp !== undefined}
                  <FollowUpLine
                    {followUp}
                    setBy={entry?.followUpByName}
                    testid="decision-follow-up"
                  />
                {/if}
                {#if (isResolveStep && card.version !== undefined && card.version > 1) || card.review !== undefined || card.rule === 'lazy-consent'}
                  <p class="flex flex-wrap gap-x-2 text-xs opacity-80">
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
                    <span class="opacity-75">
                      · {card.openBecause?.reason ?? 'the proposal did not reach consent.'}
                    </span>
                  </p>
                {:else}
                  <p class="verdict-outcome" data-testid="decision-recorded">
                    <strong>Recorded</strong>
                    {#if view.assembly === 'agents' && decision.agreedBy !== undefined}
                      <span class="opacity-75" data-testid="decision-agreed-by">
                        · agreed by {decision.agreedBy.length}
                        {decision.agreedBy.length === 1 ? 'agent' : 'agents'}.
                      </span>
                    {:else}
                      <span class="opacity-75"> · agreed by consent.</span>
                    {/if}
                  </p>
                  {#if toTake?.boardId !== undefined && takerName !== undefined}
                    {@const boardId = toTake.boardId}
                    <button
                      type="button"
                      class="note-choice"
                      data-testid="decision-follow-up-take"
                      onclick={() =>
                        actions.dispatch(build.setBoardFollowUp(boardId, toTake.noteId, takerName))}
                    >
                      <Check size={14} strokeWidth={1.75} aria-hidden="true" />
                      <span>I’ll follow it up</span>
                    </button>
                  {/if}
                  {#if decision.presence !== undefined}
                    <PresenceLine presence={decision.presence} />
                  {/if}
                  {#if decision.raised !== undefined}
                    <RaisedLine raised={decision.raised} />
                  {/if}
                {/if}
              </div>
            </article>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</section>

<style>
  .verdict-list {
    display: grid;
    grid-template-columns: repeat(auto-fill, min(100%, var(--note-w)));
    align-items: start;
    gap: 1rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .verdict-card {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
  }
  .open-follow-ups {
    margin: 0;
    font-weight: 600;
  }
  .proposal-meta {
    margin: 0;
    font-size: 0.875rem;
    opacity: 0.8;
  }
  .note-meta {
    font-size: 0.75rem;
  }
  .verdict-outcome {
    flex: 1 0 100%;
    margin: 0;
    font-size: 0.875rem;
  }
</style>
