<script lang="ts">
  // The sticky-note board (catalog §2.1, the shared primitive every surface composes).
  //
  // Paper cards on a table: drag to rearrange (the place is shared state), tap to edit in
  // place, tear off with an undo, an always-ready composer where Enter posts. Every gesture
  // has a keyboard path: Tab to a card, arrows nudge, Enter edits, Delete tears off, Ctrl+Z
  // undoes (the room's undo stack, via `getUndoContext`). In the column view (the simple view,
  // lib/ui/view-prefs.svelte.ts) the board is one vertical flow with the same gestures, my own
  // cards first, and a diagram whose surface can move cards lists them instead of keeping its
  // geometry.
  //
  // The component owns no session state: cards come in as data, gestures go out as callbacks.
  // Pointer gestures run on dnd-kit (VISUAL_LIBRARIES.md §4.3): a mouse lifts a card after 4px
  // of travel, a finger after a 250ms long press, so a plain click or tap stays click-to-edit.
  // While a card is lifted dnd-kit's Feedback carries it; the drop commits one `moveNote`.
  // Dropping on the tear strip (shown only during a drag) tears the card off. In the flow form
  // cards are drop targets of their own: a drop reorders by rewriting the moved card's
  // `pos.y` between its new neighbours. The keyboard path is this component's own (dnd-kit's
  // KeyboardSensor would take Enter and the arrows). A just-moved card keeps its new place
  // locally until the `moveNote` echo arrives, so it never snaps back. A tear-off is local
  // until the undo window closes, then one `deleteNote` — the undo never needs a round trip.
  //
  // A board with a `backdrop` is a diagram (a fixed template, VISUAL_LIBRARIES.md §4.6): the
  // backdrop draws under the cards and may lay `zone:<id>` drop targets over the board, which
  // place a card exactly as the board does. A diagram keeps its geometry (it scrolls when it
  // is smaller than the viewport) unless its surface offers a move path in the column view, in
  // which case the cards flow as a list with a "Move to…" hint; a card with no place yet
  // waits in a tray above the diagram until it is dragged onto it.

  import { Accessibility, Feedback } from '@dnd-kit/dom';
  import { DragDropProvider } from '@dnd-kit/svelte';
  import { tick, untrack, type Snippet } from 'svelte';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';

  import { stackReplies } from '#lib/notes/reply-stack';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { getUndoContext } from '#lib/ui/undo.svelte';
  import type { Audience } from './AudienceTag.svelte';

  import { inkOfCard, type BoardCard, type InkMember } from './board';
  import DropZone from './DropZone.svelte';
  import NoteCard from './NoteCard.svelte';
  import NoteComposer from './NoteComposer.svelte';
  import { glideMoved, layoutRects } from './motion';
  import { getRoomActions } from '#lib/room-actions';
  import { arrowNudge } from './interaction/keyboard';
  import { createTearWindow } from './interaction/tear.svelte';
  import { createNoteArrivals } from './note-arrivals.svelte';
  import { NOTE_DRAG_SENSORS, createNoteDrag, noteAnnouncements } from './note-drag.svelte';
  import { isNotePlaced, notePlace, orderedNotes, partitionNotes } from './note-layout';

  interface Props {
    readonly cards: readonly BoardCard[];
    readonly ownPeerId: string;
    /** The room's replicated roster, so every card carries its author's stable ink. */
    readonly roster?: readonly InkMember[];
    /** The running step: a change ends any open tear's undo window. */
    readonly stepId?: string;
    /** Identity of the sitting (`structureIndex:stepId:round`): a change clears any draft. */
    readonly stepKey?: string;
    /** The rung label a provenance mark shows for a born-step id. */
    readonly rungLabel?: (stepId: string) => string;
    readonly onAdd?: (text: string) => void;
    readonly onEdit?: (card: BoardCard, text: string) => void;
    readonly onMove?: (card: BoardCard, x: number, y: number) => void;
    /**
     * Where a move may land: every drop, nudge and tray exit passes through it before it is
     * shown or sent (a Critical Uncertainties group keeps its cards in its own quadrant).
     */
    readonly clampPlace?: (
      card: BoardCard,
      place: { x: number; y: number },
    ) => { x: number; y: number };
    /**
     * Whether a move may start: a drop, nudge or tray exit passes through it before it is shown
     * or sent (a full zone refuses locally and the surface says why).
     */
    readonly canMove?: (card: BoardCard, x: number, y: number) => boolean;
    /** A refused move echoed by the engine drops its optimistic place so the card returns. */
    readonly moveRollback?: { readonly id: number; readonly noteId?: string };
    readonly onDelete?: (card: BoardCard) => void;
    /** Dot voting: how many dots a card holds, and whether this person dotted it. */
    readonly dotCount?: (card: BoardCard) => number;
    readonly myDot?: (card: BoardCard) => boolean;
    readonly onDot?: (card: BoardCard) => void;
    /** Dots this person may still place (the step's allocation minus their cast dots). */
    readonly dotsLeft?: number;
    readonly composerPlaceholder?: string;
    /** The artifact id this board's composer posts to (`data-note-composer`). */
    readonly composerArtifact?: string;
    /** True when this board's artifact is role-scoped and the viewer does not hold the seat. */
    readonly composerDisabled?: boolean;
    /** Why the composer is disabled (shown in place of the form's usual prompt). */
    readonly composerDisabledLabel?: string;
    /** Who sees what this board's composer posts, when the surface knows the step's audience. */
    readonly audience?: Audience;
    readonly audienceLabel?: string;
    /** Extra corner controls per card (the 15% stamp and share flip). */
    readonly cardExtras?: Snippet<[BoardCard]>;
    /** What hangs on a card under its text (Ecocycle's first steps). */
    readonly cardAttachments?: Snippet<[BoardCard]>;
    /** Step-specific answer controls, shown inside the card face as its `.note-strip`. */
    readonly cardStrip?: Snippet<[BoardCard]>;
    /** Answers stacked under a card take the strip too (a vote that takes every card). */
    readonly stripReplies?: boolean;
    /** A diagram drawn under the cards: the board becomes a fixed template. */
    readonly backdrop?: Snippet;
    /** The tray's line while cards wait for a place on the diagram. */
    readonly trayHint?: string;
    /**
     * A ranked board shows its cards in the order given (most dotted first), not at their
     * places: no moves, and a change of order glides the cards to their new slots.
     */
    readonly ranked?: boolean;
    /** Read-only boards (the wall, prior rungs) take no gestures. */
    readonly readOnly?: boolean;
    readonly testId?: string;
    readonly emptyText?: string;
  }

  let {
    cards,
    ownPeerId,
    roster,
    stepId = '',
    stepKey = '',
    rungLabel,
    onAdd,
    onEdit,
    onMove,
    clampPlace,
    canMove,
    moveRollback,
    onDelete,
    dotCount,
    myDot,
    onDot,
    dotsLeft,
    composerPlaceholder = 'Write a note… Enter to post',
    composerArtifact,
    composerDisabled = false,
    composerDisabledLabel,
    audience,
    audienceLabel,
    cardExtras,
    cardAttachments,
    cardStrip,
    stripReplies = false,
    backdrop,
    trayHint = 'Drag each card onto the board.',
    readOnly: readOnlyBoard = false,
    ranked = false,
    testId = 'note-board',
    emptyText = 'Nothing here yet.',
  }: Props = $props();

  const undoStack = getUndoContext();
  const noteActions = getRoomActions();
  /** A person who may not contribute reads every board, whatever the step lets others do. */
  const readOnly = $derived(readOnlyBoard || noteActions?.canContribute === false);
  const canReply = $derived(noteActions !== undefined && onAdd !== undefined && !readOnly);

  /** A carried card's birthplace ("From 1"), shown in its foot; none for a card born here. */
  function provenanceOf(card: BoardCard): { label: string; title: string } | undefined {
    if (rungLabel === undefined) return undefined;
    if (card.bornStructure !== undefined) {
      return { label: `From ${card.bornStructure}`, title: `From ${card.bornStructure}` };
    }
    if (card.bornStepId === card.stepId) return undefined;
    const origin = rungLabel(card.bornStepId);
    return { label: `From ${origin}`, title: `Born in ${origin}` };
  }

  let boardEl = $state<HTMLDivElement | null>(null);
  let undoButtonEl = $state<HTMLButtonElement | null>(null);
  /** Cards with an open editor: the board refuses to lift them. */
  const editingIds = new SvelteSet<string>();
  /** On a diagram whose geometry is kept in the column view, the chip opened by tap. */
  let openChip = $state<string | null>(null);

  /**
   * The column view (catalog §1.5, the simple view): a vertical flow in placement order, my
   * own cards first, full width. A diagram keeps its geometry unless its surface offers a move
   * path (a "Move to…" control), in which case its cards flow as a list too; a read-only
   * diagram with no move path stays a template so no card is stranded.
   */
  const column = $derived(viewPrefs.column);
  /** Coarse pointers have no Enter habit: placeholders drop the "Enter to …" suffix. */
  let coarsePointer = $state(false);
  $effect(() => {
    const query = window.matchMedia('(pointer: coarse)');
    const update = () => {
      coarsePointer = query.matches;
    };
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  });
  function forPointer(placeholder: string): string {
    if (!column && !coarsePointer) return placeholder;
    return placeholder.replace(/\s*Enter to\b.*$/i, '').trim();
  }
  const shownPlaceholder = $derived(forPointer(composerPlaceholder));
  const diagram = $derived(backdrop !== undefined);
  const flowDiagram = $derived(diagram && column && !ranked && onMove !== undefined);
  const flowing = $derived(ranked || (column && (!diagram || flowDiagram)));
  /** True when a diagram keeps its template geometry (not listed in the column view). */
  const geometry = $derived(diagram && !flowDiagram);
  /** On a diagram whose geometry is kept in the column view, tap opens a placed chip. */
  const chipMode = $derived(geometry && column);
  /** Optimistic places of just-moved cards, until the `moveNote` echo carries them. */
  const localPos = new SvelteMap<string, { x: number; y: number }>();

  /**
   * Notes another person just posted: an amber ring until a touch or a few seconds. The board
   * waits for its own next post's echo so its undo and old place attach to the real note id.
   */
  const arrivals = createNoteArrivals(
    () => cards,
    () => ownPeerId,
  );

  interface TornCard {
    readonly card: BoardCard;
    readonly at: { readonly x: number; readonly y: number } | undefined;
  }
  /** A torn card is held locally for the undo window before its delete commits. */
  const tearWindow = createTearWindow<TornCard>({
    undo: undoStack,
    ms: 5_000,
    undoAfterCommit: true,
    label: (item, held) =>
      held
        ? `Undo: delete "${shortText(item.card.text)}"`
        : `Undo: restore "${shortText(item.card.text)}"`,
    commit: (item) => {
      onDelete?.(item.card);
    },
    restore: (item, held) => {
      if (held || !onAdd) return;
      arrivals.awaitCard(item.card.text, (fresh) => {
        if (item.at === undefined) return;
        localPos.set(fresh.noteId, item.at);
        onMove?.(fresh, item.at.x, item.at.y);
      });
      onAdd(item.card.text);
    },
  });

  /** Root cards with the replies that stack under them; ranked boards order roots only. */
  const shown = $derived(cards.filter((card) => card.noteId !== tearWindow.torn?.card.noteId));
  const stacks = $derived(stackReplies(shown));
  const roots = $derived(stacks.map((stack) => stack.root));
  const stackOf = $derived(new Map(stacks.map((stack) => [stack.root.noteId, stack])));
  const repliesById = $derived(
    new Set(stacks.flatMap((stack) => stack.replies.map((card) => card.noteId))),
  );
  /** Each root's index in `roots`: its flow slot when it has no place yet. */
  const indexOf = $derived(new Map(roots.map((card, index) => [card.noteId, index])));
  const ordered = $derived(
    orderedNotes(roots, (card, index) => notePlace(card, index, localPos), {
      flowing,
      ranked,
      column,
      ownPeerId,
    }),
  );
  /** On a diagram that keeps its geometry, an unplaced root waits in the tray; rest sit on the board. */
  const split = $derived(
    partitionNotes(ordered, { geometry, ranked, replies: repliesById, localPos }),
  );

  function isPlaced(card: BoardCard): boolean {
    return isNotePlaced(card, { ranked, replies: repliesById, localPos });
  }

  /** On a diagram whose geometry is kept in the column view, a placed chip expands on tap. */
  function boardClick(event: MouseEvent): void {
    if (!chipMode) return;
    const target = event.target instanceof Element ? event.target : null;
    const card =
      target?.closest<HTMLElement>('.note-stack.placed .sticky-note') ??
      target?.closest<HTMLElement>('.sticky-note.placed');
    if (card === null || card === undefined) return;
    const noteId = card.dataset.note;
    if (noteId === undefined) return;
    if (target?.closest('button, textarea, input, select, a[href]')) return;
    openChip = openChip === noteId ? null : noteId;
  }

  // An optimistic place retires once the shared place matches it (the engine stores the
  // fractions verbatim).
  $effect(() => {
    for (const card of cards) {
      const local = localPos.get(card.noteId);
      if (local && card.pos && local.x === card.pos.x && local.y === card.pos.y) {
        localPos.delete(card.noteId);
      }
    }
  });

  // A refused move sends the card back to its last accepted place.
  let rollbackSeen = untrack(() => moveRollback?.id ?? 0);
  $effect(() => {
    const id = moveRollback?.id ?? 0;
    if (id === rollbackSeen) return;
    rollbackSeen = id;
    if (moveRollback?.noteId !== undefined) localPos.delete(moveRollback.noteId);
    else localPos.clear();
  });

  // A ranked board's order is its content: when it changes, each card glides from where it was
  // (the regroup grammar). The places are read before the DOM updates; the glide runs after.
  const rankOrder = $derived(ranked ? shown.map((card) => card.noteId).join('\u0000') : '');
  let rankSeen = untrack(() => rankOrder);
  let rankBefore: Map<string, DOMRect> | undefined;
  $effect.pre(() => {
    if (!ranked || rankOrder === rankSeen || !boardEl) return;
    rankBefore = layoutRects(boardEl);
  });
  $effect(() => {
    if (rankOrder === rankSeen) return;
    rankSeen = rankOrder;
    if (rankBefore && boardEl) glideMoved(boardEl, rankBefore);
    rankBefore = undefined;
  });

  function pushUndo(label: string, revert: () => void): void {
    undoStack?.push({ label, undo: revert });
  }

  function shortText(text: string): string {
    return text.length > 32 ? `${text.slice(0, 31)}…` : text;
  }

  function moveTo(card: BoardCard, wanted: { x: number; y: number }): void {
    const place = clampPlace ? clampPlace(card, wanted) : wanted;
    if (card.pos?.x === place.x && card.pos?.y === place.y) return;
    if (canMove !== undefined && !canMove(card, place.x, place.y)) return;
    const before = notePlace(card, indexOf.get(card.noteId) ?? 0, localPos);
    localPos.set(card.noteId, place);
    onMove?.(card, place.x, place.y);
    pushUndo(`Undo: move "${shortText(card.text)}"`, () => {
      localPos.set(card.noteId, before);
      onMove?.(card, before.x, before.y);
    });
  }

  function tearOff(card: BoardCard): void {
    if (readOnly || card.owner !== ownPeerId) return;
    // Keyboard focus on this card's controls would fall to the page: it moves to the next note
    // of mine, else to the toast's Undo (where Enter or Control Z brings the card back; a
    // focused composer would take Control Z as its own text undo).
    const hadFocus =
      boardEl?.querySelector(`[data-note="${card.noteId}"]`)?.contains(document.activeElement) ??
      false;
    const myNotes = shown.filter((candidate) => candidate.owner === ownPeerId);
    const slot = myNotes.findIndex((candidate) => candidate.noteId === card.noteId);
    const next = myNotes[slot + 1] ?? myNotes[slot - 1];
    const at = isPlaced(card)
      ? notePlace(card, indexOf.get(card.noteId) ?? 0, localPos)
      : undefined;
    tearWindow.tear({ card, at });
    if (hadFocus) {
      void tick().then(() => {
        const target = next
          ? boardEl?.querySelector<HTMLElement>(`[data-note="${next.noteId}"] .note-body`)
          : null;
        const input = boardEl?.querySelector<HTMLElement>('[data-testid="note-input"]');
        (target ?? undoButtonEl ?? input)?.focus();
      });
    }
  }

  // A sitting change (structure, step or round) clears unsent drafts, as the writing dock does.
  const sitting = $derived(stepKey !== '' ? stepKey : stepId);

  // A step change ends the undo window: the tear commits against the step the card was torn
  // from, so the next rung's carry never resurrects it (and undo cannot re-post it there).
  // Ordinary updates (a new card, an edit) leave the window open.
  let previousStepId = untrack(() => stepId);
  $effect(() => {
    if (stepId !== previousStepId) {
      previousStepId = stepId;
      localPos.clear();
      openChip = null;
      editingIds.clear();
      tearWindow.dispose();
    }
  });

  /** The toast's Undo: the same revert the room's stack runs for this tear. */
  function undoTear(): void {
    const torn = tearWindow.undo();
    if (torn !== null) focusBody(torn.card.noteId);
  }

  /** The pointer drag of a card: lift state, drop targets, and the click swallowed after a move. */
  const noteDrag = createNoteDrag({
    board: () => boardEl,
    shown: () => shown,
    ordered: () => ordered,
    placeOf: (card, index) => notePlace(card, index, localPos),
    indexOf: (card) => indexOf.get(card.noteId) ?? 0,
    flowing: () => flowing,
    onTear: tearOff,
    onMove: moveTo,
  });

  /** Save one card's edited text against the live list (a view update may have landed mid-edit). */
  function saveEdit(card: BoardCard, text: string): void {
    const live = cards.find((candidate) => candidate.noteId === card.noteId);
    if (text === '' || live === undefined || text === live.text) return;
    const before = live.text;
    onEdit?.(live, text);
    pushUndo(`Undo: edit "${shortText(before)}"`, () => onEdit?.(live, before));
  }

  function trackEditing(noteId: string, editing: boolean): void {
    if (editing) editingIds.add(noteId);
    else editingIds.delete(noteId);
  }

  /** Post one note's text (a submitted draft or a tapped symbol) with its undo entry. */
  function postText(text: string): void {
    if (text.trim() === '' || !onAdd || composerDisabled) return;
    arrivals.awaitCard(text, (card) => {
      if (onDelete === undefined) return;
      pushUndo(`Undo: post "${shortText(text)}"`, () => {
        // Gone already (a torn copy was committed): nothing left to delete.
        const live = cards.find((candidate) => candidate.noteId === card.noteId);
        if (live) onDelete?.(live);
      });
    });
    onAdd(text);
  }

  const announcements = noteAnnouncements(() => shown);

  /** The keyboard path on a card's body: arrows nudge, Delete tears off (Ctrl+Z is the room's). */
  function cardKey(event: KeyboardEvent, card: BoardCard, index: number): void {
    const mine = card.owner === ownPeerId && !readOnly;
    if ((event.key === 'Delete' || event.key === 'Backspace') && mine) {
      event.preventDefault();
      tearOff(card);
      return;
    }
    if (!mine || !onMove || ranked || flowDiagram || repliesById.has(card.noteId)) return;
    // Shift takes bigger steps: across a diagram's zone in a few presses.
    const step = event.shiftKey ? 0.1 : 0.02;
    const next = arrowNudge(notePlace(card, index, localPos), event.key, step);
    if (next === null) return;
    event.preventDefault();
    const fromTray = geometry && !isPlaced(card);
    moveTo(card, next);
    // Leaving the tray re-creates the card on the diagram: keep the keyboard on it.
    if (fromTray) focusBody(card.noteId);
  }

  function focusBody(noteId: string): void {
    void tick().then(() =>
      boardEl?.querySelector<HTMLElement>(`[data-note="${noteId}"] .note-body`)?.focus(),
    );
  }

  function dot(card: BoardCard, dotted: boolean): void {
    onDot?.(card);
    pushUndo(
      dotted
        ? `Undo: take dot off "${shortText(card.text)}"`
        : `Undo: dot on "${shortText(card.text)}"`,
      () => onDot?.(card),
    );
  }
</script>

<DragDropProvider
  sensors={NOTE_DRAG_SENSORS}
  plugins={(defaults) => [
    ...defaults.filter((plugin) => plugin !== Feedback && plugin !== Accessibility),
    Feedback.configure({ dropAnimation: null }),
    Accessibility.configure({
      announcements,
      screenReaderInstructions: {
        draggable:
          'Drag with a pointer or long-press on touch. With the keyboard: arrow keys nudge, Enter edits, Delete tears off.',
      },
    }),
  ]}
  onBeforeDragStart={(event) => {
    // A card being edited stays put (its draggable is never disabled: see StickyCard).
    if (editingIds.has(String(event.operation.source?.id))) {
      event.preventDefault();
    }
  }}
  onDragStart={noteDrag.onStart}
  onDragEnd={noteDrag.onEnd}
>
  <div
    class="board-frame"
    data-column={column ? '' : undefined}
    data-flow={column && !geometry ? '' : undefined}
  >
    {#if geometry && (split.tray.length > 0 || shown.length === 0)}
      <div class="board-tray" data-testid="board-tray">
        <p class="tray-hint">{shown.length === 0 ? emptyText : trayHint}</p>
        <div class="tray-cards" data-scroll-x>
          {#each split.tray as root (root.noteId)}
            {@render stack(root)}
          {/each}
        </div>
      </div>
    {/if}
    {#if flowDiagram}
      <p class="board-hint" data-testid="board-hint">Use Move to… to place each card</p>
    {/if}
    <div
      class={geometry ? 'diagram-scroll' : 'board-wrap'}
      data-scroll-x={geometry ? '' : undefined}
    >
      <DropZone
        id="board:{testId}"
        class={geometry ? 'note-board diagram' : 'note-board'}
        data-column={column && !geometry ? '' : undefined}
        data-testid={testId}
        data-layout=""
        bind:element={boardEl}
        onclick={boardClick}
      >
        {#if geometry}
          {@render backdrop?.()}
        {/if}
        {#each split.onBoard as root (root.noteId)}
          {@render stack(root)}
        {/each}
        {#if shown.length === 0 && !geometry}
          <p class="board-empty" data-testid="board-empty">{emptyText}</p>
        {/if}
        {#if noteDrag.dragging !== null && !geometry}
          <DropZone
            id="tear"
            priority={4}
            pointerOnly
            class="tear-strip"
            data-testid="tear-strip"
            aria-hidden="true"
          >
            Drop here to set it aside
          </DropZone>
        {/if}
      </DropZone>
    </div>

    {#if noteDrag.dragging !== null && geometry}
      <DropZone
        id="tear"
        priority={4}
        pointerOnly
        class="tear-strip {onAdd && !readOnly ? 'tear-over-composer' : 'tear-below-diagram'}"
        data-testid="tear-strip"
        aria-hidden="true"
      >
        Drop here to set it aside
      </DropZone>
    {/if}

    {#if tearWindow.torn !== null}
      <p class="undo-toast" role="status" data-testid="note-undo">
        Set aside.
        <button
          type="button"
          class="btn btn-xs btn-primary"
          data-testid="note-undo-button"
          bind:this={undoButtonEl}
          onclick={undoTear}
        >
          Undo
        </button>
      </p>
    {/if}

    {#if onAdd && !readOnly}
      <NoteComposer
        placeholder={shownPlaceholder}
        artifact={composerArtifact}
        disabled={composerDisabled}
        disabledLabel={composerDisabledLabel}
        {audience}
        {audienceLabel}
        resetKey={sitting}
        onPost={postText}
      />
    {/if}
  </div>
</DragDropProvider>

<!-- A card nobody answered is placed on its own, exactly as before replies existed; a card with
  replies is placed as a stack, and the cards inside it flow. -->
{#snippet stack(root: BoardCard)}
  {@const replies = stackOf.get(root.noteId)?.replies ?? []}
  {@const positioned = !flowing && isPlaced(root)}
  {#if replies.length === 0}
    {@render unit(root, positioned)}
  {:else}
    {@const place = notePlace(root, indexOf.get(root.noteId) ?? 0, localPos)}
    <div
      class="note-stack"
      class:placed={positioned}
      style:left={positioned
        ? `min(${place.x * 100}%, calc(100% - var(--placed-card-width, 0px)))`
        : undefined}
      style:top={positioned
        ? `min(${place.y * 100}%, calc(100% - var(--placed-card-min-height, 0px)))`
        : undefined}
      data-stack-root={root.noteId}
    >
      {@render unit(root, false)}
      {#each replies as reply (reply.noteId)}
        {@render noteCard(reply, true, false, false, stripReplies)}
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet unit(card: BoardCard, positioned: boolean)}
  {#if cardStrip}
    {@const place = notePlace(card, indexOf.get(card.noteId) ?? 0, localPos)}
    <div
      class="note-unit"
      class:placed={positioned}
      data-testid="note-unit"
      style:left={positioned
        ? `min(${place.x * 100}%, calc(100% - var(--placed-card-width, 0px)))`
        : undefined}
      style:top={positioned
        ? `min(${place.y * 100}%, calc(100% - var(--placed-card-min-height, 0px)))`
        : undefined}
    >
      {@render noteCard(card, false, positioned, positioned, true)}
    </div>
  {:else}
    {@render noteCard(card, false, positioned)}
  {/if}
{/snippet}

{#snippet noteCard(
  card: BoardCard,
  isReply: boolean,
  placed: boolean,
  zeroPlace = false,
  withStrip = false,
)}
  {@const index = isReply ? 0 : (indexOf.get(card.noteId) ?? 0)}
  {@const mine = card.owner === ownPeerId && !readOnly}
  <NoteCard
    {card}
    {index}
    {ownPeerId}
    {roster}
    ink={inkOfCard(card, roster)}
    place={isReply || zeroPlace ? { x: 0, y: 0 } : notePlace(card, index, localPos)}
    {placed}
    movable={mine && !isReply && onMove !== undefined && !ranked && !flowDiagram}
    reorderable={mine && !isReply && onMove !== undefined && flowing && !ranked && !diagram}
    fixed={ranked || isReply || flowDiagram}
    staying={() => shown.some((candidate) => candidate.noteId === card.noteId)}
    arrived={arrivals.arrived.has(card.noteId)}
    chipOpen={chipMode && openChip === card.noteId}
    {readOnly}
    {canReply}
    resetKey={sitting}
    {dotCount}
    {myDot}
    {dotsLeft}
    {cardExtras}
    {cardAttachments}
    cardStrip={withStrip ? cardStrip : undefined}
    provenance={provenanceOf(card)}
    {forPointer}
    consumeDragClick={noteDrag.consumeDragClick}
    onCommitEdit={saveEdit}
    onKey={cardKey}
    onTear={() => tearOff(card)}
    onDot={onDot === undefined ? undefined : () => dot(card, myDot?.(card) ?? false)}
    onIntent={() => arrivals.touch(card.noteId)}
    onEditing={trackEditing}
    onFocusBody={focusBody}
  />
{/snippet}
