<script lang="ts">
  import { Dot, Minus } from '@lucide/svelte';

  import { build } from '@libcon/engine';

  import { iconClass } from '#lib/icon-roles';
  import { useRoomActions } from '#lib/room-actions';
  import { canAddOn, formatPoints } from '#lib/surfaces/budget';

  import {
    dotsOn,
    myDotsOn,
    pointsOnEntry,
    takesDot,
    voteTargetOf,
    type ArtifactVoteState,
    type VoteCard,
  } from './helpers';

  /**
   * The vote on one card, as pills in its answer row: a dot, or a chip of a budget and the pill
   * that takes one back. Drawn wherever a step shows a card its vote takes, so every such card
   * can be voted on; nothing for a card the vote does not take, or a person who only watches.
   */
  interface Props {
    readonly votes: ArtifactVoteState;
    readonly card: VoteCard;
    readonly ownPeerId: string;
  }

  let { votes, card, ownPeerId }: Props = $props();

  const actions = useRoomActions();
  const target = $derived(voteTargetOf(card));
  const dotted = $derived(myDotsOn(votes.myDots, card) > 0);
  const mine = $derived(pointsOnEntry(votes.dots, votes.myDots, card, votes.sealed));
  const shown = $derived(
    votes.artifact !== undefined &&
      actions.canContribute &&
      takesDot(votes.artifact, card, ownPeerId),
  );

  function vote(remove: boolean): void {
    if (votes.artifact === undefined || (votes.takeBackLocked && dotted)) return;
    actions.dispatch(
      build.vote({
        artifactId: votes.artifact.artifactId,
        forOwner: target.forOwner,
        forId: target.forId,
        ...(target.forNote !== undefined ? { noteFor: target.forNote } : {}),
        ...(remove ? { remove: true } : {}),
      }),
    );
  }
</script>

{#if shown}
  <button
    type="button"
    class="note-choice artifact-vote"
    aria-pressed={dotted}
    data-testid="artifact-vote"
    data-artifact={card.artifactId}
    disabled={(votes.budget.budget && !canAddOn(votes.budget, votes.myDots, target)) ||
      (votes.takeBackLocked && dotted)}
    onclick={() => vote(false)}
  >
    <Dot size={14} class={iconClass('action')} aria-hidden="true" />
    {votes.budget.budget
      ? votes.budget.chipLabel
      : `Dot (${dotsOn(votes.dots, votes.myDots, card, votes.sealed)})`}
    {#if votes.budget.budget && mine > 0}
      <span data-testid="entry-points">· {formatPoints(mine)} on this card</span>
    {/if}
  </button>
  {#if votes.budget.budget && dotted}
    <button
      type="button"
      class="note-choice"
      data-testid="artifact-unvote"
      data-artifact={card.artifactId}
      disabled={votes.takeBackLocked}
      onclick={() => vote(true)}
    >
      <Minus size={14} class={iconClass('negate')} aria-hidden="true" />
      Take back one chip
    </button>
  {/if}
{/if}

<style>
  .artifact-vote {
    max-width: 100%;
    white-space: normal;
    text-align: left;
  }
</style>
