<script lang="ts">
  // The hanging notes on one fixed-board card (Ecocycle's first steps, the strategies'
  // activities): its existing notes listed with an author's remove control, and the inline
  // field where its author writes another. The board says which card and artifact a note
  // belongs to; this component owns the open field and its unsent text.
  import type { Attachment } from 'svelte/attachments';

  import RelayedBy from '#lib/RelayedBy.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { inkOfCard, tiltOf, type BoardCard } from './board';
  import { autoList } from './motion';
  import type { AttachmentDeclaration } from './template';
  import type { FlowView } from '@libcon/agent-peer';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly attach: AttachmentDeclaration;
    readonly card: BoardCard;
    readonly steps: readonly BoardCard[];
    readonly canAttach: boolean;
  }

  let { view, ownPeerId, attach, card, steps, canAttach }: Props = $props();

  const actions = useRoomActions();
  let attaching = $state(false);
  let stepDraft = $state('');

  function postStep(): void {
    const text = stepDraft.trim();
    if (text === '' || !canAttach) return;
    actions.saveNote(attach.notesId, text, card.noteId);
    stepDraft = '';
    attaching = false;
  }

  function stepKey(event: KeyboardEvent): void {
    // The card's own keys (Enter edits, arrows move, Delete tears) stay off this field.
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      postStep();
    } else if (event.key === 'Escape') {
      attaching = false;
    }
  }

  const focusOnMount: Attachment<HTMLInputElement> = (node) => {
    node.focus();
  };
</script>

{#if steps.length > 0}
  <ul class="first-steps" aria-label={attach.label} {@attach autoList}>
    {#each steps as step (step.noteId)}
      {@const stepSymbols = symbolsOf(step.text)}
      <li
        class="first-step note-face"
        data-testid="first-step"
        data-note={step.noteId}
        data-note-id={step.noteId}
        style:background={inkOfCard(step, view.roster)}
        style:--tilt="{tiltOf(step.noteId)}deg"
      >
        <span class="first-step-text note-text">
          {#if stepSymbols}
            <span class="note-symbol" aria-hidden="true">{stepSymbols.join(' ')}</span>
            <span class="sr-only">{step.text}</span>
          {:else}
            {step.text}
          {/if}
        </span>
        <span class="note-foot first-step-by">
          <span class="note-author">{step.ownerName}</span>
          <RelayedBy name={step.relayedBy} />
        </span>
        {#if step.owner === ownPeerId}
          <button
            type="button"
            class="btn btn-ghost btn-xs btn-circle"
            data-testid="first-step-remove"
            aria-label="Remove this {attach.label.toLowerCase()}"
            onkeydown={(event) => event.stopPropagation()}
            onclick={(event) => {
              event.stopPropagation();
              actions.dispatch(build.deleteNote(step.artifactId, step.noteId));
            }}
          >
            <svg
              viewBox="0 0 24 24"
              class="size-3"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        {/if}
      </li>
    {/each}
  </ul>
{/if}
{#if canAttach}
  {#if attaching}
    <input
      class="input input-sm mt-1 w-full"
      data-testid="first-step-input"
      data-note-composer={attach.notesId}
      data-participate
      placeholder="{attach.label}… Enter adds it"
      maxlength="2000"
      bind:value={stepDraft}
      onkeydown={stepKey}
      onclick={(event) => event.stopPropagation()}
      onblur={() => {
        if (stepDraft.trim() === '') attaching = false;
      }}
      {@attach focusOnMount}
    />
  {:else}
    <button
      type="button"
      class="btn btn-xs btn-outline mt-1"
      data-testid="first-step-add"
      onkeydown={(event) => event.stopPropagation()}
      onclick={(event) => {
        event.stopPropagation();
        attaching = true;
        stepDraft = '';
      }}
    >
      <svg
        viewBox="0 0 24 24"
        class="size-3"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        aria-hidden="true"
      >
        <path d="M12 5v14M5 12h14" />
      </svg>
      {attach.label}
    </button>
  {/if}
{/if}
