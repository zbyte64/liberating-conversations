<script lang="ts">
  // The share step's own next step: my one commitment card, editable in place.
  import { tick } from 'svelte';
  import type { FlowView } from '@libcon/agent-peer';

  import { symbolsOf } from '#lib/notes/symbol';
  import { inkOfCard, tiltOf } from './board';
  import { NEXT_ID } from './fifteen';
  import { submitOnEnter } from './interaction/keyboard';
  import { useRoomActions } from '#lib/room-actions';

  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly myNext: FlowView['artifacts'][number] | undefined;
    readonly nextText: string;
    readonly ownName: string;
    readonly placeholder: string;
  }

  let { view, ownPeerId, myNext, nextText, ownName, placeholder }: Props = $props();

  const actions = useRoomActions();

  let nextDraft = $state('');
  let editingNext = $state(false);
  const writingNext = $derived(nextText === '' || editingNext);
  /** True after saving my next step, until its card renders and Edit can take focus. */
  let focusSaved = $state(false);
  let editButton = $state<HTMLButtonElement | null>(null);

  $effect(() => {
    if (!focusSaved || writingNext) return;
    focusSaved = false;
    void tick().then(() => editButton?.focus());
  });

  function startEditing(): void {
    nextDraft = nextText;
    editingNext = true;
  }

  function saveNext(): void {
    const text = nextDraft.trim();
    if (text === '') return;
    actions.saveNote(NEXT_ID, text);
    nextDraft = '';
    editingNext = false;
    focusSaved = true;
  }

  function nextKey(event: KeyboardEvent): void {
    if (submitOnEnter(event)) return;
    if (event.key === 'Escape' && nextText !== '') editingNext = false;
  }
</script>

<div class="fifteen-next">
  <h4 class="fifteen-label">My next step</h4>
  {#if writingNext}
    <form
      class="board-composer"
      onsubmit={(event) => {
        event.preventDefault();
        saveNext();
      }}
    >
      <textarea
        class="textarea"
        data-testid="next-step-input"
        bind:value={nextDraft}
        {placeholder}
        maxlength="240"
        rows="2"
        onkeydown={nextKey}></textarea>
    </form>
  {:else}
    {@const nextSymbols = symbolsOf(nextText)}
    <article
      class="sticky-note fifteen-next-card"
      data-testid="fifteen-next-step"
      data-note={myNext?.noteId ?? 'next-step'}
      data-note-id={myNext?.noteId ?? 'next-step'}
      style:background={inkOfCard(myNext ?? { owner: ownPeerId }, view.roster)}
      style:--tilt="{tiltOf(myNext?.noteId ?? 'next-step')}deg"
    >
      {#if nextSymbols !== null}
        <p class="note-text symbol-text">
          <span class="symbol-glyphs" aria-hidden="true">
            {#each nextSymbols as symbol, symbolIndex (symbolIndex)}<span>{symbol}</span>{/each}
          </span>
          <span class="sr-only">{nextText}</span>
        </p>
      {:else}
        <p class="note-text">{nextText}</p>
      {/if}
      <footer class="note-foot">
        <span class="note-author">{ownName}</span>
      </footer>
    </article>
    <div class="note-strip">
      <button
        bind:this={editButton}
        type="button"
        class="btn btn-sm"
        data-testid="next-step-edit"
        onclick={startEditing}
      >
        Edit
      </button>
    </div>
  {/if}
</div>

<style>
  .fifteen-label {
    font-size: 0.75rem;
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
  .fifteen-next {
    display: grid;
    gap: 0.75rem;
  }
  .fifteen-next-card {
    max-width: 24rem;
  }
  :global(.fifteen-card[data-column]) .btn {
    min-height: 2.75rem;
  }
  @media (pointer: coarse) {
    .btn {
      min-height: 2.75rem;
    }
  }
</style>
