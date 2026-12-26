<script lang="ts">
  // The share step's own next step: my one commitment card; its text is the edit button.
  import { tick } from 'svelte';
  import type { FlowView } from '@libcon/agent-peer';

  import FaceText from '#lib/notes/FaceText.svelte';
  import NoteReactions from '#lib/notes/NoteReactions.svelte';
  import { noteTarget } from '#lib/prompt-answers';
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
  const writingNext = $derived(nextText === '');
  /** True after the first save, until its card renders and its face can take focus. */
  let focusSaved = $state(false);
  let face = $state<{ focus: () => void } | undefined>(undefined);

  $effect(() => {
    if (!focusSaved || writingNext) return;
    focusSaved = false;
    void tick().then(() => face?.focus());
  });

  function saveNext(): void {
    const text = nextDraft.trim();
    if (text === '') return;
    actions.saveNote(NEXT_ID, text);
    nextDraft = '';
    focusSaved = true;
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
        data-participate
        bind:value={nextDraft}
        {placeholder}
        maxlength="240"
        rows="2"
        onkeydown={submitOnEnter}></textarea>
    </form>
  {:else}
    <article
      class="sticky-note fifteen-next-card"
      data-testid="fifteen-next-step"
      data-note={myNext?.noteId ?? 'next-step'}
      data-note-id={myNext?.noteId ?? 'next-step'}
      style:background={inkOfCard(myNext ?? { owner: ownPeerId }, view.roster)}
      style:--tilt="{tiltOf(myNext?.noteId ?? 'next-step')}deg"
    >
      <FaceText
        bind:this={face}
        text={nextText}
        editable
        participate
        label="my next step"
        editTestId="next-step-edit"
        inputTestId="next-step-input"
        maxlength={240}
        onSave={(text) => actions.saveNote(NEXT_ID, text)}
      />
      <footer class="note-foot">
        <span class="note-author">{ownName}</span>
        {#if myNext?.noteId !== undefined}
          <NoteReactions target={noteTarget(myNext.noteId)} about={`${ownName}'s next step`} />
        {/if}
      </footer>
    </article>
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
</style>
