<script lang="ts">
  // The clarifying-questions / quick-reactions step: each proposal with its attached notes.
  // From 48rem up each card owns its composer and draft. On a phone the step has one writing
  // composer (DESIGN.md The Dock Rule): it docks at the board's lower edge with a "Hang on"
  // picker naming the proposals, and the cards keep only their reply fields in flow.
  import { Plus } from '@lucide/svelte';
  import type { ArtifactView, FlowView } from '@libcon/agent-peer';
  import { untrack } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';

  import { useRoomActions } from '#lib/room-actions';
  import { submitOnEnter } from './interaction/keyboard';
  import VerdictAttachedCard from './VerdictAttachedCard.svelte';
  import { attachedNotesOf } from './verdict-view';

  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly proposalCards: readonly ArtifactView[];
    readonly attachedId: string;
    readonly isReactions: boolean;
    readonly attachedHeld: boolean;
    /** True in the column view, where each proposal takes its own row. */
    readonly column: boolean;
  }

  let { view, ownPeerId, proposalCards, attachedId, isReactions, attachedHeld, column }: Props =
    $props();

  const actions = useRoomActions();
  /** Below 48rem the step's one composer docks (the stage's phone rule). */
  const phone = new MediaQuery('(max-width: 47.99rem)');

  /** Whether this person may hang another note on one proposal. */
  function canPostOn(card: ArtifactView): boolean {
    if (isReactions || !attachedHeld) return true;
    return attachedNotesOf(view.artifacts, attachedId, card.noteId ?? '').some(
      (entry) => entry.note.owner === ownPeerId,
    );
  }

  const targets = $derived(proposalCards.filter((card) => canPostOn(card)));
  let targetId = $state<string | undefined>(undefined);
  const target = $derived(targets.find((card) => card.noteId === targetId) ?? targets[0]);
  let draft = $state('');
  let previousStep = untrack(() => view.stepId);
  $effect(() => {
    if (view.stepId === previousStep) return;
    previousStep = view.stepId;
    targetId = undefined;
    draft = '';
  });

  function add(event: SubmitEvent): void {
    event.preventDefault();
    const text = draft.trim();
    if (text === '' || target === undefined) return;
    actions.saveNote(attachedId, text, target.noteId ?? '');
    draft = '';
  }
</script>

<section class="attached-proposals flex min-w-0 flex-col gap-3" data-testid="attached-proposals">
  {#if proposalCards.length === 0}
    <p class="text-base-content/70" data-testid="verdict-empty">
      Nothing to decide yet. Proposals appear here when someone writes one.
    </p>
  {:else}
    <!-- First in the reading order, so the step's writing field leads its reply fields; ordered
         last on screen, where it docks. -->
    {#if phone.current && target !== undefined}
      <form
        class="board-composer note-composer attached-composer"
        data-testid="attached-form"
        data-note={target.noteId}
        onsubmit={add}
      >
        {#if targets.length > 1}
          <label class="attached-target">
            <span class="label-caps text-base-content/70">Hang on</span>
            <select
              class="select select-sm min-w-0 flex-1"
              data-testid="attached-target"
              value={target.noteId}
              onchange={(event) => (targetId = (event.currentTarget as HTMLSelectElement).value)}
            >
              {#each targets as card (card.noteId)}
                <option value={card.noteId}>{card.text}</option>
              {/each}
            </select>
          </label>
        {/if}
        <label class="attached-field">
          <span class="sr-only">
            {isReactions ? 'Reaction' : 'Question'} for {target.text}
          </span>
          <textarea
            class="textarea max-h-32 min-h-12 w-full [field-sizing:content] text-base"
            rows="1"
            maxlength="2000"
            placeholder={isReactions
              ? 'A few sentences on how it lands…'
              : 'What do you need to know?'}
            data-testid="attached-input"
            data-participate
            data-note={target.noteId}
            data-note-composer={attachedId}
            bind:value={draft}
            onkeydown={submitOnEnter}></textarea>
        </label>
        <button
          type="submit"
          class="btn btn-primary btn-circle"
          aria-label={isReactions ? 'Add reaction' : 'Add question'}
          data-testid="attached-save"
          disabled={draft.trim() === ''}
        >
          <Plus size={20} aria-hidden="true" />
        </button>
      </form>
    {/if}
    <p class="text-sm opacity-75" data-testid="attached-prompt">
      {isReactions
        ? 'Write a few sentences on how each proposal lands. Reactions open together when the step ends.'
        : 'Hang your question on the proposal; the proposal’s author answers under it.'}
    </p>
    <ul class="verdict-list" class:column>
      {#each proposalCards as card (card.noteId)}
        <VerdictAttachedCard
          {view}
          {card}
          {attachedId}
          {isReactions}
          canPost={!phone.current && canPostOn(card)}
        />
      {/each}
    </ul>
  {/if}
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
  .verdict-list.column {
    grid-template-columns: minmax(0, 1fr);
  }
  /* The docked composer: the picker takes its own row, then the field and the round +. */
  .attached-composer {
    order: 1;
    flex-wrap: wrap;
  }
  .attached-target {
    display: flex;
    flex: 1 0 100%;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }
  /* A proposal is a sentence: the picker shows its start and never runs under the arrow. */
  .attached-target select {
    appearance: none;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .attached-field {
    display: flex;
    flex: 1 1 0;
    min-width: 0;
  }
</style>
