<script lang="ts">
  // Fold one of my cards into another card that says the same thing (ADR 0080). Only my own
  // card can fold, so the panel offers it only when I have a card and someone else's is there.
  import type { FoldedCardView } from '@libcon/agent-peer';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  interface FoldCard {
    readonly noteId: string;
    readonly owner: string;
    readonly ownerName: string;
    readonly text: string;
    /** What others already folded into it. */
    readonly folded?: readonly FoldedCardView[] | undefined;
  }

  interface Props {
    readonly artifactId: string;
    readonly cards: readonly FoldCard[];
    readonly ownPeerId: string;
    /** What one card is called on this board ("option", "proposal"). */
    readonly noun: string;
  }

  let { artifactId, cards, ownPeerId, noun }: Props = $props();
  const actions = useRoomActions();

  const mine = $derived(cards.filter((card) => card.owner === ownPeerId));
  let from = $state('');
  let into = $state('');
  const fromId = $derived(
    mine.some((card) => card.noteId === from) ? from : (mine[0]?.noteId ?? ''),
  );
  const targets = $derived(cards.filter((card) => card.noteId !== fromId));
  const intoId = $derived(
    targets.some((card) => card.noteId === into) ? into : (targets[0]?.noteId ?? ''),
  );

  /** What already sits on each card: words that go along, and words mine would join. */
  const along = $derived(cards.find((card) => card.noteId === fromId)?.folded ?? []);
  const there = $derived(targets.find((card) => card.noteId === intoId)?.folded ?? []);

  function short(text: string): string {
    return text.length > 60 ? `${text.slice(0, 57)}…` : text;
  }

  function fold(event: SubmitEvent): void {
    event.preventDefault();
    if (fromId === '' || intoId === '') return;
    actions.dispatch(build.foldNote(artifactId, fromId, intoId));
    from = '';
    into = '';
  }
</script>

{#snippet words(title: string, folded: readonly FoldedCardView[], testId: string)}
  {#if folded.length > 0}
    <div class="text-sm" data-testid={testId}>
      <p class="font-semibold">{title}</p>
      <ul class="m-0 list-disc pl-5">
        {#each folded as entry (entry.noteId)}
          <li>{entry.ownerName}: {entry.text}</li>
        {/each}
      </ul>
    </div>
  {/if}
{/snippet}

{#if mine.length > 0 && targets.length > 0}
  <details class="fold-panel" data-testid="fold-panel" data-artifact={artifactId}>
    <summary>Does your {noun} say the same as another?</summary>
    <form class="flex flex-col gap-2 pt-2" onsubmit={fold}>
      <p class="text-sm text-base-content/70">
        Fold yours into it: your card leaves, and your words stay on the other card, with any
        questions asked about it. Fold before dots or answers are counted; they don’t move with the
        card.
      </p>
      {#if mine.length > 1}
        <label class="flex flex-col gap-1 text-sm">
          <span>Your {noun}</span>
          <select
            class="select select-sm"
            data-testid="fold-from"
            value={fromId}
            onchange={(event) => (from = event.currentTarget.value)}
          >
            {#each mine as card (card.noteId)}
              <option value={card.noteId}>{short(card.text)}</option>
            {/each}
          </select>
        </label>
      {/if}
      {@render words('Folded into yours already, so these go along:', along, 'fold-along')}
      <label class="flex flex-col gap-1 text-sm">
        <span>Says the same as</span>
        <select
          class="select select-sm"
          data-testid="fold-into"
          value={intoId}
          onchange={(event) => (into = event.currentTarget.value)}
        >
          {#each targets as card (card.noteId)}
            <option value={card.noteId}>{card.ownerName}: {short(card.text)}</option>
          {/each}
        </select>
      </label>
      {@render words('Already folded into that one:', there, 'fold-there')}
      {#if along.length > 0 || there.length > 0}
        <p class="text-sm">Fold only if all of them say the same.</p>
      {/if}
      <button type="submit" class="btn btn-sm self-start" data-testid="fold-save">
        Fold mine in
      </button>
    </form>
  </details>
{/if}
