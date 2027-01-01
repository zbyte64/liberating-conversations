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
   * The Dock Rule: a composer sits where its note will land. In the column view (the simple
   * view, at any width) and on a phone, the writing composer floats at the board's lower edge on
   * every step, short board or long: a surface's own composer sticks there, the chosen note
   * composer goes to its block's foot and sticks, and below 48rem the generic step composer
   * (`composer`) sits in the dock row under the board (from 48rem up the page renders it inside
   * the poster, where it docks like any note composer). On a wide board view nothing docks:
   * every composer is in flow on the poster, beside the notes it adds to, and the dock row holds
   * only the facilitator's console.
   *
   * The narrow order is the reading order: the board comes before the writing, so the keyboard
   * follows the eye (title → board → composer). A landscape phone is too short to stack: its
   * compact anchor collapses to one line across the top, so the board fills the height beside
   * the rail.
   *
   * `children` is the board: it fills its cell, is a size container (cqw/cqh units work for
   * anything inside it) and scrolls when its content cannot fit. The running step's poster
   * (its prompt card and notes) lives inside it; on a phone a docked composer gets matching
   * scroll room so a card scrolled into view lands clear of it.
   * `overlay` renders above everything, positioned against the stage (sheets, the facilitator's
   * floating pill).
   */
  let {
    top,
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
  let topEl = $state<HTMLElement | null>(null);
  /** The top line's height, so scrollers under it can pad scrollIntoView clear of it. */
  let topH = $state(0);
  /** Bottom space scrollIntoView must leave clear: the docked composer and the console. */
  let dockPad = $state(0);
  /** Height of the end-of-board spacer (non-note docked composers and the console). */
  let endPad = $state(0);
  /** The console's height, reserved at the bottom of the board's scroll region. */
  let consoleH = $state(0);
  /** Lift from the board bottom to clear a docked composer, so the toast misses the input. */
  let toastLift = $state(0);

  $effect(() => {
    if (topEl === null) return;
    const element = topEl;
    let last = -1;
    const measureTop = (): void => {
      const next = Math.round(element.getBoundingClientRect().height);
      if (next === last) return;
      last = next;
      topH = next;
    };
    const resize = new ResizeObserver(measureTop);
    resize.observe(element);
    measureTop();
    return () => resize.disconnect();
  });

  // Below 48rem the writing composer sits at the board's lower edge on every step, so the
  // writing field is in reach without scrolling past the notes above it; from 48rem up every
  // composer stays in flow on the poster and nothing here moves it. On a phone a surface's own
  // composer is sticky (CSS below). A note board has many composers; only the chosen one (the
  // last visible) goes to the edge, and every other one stays static in flow after its own cards.
  //
  // The chosen note composer first takes its block's foot (`data-surface-foot`, an auto top
  // margin): on a short board the poster fills the board, so the foot is the board's lower edge.
  // When that flow position still sits below the fold (the content is taller than the board), it
  // sticks to the board scroller's lower edge (`data-surface-dock`). Either way, once it holds the
  // board's lower edge it paints its band (`data-docked`), so the phone composer looks the same on
  // every step: one floating bar, whether or not notes run under it. A composer inside a nested
  // scroller (a template column, a diagram scroller) would stick to that box instead of the
  // board, so it stays in flow. So does one a surface marks `data-composer-in-flow`: a side field
  // beside the step's main answer, which would cover that answer from the edge.
  //
  // Every one of those choices is decided from layout alone, never from the current scroll
  // position, so the attributes are stable across programmatic scroll resets and the band can
  // never go stale. When the board's content is taller than the region, scroll-padding-bottom
  // includes the docked composer's height so a card scrolled into view lands above it, and the
  // board ends at the composer so the composer stays at the board's lower edge at the end of the
  // scroll. Other floating composers (and the console) keep an end-of-board spacer so their
  // content can scroll clear of them.
  $effect(() => {
    if (boardEl === null) return;
    const board: HTMLElement = boardEl;
    // Read here so a change of view (the column view turned on or off, a phone rotated past
    // 48rem) re-runs the whole placement from scratch.
    const docking = viewPrefs.dock;
    let currentPad = 0;
    let currentEndPad = 0;
    let currentConsole = 0;
    /** The chosen note composer while docking: at its block's foot, docked when it must be. */
    let chosenNote: HTMLElement | null = null;
    /** The box grown so the chosen composer's foot lands on the board's lower edge. */
    let grownBox: HTMLElement | null = null;
    const watched: Element[] = [];
    let frame = 0;
    let dockFrame = 0;
    const resize = new ResizeObserver(() => schedule());
    const mutations = new MutationObserver(() => {
      watch();
      schedule();
    });

    function schedule(): void {
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    }

    function watch(): void {
      // The composers themselves, plus the boxes whose size moves them: a prompt that wraps or
      // a surface that loads late shifts the composer without resizing the board or its child
      // (the step section fills the board and lets its content overflow), so the dock decision
      // would go stale if only the composers were observed.
      for (const element of board.querySelectorAll<HTMLElement>(
        '.board-composer, .prompt-poster, .prompt-poster-head, .prompt-poster-board, .surface-host, .board-frame',
      )) {
        if (watched.includes(element)) continue;
        watched.push(element);
        resize.observe(element);
      }
    }

    function consoleEl(): HTMLElement | null {
      return board.parentElement?.querySelector<HTMLElement>('.stage-controls') ?? null;
    }

    function floatsOverBoard(element: HTMLElement): boolean {
      const position = getComputedStyle(element).position;
      return position === 'sticky' || position === 'fixed';
    }

    function isNoteComposer(element: HTMLElement): boolean {
      return element.classList.contains('note-composer');
    }

    /**
     * Whether the composer sits inside a scroller nested in the board. Sticky bottom:0 anchors
     * to the nearest scroll container, so such a composer would stick to that box and never
     * land at the board's lower edge.
     */
    function inNestedScroller(element: HTMLElement): boolean {
      for (let node = element.parentElement; node !== null && node !== board;) {
        const style = getComputedStyle(node);
        if (
          /(auto|scroll|hidden|overlay)/.test(style.overflowY) ||
          /(auto|scroll|hidden|overlay)/.test(style.overflowX)
        ) {
          return true;
        }
        node = node.parentElement;
      }
      return false;
    }

    /**
     * Places the chosen note composer for the board scrolled to its origin: at its block's foot,
     * then docked (sticky) when that flow position is below the fold, with the band whenever it
     * holds the board's lower edge. Measured in the composer's own flow box (the sticky offset
     * cleared, without a paint in between) and from content offsets (current scroll added back),
     * so the answer does not change as the board scrolls. Returns the composer's height when it
     * docks, else 0.
     */
    function placeNoteComposer(element: HTMLElement): number {
      const block = element.parentElement;
      if (block === null) return 0;
      releaseGrownBox();
      element.style.removeProperty('margin-top');
      element.removeAttribute('data-surface-dock');
      element.removeAttribute('data-docked');
      element.setAttribute('data-surface-foot', '');
      const boardRect = board.getBoundingClientRect();
      const blockRect = block.getBoundingClientRect();
      const elementRect = element.getBoundingClientRect();
      const height = elementRect.height;
      if (height < 1) return 0;
      const scrollTop = board.scrollTop;
      const blockTop = blockRect.top - boardRect.top + scrollTop;
      const flowBottom = elementRect.bottom - boardRect.top + scrollTop;
      const viewHeight = boardRect.height;
      // Sticky bottom:0 holds the bar at the scrollport's lower edge while the containing block
      // covers the composer's height above that edge. If the block's top is lower than that,
      // sticky clamps the bar at the block's top and hangs it below the board; if the foot is
      // already in view, the composer is at the edge (or as low as its block lets it go) in flow.
      const reachesEdge = blockTop + height <= viewHeight + 0.5;
      const belowFold = flowBottom > viewHeight + 0.5;
      if (!reachesEdge) return 0;
      if (!belowFold) {
        // The foot is above the board's lower edge: the poster ends short of the board, or
        // content outside the poster (the change-the-process line) follows it. Grow the foot's
        // free space by the gap so the composer lands on the edge, the same place as a docked
        // one, and wears the same band; what followed it scrolls up from under it.
        const gap = viewHeight - flowBottom;
        if (gap > 0.5) {
          const used = parseFloat(getComputedStyle(element).marginTop) || 0;
          element.style.marginTop = `${used + gap}px`;
        }
        const landedAt = (): number =>
          element.getBoundingClientRect().bottom - boardRect.top + scrollTop;
        let landed = landedAt();
        // A sibling that takes the free space (a flex-grow column above the composer) absorbs
        // the margin, so the composer stays put. Then the box it sits in grows by what is
        // left instead, which pushes what follows that box (the poster's disclosures) down.
        if (viewHeight - landed > 0.5) {
          element.style.removeProperty('margin-top');
          const short = viewHeight - landedAt();
          const box = boxAncestor(element);
          if (box !== null) {
            box.style.minHeight = `${box.getBoundingClientRect().height + short}px`;
            grownBox = box;
            landed = landedAt();
          }
        }
        if (Math.abs(viewHeight - landed) > 4) {
          element.style.removeProperty('margin-top');
          releaseGrownBox();
          return 0;
        }
        element.setAttribute('data-surface-dock', '');
        element.setAttribute('data-docked', '');
        return Math.ceil(height);
      }
      element.setAttribute('data-surface-dock', '');
      element.setAttribute('data-docked', '');
      return Math.ceil(height);
    }

    /** The nearest ancestor that draws a box (one with `display: contents` adds none). */
    function boxAncestor(element: HTMLElement): HTMLElement | null {
      for (let node = element.parentElement; node !== null && node !== board;) {
        if (getComputedStyle(node).display !== 'contents') return node;
        node = node.parentElement;
      }
      return null;
    }

    function releaseGrownBox(): void {
      grownBox?.style.removeProperty('min-height');
      grownBox = null;
    }

    function clearNoteDock(element: HTMLElement): void {
      releaseGrownBox();
      element.style.removeProperty('margin-top');
      element.removeAttribute('data-surface-foot');
      element.removeAttribute('data-surface-dock');
      element.removeAttribute('data-docked');
    }

    /**
     * On a phone, picks the step's writing composer (the last visible note composer, or with no
     * note composer the last visible surface composer, outside a nested scroller) and places it
     * at the board's lower edge. Returns its height when docked, else 0. From 48rem up every
     * composer stays in flow.
     */
    function dockNoteComposer(): number {
      const shown = (element: HTMLElement): boolean => {
        if (element.getClientRects().length === 0) return false;
        if (element.closest('[data-composer-in-flow]') !== null) return false;
        const style = getComputedStyle(element);
        return style.display !== 'none' && style.visibility !== 'hidden';
      };
      const composers = [...board.querySelectorAll<HTMLElement>('.board-composer')];
      const chosen = docking
        ? (composers.filter((element) => isNoteComposer(element) && shown(element)).at(-1) ??
          composers.filter(shown).at(-1) ??
          null)
        : null;
      for (const element of composers) {
        if (element !== chosen) clearNoteDock(element);
      }
      if (chosen === null || inNestedScroller(chosen)) {
        if (chosen !== null) clearNoteDock(chosen);
        chosenNote = null;
        return 0;
      }
      chosenNote = chosen;
      return placeNoteComposer(chosen);
    }

    /** Tags stuck surface composers, lifts the toast and measures their reserved space. */
    function measureComposers(): number {
      const boardRect = board.getBoundingClientRect();
      let composerHeight = 0;
      let stickyHeight = 0;
      for (const element of board.querySelectorAll<HTMLElement>('.board-composer')) {
        if (isNoteComposer(element) || element === chosenNote) continue;
        const elementRect = element.getBoundingClientRect();
        // Only a composer that floats over the board needs scroll room reserved under it: a
        // composer in the flow (always on a wide stage) is already part of the content.
        const floating = floatsOverBoard(element);
        if (floating) composerHeight = Math.max(composerHeight, elementRect.height);
        // Docked only while stuck at the board's lower edge: a composer in the flow near the
        // top of a short board never paints the band.
        const bottomGap = boardRect.bottom - elementRect.bottom;
        element.toggleAttribute('data-docked', floating && bottomGap >= -2 && bottomGap <= 4);
        // Only a composer docked near the board's lower edge needs the toast lifted over it;
        // the surface's own padding leaves the composer a little above the board's bottom.
        if (floating && bottomGap >= -2 && bottomGap <= 48) {
          stickyHeight = Math.max(stickyHeight, boardRect.bottom - elementRect.top);
        }
      }
      // The chosen note composer holds the board's lower edge: docked, lift the toast by its
      // height independent of the scroll position; at its foot in flow, lift it while it sits
      // at that edge. A notice never sits over the writing fields.
      if (chosenNote !== null) {
        const noteRect = chosenNote.getBoundingClientRect();
        const bottomGap = boardRect.bottom - noteRect.bottom;
        if (chosenNote.hasAttribute('data-surface-dock')) {
          stickyHeight = Math.max(stickyHeight, noteRect.height);
        } else if (bottomGap >= -2 && bottomGap <= 48) {
          stickyHeight = Math.max(stickyHeight, boardRect.bottom - noteRect.top);
        }
      }
      if (stickyHeight !== toastLift) toastLift = stickyHeight;
      return composerHeight;
    }

    function measure(): void {
      const noteHeight = dockNoteComposer();
      const otherHeight = measureComposers();
      const nextConsole = Math.ceil(consoleEl()?.getBoundingClientRect().height ?? 0);
      if (nextConsole !== currentConsole) {
        currentConsole = nextConsole;
        consoleH = nextConsole;
      }
      // Measure the content without the pad, so adding the pad never feeds back into whether
      // the content overflows.
      const pad = board.querySelector<HTMLElement>('.stage-board-pad');
      if (pad) pad.style.display = 'none';
      const contentHeight = board.scrollHeight;
      if (pad) pad.style.display = '';
      const overflow = contentHeight > board.clientHeight + 1;
      const scrollClear = Math.max(noteHeight, otherHeight, nextConsole);
      const nextPad = overflow && scrollClear > 0 ? Math.ceil(scrollClear) : 0;
      if (nextPad !== currentPad) {
        currentPad = nextPad;
        dockPad = nextPad;
      }
      // The docked note composer is the last content of its board and holds the bottom edge on
      // its own, so the end spacer only needs to clear other floating composers and the console.
      const endReserve = Math.max(otherHeight, nextConsole);
      const nextEndPad = overflow && endReserve > 0 ? Math.ceil(endReserve) : 0;
      if (nextEndPad !== currentEndPad) {
        currentEndPad = nextEndPad;
        endPad = nextEndPad;
      }
    }

    function onScroll(): void {
      if (dockFrame !== 0) return;
      dockFrame = requestAnimationFrame(() => {
        dockFrame = 0;
        measureComposers();
      });
    }

    resize.observe(board);
    const controls = consoleEl();
    if (controls) resize.observe(controls);
    for (const child of board.children) {
      if (child.classList.contains('stage-board-pad')) continue;
      resize.observe(child);
    }
    mutations.observe(board, { childList: true, subtree: true, characterData: true });
    board.addEventListener('scroll', onScroll, { passive: true });
    watch();
    measure();
    return () => {
      if (chosenNote !== null) clearNoteDock(chosenNote);
      resize.disconnect();
      mutations.disconnect();
      board.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
      cancelAnimationFrame(dockFrame);
    };
  });
</script>

<div
  class="stage relative grid h-dvh w-full overflow-hidden bg-base-100 text-base-content"
  class:has-anchor={anchor !== undefined}
  class:has-rail={rail !== undefined}
  data-column={viewPrefs.column ? 'true' : undefined}
  data-dock={viewPrefs.dock ? '' : undefined}
  data-testid={testid}
  style={`--stage-top-h: ${topH}px; --console-h: ${consoleH}px; --dock-pad: ${dockPad}px`}
>
  {#if top}
    <!-- Above the rail (z-20) and the sheets (z-30): the time stays in sight while a sheet is
         open, and the timer's popover opens over the rail and the sheet. -->
    <header bind:this={topEl} class="stage-top z-[35] min-w-0 px-4 pt-3 pb-2 md:px-6">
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
    aria-label={label}
    bind:this={boardEl}
  >
    {@render children()}
    <div class="stage-board-pad" aria-hidden="true" style:height={`${endPad}px`}></div>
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
  /* Content scrolled into view never lands under the top line, at any depth. */
  .stage-board,
  .stage-anchor,
  .stage-board :global(*) {
    scroll-padding-top: var(--stage-top-h, 0px);
  }
  .stage-board {
    /* Clear the console and any docked composer the board's end pad reserves room for. */
    scroll-padding-bottom: calc(max(var(--console-h, 0px), var(--dock-pad, 0px)) + 1rem);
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
  /* A toast reads as chrome: the same field and hairline as the dock, never a see-through chip
     over the notes. */
  .stage-toast :global(p) {
    max-width: 100%;
    background: var(--color-base-100);
    border-color: color-mix(in oklab, var(--color-base-content) 16%, transparent);
    color: var(--color-base-content);
  }
  /* While the stage docks (`data-dock`: the column view at any width, or a phone) the one
   * chosen note composer takes its block's foot and, when the board is taller than the region,
   * docks at the board scroller's lower edge; a surface's own composer docks there too. Every
   * other note composer, and every composer on a wide board view, stays in flow.
   * A composer holding the board's lower edge paints its band (`data-docked`) on every step,
   * whether or not notes run under it, so the phone composer never looks part of the poster on
   * one step and floating on the next. The background bleeds to the board's edges as ink
   * (border-image outset, clipped by the board scroller), which adds no scroll width. */
  .stage-board :global(.board-composer[data-surface-foot]) {
    margin-top: auto;
  }
  .stage-board :global(.board-composer[data-surface-dock]) {
    position: sticky;
    bottom: 0;
    z-index: 6;
  }
  .stage-board :global(.board-composer[data-docked]) {
    border-image-source: linear-gradient(
      to bottom,
      transparent,
      color-mix(in oklab, var(--color-base-content) 14%, transparent) calc(1.25rem - 1px),
      color-mix(in oklab, var(--color-base-content) 16%, transparent) calc(1.25rem - 1px) 1.25rem,
      var(--color-base-100) 1.25rem
    );
    border-image-slice: 0 fill;
    border-image-outset: 2rem 100vw 0.75rem;
  }
  .stage[data-dock] .stage-board :global(.board-composer:not(.note-composer)) {
    position: sticky;
    bottom: 0;
    z-index: 6;
  }
  .stage[data-dock]
    .stage-board
    :global([data-composer-in-flow] .board-composer:not(.note-composer)) {
    position: static;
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
    box-shadow: 0 -10px 22px -8px color-mix(in oklab, var(--color-base-content) 22%, transparent);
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
      background: var(--color-base-100);
      border-top: 1px solid color-mix(in oklab, var(--color-base-content) 16%, transparent);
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
</style>
