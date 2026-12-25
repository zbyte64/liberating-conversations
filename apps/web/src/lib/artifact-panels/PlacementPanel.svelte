<script lang="ts">
  import type { PlacementView, SealedView } from '@libcon/agent-peer';

  import { build } from '@libcon/engine';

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
          <footer class="note-foot">
            <span class="note-author">{card.ownerName}</span>
          </footer>
        </article>
        <div class="note-strip">
          {#each placement.axes as axis (axis)}
            {@const spread = card.spread[axis]}
            <label class="flex min-w-0 flex-col gap-1">
              <span class="text-sm font-semibold">
                {axis}
                <span class="text-base-content/70" data-testid="placement-value">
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
            <p>
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                data-testid="placement-clear"
                onclick={() =>
                  actions.dispatch(build.placeCard(placement.artifactId, card.noteId, null))}
              >
                Take my placement off
              </button>
            </p>
          {/if}
        </div>
      </div>
    {/each}
  {/if}
</section>
