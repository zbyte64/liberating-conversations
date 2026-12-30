<script lang="ts">
  // One part card in the bundle board's Parts lane (ADR 0074 §2). It is a dnd-kit draggable
  // (dropping it on a bundle joins the two), its body is a button that selects the part for
  // the keyboard path, and a selected part opens the "Add to bundle…" menu of the wholes.
  import { createDraggable } from '@dnd-kit/svelte';

  import CardSource from '#lib/notes/CardSource.svelte';

  import { inkOfCard, tiltOf, type InkMember } from './board';
  import { bundleCountLabel, type BundleAddTarget, type BundleCard } from './bundle-board';

  interface Props {
    readonly card: BundleCard;
    readonly roster: readonly InkMember[];
    readonly bundleCount: number;
    readonly selected: boolean;
    /** True when this viewer may bundle (the part can be dragged and can open its menu). */
    readonly movable: boolean;
    readonly targets: readonly BundleAddTarget[];
    readonly onselect: () => void;
    readonly onadd: (wholeId: string) => void;
  }

  let { card, roster, bundleCount, selected, movable, targets, onselect, onadd }: Props = $props();

  const draggable = createDraggable({
    get id() {
      return `part:${card.noteId}`;
    },
  });

  function pick(wholeId: string, select: HTMLSelectElement): void {
    select.value = '';
    if (wholeId !== '') onadd(wholeId);
  }
</script>

<article
  class="note-face panel-note bundle-part-card"
  class:selected
  class:dragging={draggable.isDragging}
  data-testid="bundle-part"
  data-note={card.noteId}
  data-owner={card.owner}
  style:background={inkOfCard(card, roster)}
  style:--tilt="{tiltOf(card.noteId)}deg"
  {@attach movable ? draggable.attach : undefined}
>
  {#if movable}
    <button
      type="button"
      class="note-body bundle-part-body"
      data-testid="bundle-part-select"
      aria-pressed={selected}
      onclick={onselect}
    >
      <span class="note-text">{card.text}</span>
    </button>
  {:else}
    <p class="note-text" data-testid="bundle-part-text">{card.text}</p>
  {/if}
  <CardSource source={card.source} />
  <footer class="note-foot">
    <span class="note-author">{card.ownerName}</span>
    <span class="bundle-count" data-testid="bundle-part-count">
      {bundleCountLabel(bundleCount)}
    </span>
  </footer>
  {#if selected && movable}
    <div class="bundle-add" data-testid="bundle-add">
      {#if targets.length === 0}
        <p class="bundle-add-empty">No bundles yet.</p>
      {:else}
        <label class="bundle-add-label">
          <span class="label-caps">Add to bundle…</span>
          <select
            class="select select-sm"
            data-testid="bundle-add-menu"
            aria-label="Add to bundle…"
            value=""
            onchange={(event) => pick(event.currentTarget.value, event.currentTarget)}
          >
            <option value="" disabled>Choose a bundle…</option>
            {#each targets as target (target.noteId)}
              <option value={target.noteId} disabled={target.disabled}>{target.label}</option>
            {/each}
          </select>
        </label>
      {/if}
    </div>
  {/if}
</article>

<style>
  .bundle-part-card {
    width: 100%;
  }
  .bundle-part-card.selected {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
  .bundle-part-card.dragging {
    opacity: 0.6;
  }
  .bundle-part-body {
    width: 100%;
    padding-right: 0;
  }
  .bundle-count {
    margin-left: auto;
    padding: 0.1rem 0.45rem;
    border-radius: 999px;
    background: color-mix(in oklab, var(--color-ink-text) 12%, transparent);
    white-space: nowrap;
  }
  .bundle-add {
    margin-top: 0.15rem;
    padding-top: 0.45rem;
    border-top: 1px solid color-mix(in oklab, var(--color-ink-text) 24%, transparent);
  }
  .bundle-add-label {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    min-width: 0;
    font-size: 0.75rem;
  }
  .bundle-add-label .select {
    flex: 1 1 10rem;
    min-width: 0;
  }
  .bundle-add-empty {
    margin: 0;
    font-size: 0.8rem;
    opacity: 0.8;
  }
</style>
