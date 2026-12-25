<script lang="ts">
  // The clarifying-questions / quick-reactions step: each proposal with its attached notes.
  // Each card owns its drafts, so this section only states the prompt and the list.
  import type { ArtifactView, FlowView } from '@libcon/agent-peer';

  import VerdictAttachedCard from './VerdictAttachedCard.svelte';

  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly proposalCards: readonly ArtifactView[];
    readonly attachedId: string;
    readonly isReactions: boolean;
    readonly attachedHeld: boolean;
  }

  let { view, ownPeerId, proposalCards, attachedId, isReactions, attachedHeld }: Props = $props();
</script>

<section class="flex min-w-0 flex-col gap-3" data-testid="attached-proposals">
  {#if proposalCards.length === 0}
    <p class="text-base-content/70" data-testid="verdict-empty">
      Nothing to decide yet. Proposals appear here when someone writes one.
    </p>
  {:else}
    <p class="text-sm opacity-75" data-testid="attached-prompt">
      {isReactions
        ? 'Write a few sentences on how each proposal lands. Reactions open together when the step ends.'
        : 'Hang your question on the proposal; the proposal’s author answers under it.'}
    </p>
    <ul class="verdict-list">
      {#each proposalCards as card (card.noteId)}
        <VerdictAttachedCard {view} {ownPeerId} {card} {attachedId} {isReactions} {attachedHeld} />
      {/each}
    </ul>
  {/if}
</section>
