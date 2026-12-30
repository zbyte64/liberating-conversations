<script lang="ts">
  // The hanging notes on one fixed-board card (Ecocycle's first steps, the strategies'
  // activities): its existing notes listed with an author's remove control, and the inline
  // field where its author writes another. The board says which card and artifact a note
  // belongs to; this component owns the open field and its unsent text.
  //
  // On a diagram (`folded`) the card is compact, so the notes fold behind a toggle that says how
  // many hang there; the card's author sees the list open once they add one.
  import type { Attachment } from 'svelte/attachments';

  import CardSource from '#lib/notes/CardSource.svelte';
  import NoteTear from '#lib/notes/NoteTear.svelte';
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
    /** The card is compact on a diagram: its notes fold behind a count. */
    readonly folded: boolean;
  }

  let { view, ownPeerId, attach, card, steps, canAttach, folded }: Props = $props();

  const actions = useRoomActions();
  let attaching = $state(false);
  let stepDraft = $state('');
  let open = $state(false);
  const listId = $props.id();
  const shown = $derived(!folded || open);

  function postStep(): void {
    const text = stepDraft.trim();
    if (text === '' || !canAttach) return;
    actions.saveNote(attach.notesId, text, card.noteId);
    stepDraft = '';
    attaching = false;
    open = true;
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

<!-- Folded, the toggle and the add button head the strip so the list opens under them; open,
     the add button follows the list as before. -->
{#snippet bar()}
  <div class="first-steps-bar">
    {#if folded && steps.length > 0}
      <button
        type="button"
        class="btn btn-xs"
        class:btn-active={open}
        data-testid="first-steps-toggle"
        aria-expanded={open}
        aria-controls={listId}
        onkeydown={(event) => event.stopPropagation()}
        onclick={(event) => {
          event.stopPropagation();
          open = !open;
        }}
      >
        {attach.label} ({steps.length})
      </button>
    {/if}
    {#if canAttach && !attaching}
      <button
        type="button"
        class="btn btn-xs btn-outline"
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
        <!-- Folded beside its count the + says it; the name stays for a screen reader. -->
        <span class:sr-only={folded && steps.length > 0}>{attach.label}</span>
      </button>
    {/if}
  </div>
{/snippet}

{#if folded && (steps.length > 0 || (canAttach && !attaching))}
  {@render bar()}
{/if}
{#if steps.length > 0}
  <ul class="first-steps" id={listId} aria-label={attach.label} hidden={!shown} {@attach autoList}>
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
        {#if step.source !== undefined}
          <CardSource source={step.source} />
        {/if}
        <span class="note-foot first-step-by">
          <span class="note-author">{step.ownerName}</span>
          <RelayedBy name={step.relayedBy} />
        </span>
        {#if step.owner === ownPeerId}
          <NoteTear
            note={step.noteId}
            testId="first-step-remove"
            label="Remove this {attach.label.toLowerCase()}"
            tip="Remove"
            onTear={() => actions.dispatch(build.deleteNote(step.artifactId, step.noteId))}
          />
        {/if}
      </li>
    {/each}
  </ul>
{/if}
{#if !folded && canAttach && !attaching}
  {@render bar()}
{/if}
{#if canAttach && attaching}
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
{/if}
