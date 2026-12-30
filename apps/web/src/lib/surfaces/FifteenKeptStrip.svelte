<script lang="ts">
  // The cards I kept back from the group: they stayed with me and show in a read-only strip.
  import type { FlowView } from '@libcon/agent-peer';
  import { UsersRound } from '@lucide/svelte';

  import AudienceTag from '#lib/surfaces/AudienceTag.svelte';
  import RelayedBy from '#lib/RelayedBy.svelte';
  import CardSource from '#lib/notes/CardSource.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { inkOfCard, tiltOf } from './board';
  import { NOTES_ID, SHARED_STATUS } from './fifteen';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  interface Props {
    readonly view: FlowView;
    readonly consulting: boolean;
    readonly kept: FlowView['myNotesBoard'];
    readonly keptNote: string;
  }

  let { view, consulting, kept, keptNote }: Props = $props();

  const actions = useRoomActions();
</script>

{#if kept.length > 0}
  <section class="fifteen-kept" data-testid="fifteen-kept" aria-label="Kept with you">
    <h3 class="fifteen-label">Kept with you</h3>
    <p class="fifteen-kept-note">{keptNote}</p>
    <ul class="fifteen-kept-list">
      {#each kept as card (card.noteId)}
        {@const symbols = symbolsOf(card.text)}
        <li class="fifteen-kept-item">
          <article
            class="sticky-note wall-note held"
            data-testid="fifteen-kept-card"
            data-note={card.noteId}
            data-note-id={card.noteId}
            style:background={inkOfCard(card, view.roster)}
            style:--tilt="{tiltOf(card.noteId)}deg"
          >
            {#if symbols !== null}
              <p class="note-text symbol-text">
                <span class="symbol-glyphs" aria-hidden="true">
                  {#each symbols as symbol, symbolIndex (symbolIndex)}<span>{symbol}</span>{/each}
                </span>
                <span class="sr-only">{card.text}</span>
              </p>
            {:else}
              <p class="note-text">{card.text}</p>
            {/if}
            {#if card.source !== undefined}
              <CardSource source={card.source} />
            {/if}
            <footer class="note-foot">
              <span class="note-author">{card.ownerName}</span>
              <RelayedBy name={card.relayedBy} />
              <AudienceTag audience="you" testId="fifteen-kept-private" />
            </footer>
            {#if consulting}
              <div class="note-strip">
                <button
                  type="button"
                  class="note-choice"
                  data-testid="fifteen-kept-bring"
                  data-note={card.noteId}
                  onclick={(event) => {
                    event.stopPropagation();
                    actions.dispatch(build.markNote(NOTES_ID, card.noteId, SHARED_STATUS));
                  }}
                >
                  <UsersRound size={15} strokeWidth={1.5} aria-hidden="true" />
                  <span>Bring to my group</span>
                </button>
              </div>
            {/if}
          </article>
        </li>
      {/each}
    </ul>
  </section>
{/if}

<style>
  .fifteen-label {
    font-size: 0.75rem;
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
  .fifteen-kept {
    display: grid;
    gap: 0.5rem;
  }
  .fifteen-kept-note {
    margin: 0;
    font-size: 0.75rem;
    opacity: 0.75;
  }
  .fifteen-kept-list {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .fifteen-kept-item {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    width: min(100%, var(--note-w));
    min-width: 0;
  }
  :global(.fifteen-card[data-column]) .fifteen-kept-list {
    display: grid;
    grid-template-columns: repeat(auto-fill, min(100%, var(--note-col-w)));
    grid-auto-rows: max-content;
    align-items: start;
    gap: 0.75rem;
  }
  :global(.fifteen-card[data-column]) .fifteen-kept-item {
    width: min(100%, var(--note-col-w));
  }
</style>
