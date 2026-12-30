<script lang="ts">
  import type { PlacementView, SealedView } from '@libcon/agent-peer';
  import { X } from '@lucide/svelte';

  import { build } from '@libcon/engine';

  import { iconClass } from '#lib/icon-roles';
  import CardSource from '#lib/notes/CardSource.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { inkOfCard, tiltOf, type InkMember } from '#lib/surfaces/board';
  import { sealedOf, sealedSentence } from '#lib/surfaces/sealed';
  import { useRoomActions } from '#lib/room-actions';

  import { percent } from './helpers';
  import NoteText from './NoteText.svelte';
  import type { NoteExpansion } from './note-expansion';

  /** One placement artifact: a labelled slider per axis for each card. */
  interface Props {
    readonly placement: PlacementView;
    /** The running structure, so the prompt card carries its category. */
    readonly structureId: string;
    readonly label: string;
    readonly sealed: readonly SealedView[];
    /** The room's replicated roster, for the author inks. */
    readonly roster?: readonly (InkMember & { readonly name?: string })[];
    readonly expansion: NoteExpansion;
  }

  let { placement, structureId, label, sealed, roster, expansion }: Props = $props();

  const actions = useRoomActions();
</script>

<section
  class="artifact flex min-w-0 flex-col gap-4"
  aria-labelledby={`zone-prompt-${placement.artifactId}:placement`}
  data-testid="placement-panel"
  data-artifact={placement.artifactId}
>
  <ZonePrompt
    {structureId}
    groupId={`${placement.artifactId}:placement`}
    {label}
    count={placement.cards.length}
  />
  {#if !placement.revealed}
    {@const heldPlacement = sealedOf(sealed, placement.artifactId)}
    <p class="text-sm opacity-75" role="status" data-testid="placement-sealed">
      {sealedSentence(heldPlacement ?? { cast: 0, reveal: 'step-end' })}
    </p>
  {/if}
  {#if placement.cards.length === 0}
    <p class="text-base-content/70" data-testid="placement-empty">Nothing to place yet.</p>
  {:else}
    <div class="note-grid placement-cards" data-testid="placement-cards">
      {#each placement.cards as card (card.noteId)}
        <div class="note-unit" data-testid="placement-card" data-note={card.noteId}>
          <article
            class="note-face panel-note min-w-0"
            data-note-id={card.noteId}
            style:background={inkOfCard(card, roster)}
            style:--tilt="{tiltOf(card.noteId)}deg"
          >
            <NoteText
              text={card.text}
              expandKey={`placement:${card.noteId}`}
              {expansion}
              testId="placement-card-text"
            />
            {#if card.source !== undefined}
              <CardSource source={card.source} />
            {/if}
            <footer class="note-foot">
              <span class="note-author">{card.ownerName}</span>
            </footer>
            <div class="note-strip">
              {#each placement.axes as axis (axis)}
                {@const spread = card.spread[axis]}
                <label class="placement-axis">
                  <span class="text-sm font-semibold">
                    {axis}
                    <span class="opacity-75" data-testid="placement-value">
                      {percent(card.mine?.[axis])}
                    </span>
                  </span>
                  <input
                    type="range"
                    class="range range-sm w-full"
                    min="0"
                    max="1"
                    step="0.01"
                    value={card.mine?.[axis] ?? 0.5}
                    aria-label={`${card.text}: ${axis}`}
                    aria-valuetext={percent(card.mine?.[axis])}
                    data-testid="placement-slider"
                    data-axis={axis}
                    onchange={(event) =>
                      actions.dispatch(
                        build.placeCard(placement.artifactId, card.noteId, {
                          [axis]: Number(event.currentTarget.value),
                        }),
                      )}
                  />
                  {#if placement.revealed && spread !== undefined && spread.count > 0}
                    <span class="text-xs opacity-75" data-testid="placement-spread">
                      {spread.count} placed, {Math.round((spread.min ?? 0) * 100)}%–{Math.round(
                        (spread.max ?? 0) * 100,
                      )}%
                    </span>
                  {/if}
                </label>
              {/each}
              {#if card.mine !== null}
                <button
                  type="button"
                  class="note-choice"
                  data-testid="placement-clear"
                  onclick={() =>
                    actions.dispatch(build.placeCard(placement.artifactId, card.noteId, null))}
                >
                  <X size={15} strokeWidth={1.75} class={iconClass('negate')} aria-hidden="true" />
                  Take my placement off
                </button>
              {/if}
            </div>
          </article>
        </div>
      {/each}
    </div>
  {/if}
</section>

<style>
  /* Cards sit several to a row on a wide board (Columns Rule); the column view swaps the track
     width for the one column card through `.note-grid`. */
  .placement-cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, min(100%, var(--note-w)));
    grid-auto-rows: max-content;
    align-items: start;
    gap: 0.75rem;
    min-width: 0;
  }
  /* The core `.note-grid` rule sits in a layer, so the column view's track width is repeated
     here: a component style (unlayered) would otherwise keep the wide view's `--note-w`. */
  :global(.stage[data-column]) .placement-cards {
    grid-template-columns: repeat(auto-fill, min(100%, var(--note-col-w)));
  }
  /* One axis row in the card's answer row: its label and value, the slider, and any spread. */
  .placement-axis {
    display: flex;
    flex: 1 1 100%;
    flex-direction: column;
    gap: 0.2rem;
    min-width: 0;
  }
</style>
