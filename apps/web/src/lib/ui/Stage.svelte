<script lang="ts">
  import type { Snippet } from 'svelte';

  import { viewPrefs } from '#lib/ui/view-prefs.svelte';

  /**
   * The full-bleed stage: one step owns the viewport. The field (base-100) runs edge to edge
   * with no frames between regions.
   *
   * Wide (md and up):  [ top ................................. ]
   *                    [ anchor | board ................ | rail ]
   *                    [ dock   | board ................ | rail ]
   * Narrow (phone):    [ top ]
   *                    [ anchor (pre-start only) ]
   *                    [ board (scrolls; composer at its lower edge) ]
   *                    [ dock (generic step composer / facilitator controls) ]
   *                    [ rail as a dock ]
   *
   * The narrow order is the reading order: the step's words come first, the board next, and
   * the writing last, so the keyboard follows the eye (title → board → composer). A landscape
   * phone is too short to stack: its compact anchor collapses to one line across the top, so
   * the board fills the height beside the rail.
   *
   * `children` is the board: it fills its cell, is a size container (cqw/cqh units work for
   * anything inside it) and scrolls when its content cannot fit; a docked composer inside it
   * gets matching space at the end of the scroll so the last card is never hidden under it.
   * `overlay` renders above everything, positioned against the stage (sheets, the facilitator's
   * floating pill).
   */
  let {
    top,
    prompt,
    anchor,
    rail,
    overlay,
    toast,
    composer,
    controls,
    children,
    label = 'Room',
    testid = 'stage',
  }: {
    top?: Snippet;
    /**
     * The running step's prompt card (and the facilitator's card): the first thing on the board,
     * scrolling with it. Absent before the session starts.
     */
    prompt?: Snippet;
    anchor?: Snippet;
    rail?: Snippet;
    overlay?: Snippet;
    /** Floating notices (announcements, a rejoin). */
    toast?: Snippet;
    composer?: Snippet;
    controls?: Snippet;
    children: Snippet;
    label?: string;
    testid?: string;
  } = $props();

  let boardEl = $state<HTMLElement | null>(null);
  let promptEl = $state<HTMLElement | null>(null);
  /** The prompt card's height on the board: what the surface under it gives up. */
  let promptHeight = $state(0);

  $effect(() => {
    if (promptEl === null) {
      promptHeight = 0;
      return;
    }
    const element: HTMLElement = promptEl;
    const resize = new ResizeObserver(() => {
      promptHeight = Math.ceil(element.getBoundingClientRect().height);
    });
    resize.observe(element);
    return () => resize.disconnect();
  });
  /** Bottom space the board's scrollable content needs so a docked composer covers nothing. */
  let dockPad = $state(0);
  /** Lift from the board bottom to clear a docked surface composer, so the toast misses the input. */
  let toastLift = $state(0);

  // A surface's composer is sticky on a phone. When the board's content is taller than the
  // region, space equal to the composer's height is added after it so the last card can scroll
  // clear of the bar instead of staying hidden beneath it.
  $effect(() => {
    if (boardEl === null) return;
    const board: HTMLElement = boardEl;
    let currentPad = 0;
    let composerHeight = 0;
    const watched: Element[] = [];
    const resize = new ResizeObserver(() => measure());
    const mutations = new MutationObserver(() => {
      watch();
      measure();
    });

    function watch(): void {
      for (const element of board.querySelectorAll<HTMLElement>(
        '.board-composer, .spec-composer',
      )) {
        if (watched.includes(element)) continue;
        watched.push(element);
        resize.observe(element);
      }
    }

    function measure(): void {
      let height = 0;
      let stickyHeight = 0;
      const boardRect = board.getBoundingClientRect();
      for (const element of board.querySelectorAll<HTMLElement>(
        '.board-composer, .spec-composer',
      )) {
        const elementRect = element.getBoundingClientRect();
        const elementHeight = elementRect.height;
        height = Math.max(height, elementHeight);
        // Only a composer docked near the board's lower edge needs the toast lifted over it;
        // the surface's own padding leaves the composer a little above the board's bottom.
        const bottomGap = boardRect.bottom - elementRect.bottom;
        if (bottomGap >= -2 && bottomGap <= 48) {
          stickyHeight = Math.max(stickyHeight, boardRect.bottom - elementRect.top);
        }
      }
      composerHeight = height;
      if (stickyHeight !== toastLift) toastLift = stickyHeight;
      // Measure the content without the pad, so adding the pad never feeds back into whether
      // the content overflows.
      const pad = board.querySelector<HTMLElement>('.stage-board-pad');
      if (pad) pad.style.display = 'none';
      const contentHeight = board.scrollHeight;
      if (pad) pad.style.display = '';
      const overflow = contentHeight > board.clientHeight + 1;
      const next = overflow && composerHeight > 0 ? Math.ceil(composerHeight) : 0;
      if (next === currentPad) return;
      currentPad = next;
      dockPad = next;
    }

    resize.observe(board);
    for (const child of board.children) {
      if (child.classList.contains('stage-board-pad')) continue;
      resize.observe(child);
    }
    mutations.observe(board, { childList: true, subtree: true, characterData: true });
    watch();
    measure();
    return () => {
      resize.disconnect();
      mutations.disconnect();
    };
  });
</script>

<div
  class="stage relative grid h-dvh w-full overflow-hidden bg-base-100 text-base-content"
  class:has-anchor={anchor !== undefined}
  class:has-rail={rail !== undefined}
  data-column={viewPrefs.column ? 'true' : undefined}
  data-testid={testid}
>
  {#if top}
    <!-- Above the rail (z-20) and the sheets (z-30): the time stays in sight while a sheet is
         open, and the timer's popover opens over the rail and the sheet. -->
    <header class="stage-top z-[35] min-w-0 px-4 pt-3 pb-2 md:px-6">
      {@render top()}
    </header>
  {/if}

  {#if anchor}
    <section
      class="stage-anchor z-10 flex min-h-0 min-w-0 flex-col overflow-y-auto"
      aria-label="Step"
    >
      <!-- Anchored low on wide screens, at the top of the reading order on a phone; scrollable
           from the top when it is taller than its cell. -->
      <div class="mt-auto min-w-0">{@render anchor()}</div>
    </section>
  {/if}

  <main
    class="stage-board relative min-h-0 min-w-0 overflow-auto"
    class:has-prompt={prompt !== undefined}
    aria-label={label}
    bind:this={boardEl}
    style:--stage-prompt-h={`${promptHeight}px`}
  >
    <!-- One scroll: the prompt card is on the board, first. Its height is published as
         --stage-prompt-h so the surface under it can take what is left, with a floor. -->
    {#if prompt}
      <section class="stage-prompt" aria-label="Step prompt" bind:this={promptEl}>
        {@render prompt()}
      </section>
    {/if}
    {@render children()}
    <div class="stage-board-pad" aria-hidden="true" style:height={`${dockPad}px`}></div>
  </main>

  {#if toast}
    <!-- Over the board's lower edge, above the dock and any docked composer: a toast never covers
         the step title or the writing field. -->
    <div class="stage-toast" style={`--toast-lift: ${toastLift}px`}>{@render toast()}</div>
  {/if}

  {#if composer || controls}
    <div class="stage-dock z-10 min-w-0">
      {#if composer}
        <section class="stage-composer" aria-label="Your writing">
          {@render composer()}
        </section>
      {/if}
      {#if controls}
        <div class="stage-controls">{@render controls()}</div>
      {/if}
    </div>
  {/if}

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
    grid-template-rows: auto auto minmax(0, 1fr) auto auto;
    grid-template-areas:
      'top'
      'anchor'
      'board'
      'dock'
      'rail';
  }

  .stage-top {
    grid-area: top;
  }
  .stage-prompt {
    padding: 0.75rem 1rem 0.5rem;
  }
  @media (min-width: 48rem) {
    .stage-prompt {
      padding: 1rem 1.5rem 0.5rem;
    }
    /* The column view at any width: one readable column, not a banner. */
    .stage[data-column] .stage-prompt {
      max-width: 52rem;
    }
  }
  /* A wide screen has width to spare and height to keep: the prompt card is pinned at the
     board's left, top-aligned, scrolling on its own when long, and the surface takes the rest
     of the board at its full height. Narrower, the card heads the board and the surface takes
     the height left under it. */
  @media (min-width: 80rem) {
    .stage:not([data-column]) .stage-board.has-prompt {
      display: grid;
      grid-template-columns: clamp(20rem, 24vw, 27rem) minmax(0, 1fr);
      align-items: start;
      /* The surface sizes against the whole board here: nothing sits above it. */
      --stage-prompt-h: 0px !important;
    }
    .stage:not([data-column]) .stage-board.has-prompt > .stage-prompt {
      position: sticky;
      top: 0;
      max-height: 100cqh;
      overflow-y: auto;
      padding: 1rem 0.5rem 1rem 1.5rem;
    }
    .stage:not([data-column]) .stage-board.has-prompt > .stage-board-pad {
      grid-column: 1 / -1;
    }
  }
  .stage-anchor {
    grid-area: anchor;
    /* On a phone the anchor is a compact strip at the top: title, prompt and "Read all of it". */
    max-height: 40dvh;
    border-bottom: 1px solid color-mix(in oklab, var(--color-base-content) 16%, transparent);
  }
  .stage-board {
    grid-area: board;
    container-type: size;
    container-name: board;
    overscroll-behavior: contain;
  }
  .stage-board-pad {
    pointer-events: none;
  }
  .stage-toast {
    grid-area: board;
    align-self: end;
    justify-self: stretch;
    z-index: 26;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.5rem;
    padding: 0 1rem calc(0.75rem + var(--toast-lift, 0px));
    pointer-events: none;
  }
  /* A surface's own composer docks at the board's lower edge on a phone; its rule and shadow
   * sit above it, and its background bleeds to the screen edges as ink (border-image outset),
   * which adds no scroll width. */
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
  .stage-dock {
    grid-area: dock;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.75rem 1rem;
    background: var(--color-base-100);
    border-top: 1px solid color-mix(in oklab, var(--color-base-content) 16%, transparent);
    border-radius: 1.25rem 1.25rem 0 0;
    box-shadow: 0 -10px 22px -8px rgb(0 0 0 / 0.22);
  }
  /* The facilitator's console sits just above the composer so the composer stays at the edge. */
  .stage-controls {
    order: -1;
    min-width: 0;
  }
  .stage-rail {
    grid-area: rail;
  }
  .stage-overlay {
    grid-column: 1 / -1;
    grid-row: 3 / 5;
    position: relative;
    z-index: 30;
    pointer-events: none;
  }
  .stage-overlay > :global(*) {
    pointer-events: auto;
  }

  /* Wide: the step's words take a column at the left, the board takes the rest, the rail
   * stands at the right edge. A missing anchor or rail gives its width back to the board. */
  @media (min-width: 48rem) {
    .stage {
      grid-template-columns: minmax(0, 1fr) var(--spacing-rail);
      grid-template-rows: auto minmax(0, 1fr) auto;
      grid-template-areas:
        'top top'
        'board rail'
        'dock rail';
    }
    .stage-anchor {
      max-height: none;
      border-bottom: 0;
    }
    .stage-overlay {
      grid-row: 2 / 4;
    }
    .stage-dock {
      gap: 0.5rem;
      padding: 0 1.75rem 1.75rem;
      background: transparent;
      border-top: 0;
      border-radius: 0;
      box-shadow: none;
    }
    /* The console pill sits in the dock row at the board's lower-left, so it never covers the
       board's composer or the prompt card. */
    .stage-controls {
      order: 0;
      align-self: flex-start;
      width: fit-content;
      max-width: min(100%, 40rem);
      padding: 0.35rem 0.5rem 0.35rem 0.75rem;
      border: 1px solid var(--color-base-300);
      border-radius: 1rem;
      background: var(--color-base-100);
      box-shadow: var(--shadow-paper);
    }
    .stage.has-anchor {
      grid-template-columns: clamp(17rem, 28vw, 27rem) minmax(0, 1fr) var(--spacing-rail);
      grid-template-areas:
        'top top top'
        'anchor board rail'
        'dock board rail';
    }
    .stage:not(.has-rail) {
      grid-template-columns: minmax(0, 1fr);
      grid-template-areas:
        'top'
        'board'
        'dock';
    }
    .stage.has-anchor:not(.has-rail) {
      grid-template-columns: clamp(17rem, 28vw, 27rem) minmax(0, 1fr);
      grid-template-areas:
        'top top'
        'anchor board'
        'dock board';
    }
  }
  /* A landscape phone is short, so its compact anchor collapses to one line across the top and
   * the board fills the height beside the rail. */
  @media (min-width: 36rem) and (max-width: 47.99rem) and (max-height: 500px) {
    .stage {
      grid-template-columns: minmax(0, 1fr) var(--spacing-rail);
      grid-template-rows: auto auto minmax(0, 1fr) auto;
      grid-template-areas:
        'top top'
        'anchor anchor'
        'board rail'
        'dock rail';
    }
    .stage:not(.has-rail) {
      grid-template-columns: minmax(0, 1fr);
      grid-template-areas:
        'top'
        'anchor'
        'board'
        'dock';
    }
    .stage-prompt {
      padding: 0.35rem 1rem;
    }
    .stage-anchor {
      max-height: none;
    }
    .stage-dock {
      gap: 0.25rem;
      padding: 0.5rem 1rem;
    }
    .stage-overlay {
      grid-row: 3 / 5;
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
