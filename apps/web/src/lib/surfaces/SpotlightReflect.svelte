<script lang="ts">
  // Reflect: one sentence of my challenge, with a ready toggle so the facilitator can see who
  // volunteers to be a client, plus any challenge carried in from an earlier structure.
  import type { FlowView } from '@libcon/agent-peer';

  import { Check } from '@lucide/svelte';
  import NoteReactions from '#lib/notes/NoteReactions.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { noteTarget } from '#lib/prompt-answers';
  import { getUndoContext } from '#lib/ui/undo.svelte';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { inkOfCard, tiltOf, type BoardCard } from './board';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  interface Props {
    readonly view: FlowView;
    readonly own: BoardCard | undefined;
    readonly carriedChallenges: readonly BoardCard[];
  }

  let { view, own, carriedChallenges }: Props = $props();

  const actions = useRoomActions();
  const undo = getUndoContext();
  const column = $derived(viewPrefs.column);
  const challengePlaceholder = $derived(
    column
      ? 'My challenge, in a sentence or two…'
      : 'My challenge, in a sentence or two… Enter to save',
  );

  let draft = $state<string | null>(null);

  function saveChallenge(event: SubmitEvent): void {
    event.preventDefault();
    const text = (draft ?? own?.text ?? '').trim();
    if (text === '') return;
    if (own?.noteId !== undefined) {
      const previous = own.text;
      const noteId = own.noteId;
      actions.dispatch(build.editNote('challenge', noteId, text));
      if (previous !== text) {
        undo?.push({
          label: 'Undo: edit challenge',
          undo: () => actions.dispatch(build.editNote('challenge', noteId, previous)),
        });
      }
    } else {
      actions.saveNote('challenge', text);
    }
    draft = null;
  }

  function toggleReady(checked: boolean): void {
    if (own?.noteId === undefined) return;
    const noteId = own.noteId;
    const before = own.status === 'ready' ? 'ready' : null;
    actions.dispatch(build.markNote('challenge', noteId, checked ? 'ready' : null));
    undo?.push({
      label: 'Undo: ready',
      undo: () => actions.dispatch(build.markNote('challenge', noteId, before)),
    });
  }
</script>

<section class="spot-reflect" data-testid="spotlight-reflect">
  <form class="spot-form" onsubmit={saveChallenge}>
    <label class="spot-field">
      <span class="sr-only">My challenge</span>
      <textarea
        class="textarea"
        data-testid="spotlight-challenge-input"
        data-participate
        data-note-composer={own?.noteId === undefined ? 'challenge' : undefined}
        data-note-edit={own?.noteId === undefined ? undefined : ''}
        placeholder={challengePlaceholder}
        value={draft ?? own?.text ?? ''}
        oninput={(event) => (draft = event.currentTarget.value)}
        onkeydown={(event) => {
          if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
          event.preventDefault();
          event.currentTarget.form?.requestSubmit();
        }}
        maxlength="2000"
        rows="1"></textarea>
    </label>
    <button
      type="submit"
      class="btn btn-primary btn-circle"
      aria-label="Save my challenge"
      data-testid="spotlight-challenge-save"
    >
      <Check size={20} aria-hidden="true" />
    </button>
  </form>
  {#if own?.noteId !== undefined}
    <label class="spot-ready">
      <input
        type="checkbox"
        class="checkbox"
        data-testid="spotlight-ready"
        checked={own.status === 'ready'}
        onchange={(event) => toggleReady(event.currentTarget.checked)}
      />
      Ready to be a client
    </label>
  {/if}
  {#if carriedChallenges.length > 0}
    <div class="spot-carried" data-testid="spotlight-carried">
      <p class="label-caps opacity-75">Brought from an earlier structure</p>
      {#each carriedChallenges as card (card.noteId)}
        {@const cardSymbols = symbolsOf(card.text)}
        <article
          class="spot-carried-card note-face"
          data-testid="spotlight-carried-challenge"
          data-note={card.noteId}
          data-note-id={card.noteId}
          style:background={inkOfCard(card, view.roster)}
          style:--tilt="{tiltOf(card.noteId)}deg"
        >
          {#if cardSymbols !== null}
            <p class="note-text symbol-text">
              <span class="symbol-glyphs" aria-hidden="true">
                {#each cardSymbols as symbol, symbolIndex (symbolIndex)}
                  <span>{symbol}</span>
                {/each}
              </span>
              <span class="sr-only">{card.text}</span>
            </p>
          {:else}
            <p class="note-text">{card.text}</p>
          {/if}
          <footer class="note-foot">
            <span class="note-author">{card.ownerName}</span>
            <NoteReactions
              target={noteTarget(card.noteId)}
              about={`${card.ownerName}'s challenge`}
            />
          </footer>
        </article>
      {/each}
    </div>
  {/if}
</section>

<style>
  /* Reflect is one sentence: the composer sits in the middle of the board, nothing else. */
  .spot-reflect {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 0.9rem;
    flex: 1;
    width: min(100%, 42rem);
    margin-inline: auto;
  }
  .spot-form {
    display: flex;
    align-items: flex-end;
    gap: 0.5rem;
  }
  .spot-field {
    flex: 1;
    min-width: 0;
  }
  .spot-field .textarea {
    width: 100%;
    min-height: 3rem;
    max-height: 10rem;
    field-sizing: content;
    font-size: 1.125rem;
    resize: none;
  }
  .spot-carried {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    font-size: 0.875rem;
  }
  .spot-carried p {
    margin: 0;
  }
  .spot-carried-card {
    opacity: 0.95;
  }
  .spot-ready {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    align-self: flex-start;
  }
</style>
