<script lang="ts">
  import type { Snippet } from 'svelte';

  /**
   * The full-bleed stage: one step owns the viewport. The field (base-100) runs edge to edge
   * with no frames between regions.
   *
   * Wide (md and up), and a landscape phone (short and at least 36rem wide):
   *                    [ top ................................. ]
   *                    [ anchor | board ................ | rail ]
   * Narrow:            [ top ]
   *                    [ board (at least 14rem, or half the screen) ]
   *                    [ anchor (at most 40dvh) ]
   *                    [ rail as a dock ]
   *
   * A landscape phone is too short to stack: the step's words take a column, so the board keeps
   * a usable height.
   *
   * `children` is the board: it fills its cell, is a size container (cqw/cqh units work for
   * anything inside it) and scrolls only when its content cannot fit. `overlay` renders above
   * everything, positioned against the stage (sheets, the facilitator's floating pill).
   */
  let {
    top,
    anchor,
    rail,
    overlay,
    children,
    label = 'Room',
    testid = 'stage',
  }: {
    top?: Snippet;
    anchor?: Snippet;
    rail?: Snippet;
    overlay?: Snippet;
    children: Snippet;
    label?: string;
    testid?: string;
  } = $props();
</script>

<div
  class="stage relative grid h-dvh w-full overflow-hidden bg-base-100 text-base-content"
  class:has-anchor={anchor !== undefined}
  class:has-rail={rail !== undefined}
  data-testid={testid}
>
  {#if top}
    <!-- Above the rail (z-20), below the sheets: the timer's popover opens over the rail. -->
    <header class="stage-top z-[25] min-w-0 px-4 pt-3 pb-2 md:px-6">
      {@render top()}
    </header>
  {/if}

  {#if anchor}
    <section
      class="stage-anchor z-10 flex min-h-0 min-w-0 flex-col overflow-y-auto"
      aria-label="Step"
    >
      <!-- Anchored low, but scrollable from the top when it is taller than its cell. -->
      <div class="mt-auto min-w-0">{@render anchor()}</div>
    </section>
  {/if}

  <main class="stage-board relative min-h-0 min-w-0 overflow-auto" aria-label={label}>
    {@render children()}
  </main>

  {#if rail}
    <div class="stage-rail z-20 min-w-0">
      {@render rail()}
    </div>
  {/if}

  {#if overlay}
    <!-- Sheets open over the board, below the top line: the time and the progress stay in
         sight while one is open. The layer itself lets every click through. -->
    <div class="stage-overlay">
      {@render overlay()}
    </div>
  {/if}
</div>

<style>
  .stage {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(min(14rem, 50dvh), 1fr) auto auto;
    grid-template-areas:
      'top'
      'board'
      'anchor'
      'rail';
  }

  .stage-top {
    grid-area: top;
  }
  .stage-anchor {
    grid-area: anchor;
    /* On a phone the anchor shares the height with the board: it never takes most of it. It
     * reads as a strip over the board's lower edge, so a board scrolled under it is clearly
     * behind it rather than cut. */
    max-height: 40dvh;
    border-top: 1px solid color-mix(in oklab, var(--color-base-content) 16%, transparent);
    border-radius: 1.25rem 1.25rem 0 0;
    box-shadow: 0 -10px 22px -8px rgb(0 0 0 / 0.22);
  }
  /* On a phone the board's composer opens the strip: the step's rule and shadow move up to the
   * composer, which stays pinned at the board's lower edge, so the composer, the prompt and the
   * step read as one strip under the board. The background bleeds to the screen edges as ink
   * (border-image outset), which adds no scroll width. */
  .stage-board :global(:is(.board-composer, .spec-composer)) {
    position: sticky;
    bottom: 0;
    z-index: 6;
    border-image-source: linear-gradient(
      to bottom,
      transparent,
      rgb(0 0 0 / 0.12) calc(1.25rem - 1px),
      color-mix(in oklab, var(--color-base-content) 16%, transparent) calc(1.25rem - 1px) 1.25rem,
      var(--color-base-100) 1.25rem
    );
    border-image-slice: 0 fill;
    border-image-outset: 2rem 100vw 0.75rem;
  }
  .stage:has(.stage-board :global(:is(.board-composer, .spec-composer))) .stage-anchor {
    border-top: 0;
    box-shadow: none;
  }
  .stage-board {
    grid-area: board;
    container-type: size;
    container-name: board;
  }
  .stage-rail {
    grid-area: rail;
  }
  .stage-overlay {
    grid-column: 1 / -1;
    grid-row: 2 / 4;
    position: relative;
    z-index: 30;
    pointer-events: none;
  }
  .stage-overlay > :global(*) {
    pointer-events: auto;
  }

  /* Wide: the step's words take a column at the left, the board takes the rest, the rail
   * stands at the right edge. A missing anchor or rail gives its width back to the board. A
   * landscape phone (short, at least 36rem wide) gets the same arrangement, so its board keeps
   * a usable height; there the composer stays pinned at the board's lower edge. */
  @media (min-width: 36rem) and (max-height: 500px), (min-width: 48rem) {
    .stage {
      grid-template-columns: minmax(0, 1fr) var(--spacing-rail);
      grid-template-rows: auto minmax(0, 1fr);
      grid-template-areas:
        'top top'
        'board rail';
    }
    .stage-anchor {
      max-height: none;
      border-top: 0;
      border-radius: 0;
      box-shadow: none;
    }
    .stage-overlay {
      grid-row: 2 / 3;
    }
    .stage.has-anchor {
      grid-template-columns: clamp(17rem, 28vw, 27rem) minmax(0, 1fr) var(--spacing-rail);
      grid-template-areas:
        'top top top'
        'anchor board rail';
    }
    .stage:not(.has-rail) {
      grid-template-columns: minmax(0, 1fr);
      grid-template-areas:
        'top'
        'board';
    }
    .stage.has-anchor:not(.has-rail) {
      grid-template-columns: clamp(17rem, 28vw, 27rem) minmax(0, 1fr);
      grid-template-areas:
        'top top'
        'anchor board';
    }
  }
  /* A landscape phone's rail is a column at the right edge, not a dock: the items stack, so each
   * label gets the rail's width instead of a fifth of it. */
  @media (min-width: 36rem) and (max-height: 500px) and (max-width: 47.99rem) {
    .stage-rail :global(nav) {
      flex-direction: column;
      justify-content: center;
      align-items: center;
      gap: 0.25rem;
      height: 100%;
      border-top: 0;
    }
    .stage-rail :global(.rail-item) {
      flex: none;
    }
    .stage-rail :global(.rail-item > span:first-child) {
      width: 2.25rem;
      height: 2.25rem;
    }
  }
  /* A board with room for its composer beside the step keeps the composer in its flow. */
  @media (min-width: 48rem) {
    .stage-board :global(:is(.board-composer, .spec-composer)) {
      position: static;
      border-image-source: none;
    }
  }
</style>
