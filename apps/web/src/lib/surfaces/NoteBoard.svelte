<script lang="ts">
  // The sticky-note board (catalog §2.1, the shared primitive every surface composes).
  //
  // Paper cards on a table: drag to rearrange (the place is shared state), tap to edit in
  // place, tear off with an undo, an always-ready composer where Enter posts. Every gesture
  // has a keyboard path: Tab to a card, arrows nudge, Enter edits, Delete tears off, Ctrl+Z
  // undoes. At 360px the board is a vertical flow with the same gestures.
  //
  // The component owns no session state: cards come in as data, gestures go out as callbacks.
  // Pointer gestures run on dnd-kit (VISUAL_LIBRARIES.md §4.3): a mouse lifts a card after 4px
  // of travel, a finger after a 250ms long press, so a plain click or tap stays click-to-edit.
  // While a card is lifted dnd-kit's Feedback carries it; the drop commits one `moveNote`.
  // Dropping on the tear strip (shown only during a drag) tears the card off. In the narrow
  // form cards are drop targets of their own: a drop reorders by rewriting the moved card's
  // `pos.y` between its new neighbours. The keyboard path is this component's own (dnd-kit's
  // KeyboardSensor would take Enter and the arrows). A just-moved card keeps its new place
  // locally until the `moveNote` echo arrives, so it never snaps back. A tear-off is local
  // until the undo window closes, then one `deleteNote` — the undo never needs a round trip.
  //
  // A board with a `backdrop` is a diagram (a fixed template, VISUAL_LIBRARIES.md §4.6): the
  // backdrop draws under the cards and may lay `zone:<id>` drop targets over the board, which
  // place a card exactly as the board does. A diagram keeps its geometry at every width (it
  // scrolls in the narrow form instead of becoming a column), and a card with no place yet
  // waits in a tray above it until it is dragged onto the diagram.

  import {
    Accessibility,
    Feedback,
    PointerActivationConstraints,
    PointerSensor,
    type DragEndEvent,
    type DragStartEvent,
  } from '@dnd-kit/dom';
  import { DragDropProvider } from '@dnd-kit/svelte';
  import { tick, type Snippet } from 'svelte';
  import { MediaQuery, SvelteMap } from 'svelte/reactivity';

  import {
    clamp01,
    dropPlace,
    flowPosition,
    narrowOrder,
    reorderPlace,
    type BoardCard,
  } from './board';
  import DropZone from './DropZone.svelte';
  import StickyCard from './StickyCard.svelte';

  interface Props {
    readonly cards: readonly BoardCard[];
    readonly ownPeerId: string;
    /** The running step: a change ends any open tear's undo window. */
    readonly stepId?: string;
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
    readonly onDelete?: (card: BoardCard) => void;
    /** Dot voting: how many dots a card holds, and whether this person dotted it. */
    readonly dotCount?: (card: BoardCard) => number;
    readonly myDot?: (card: BoardCard) => boolean;
    readonly onDot?: (card: BoardCard) => void;
    /** Dots this person may still place (the step's allocation minus their cast dots). */
    readonly dotsLeft?: number;
    readonly composerPlaceholder?: string;
    /** Extra corner controls per card (the 15% stamp and share flip). */
    readonly cardExtras?: Snippet<[BoardCard]>;
    /** What hangs on a card under its text (Ecocycle's first steps). */
    readonly cardAttachments?: Snippet<[BoardCard]>;
    /** A diagram drawn under the cards: the board becomes a fixed template. */
    readonly backdrop?: Snippet;
    /** The tray's line while cards wait for a place on the diagram. */
    readonly trayHint?: string;
    /** Read-only boards (the wall, prior rungs) take no gestures. */
    readonly readOnly?: boolean;
    readonly testId?: string;
    readonly emptyText?: string;
  }

  let {
    cards,
    ownPeerId,
    stepId = '',
    rungLabel,
    onAdd,
    onEdit,
    onMove,
    clampPlace,
    onDelete,
    dotCount,
    myDot,
    onDot,
    dotsLeft,
    composerPlaceholder = 'Write a note… Enter to post',
    cardExtras,
    cardAttachments,
    backdrop,
    trayHint = 'Drag each card onto the board.',
    readOnly = false,
    testId = 'note-board',
    emptyText = 'Nothing here yet.',
  }: Props = $props();

  let boardEl = $state<HTMLDivElement | null>(null);
  let draft = $state('');
  let composerEl = $state<HTMLTextAreaElement | null>(null);

  /** The card being edited, and its draft text. */
  let editingId = $state<string | null>(null);
  let editDraft = $state('');

  /** The narrow form (catalog §1.5): a vertical flow in placement order. */
  const narrow = new MediaQuery('(max-width: 40rem)');
  /** A diagram keeps its geometry at every width, so only a plain board flows when narrow. */
  const diagram = $derived(backdrop !== undefined);
  const flowing = $derived(narrow.current && !diagram);
  /** Optimistic places of just-moved cards, until the `moveNote` echo carries them. */
  const localPos = new SvelteMap<string, { x: number; y: number }>();
  /** The card being dragged, and where on it the pointer grabbed (px from its top-left). */
  let dragging = $state<{ noteId: string; grab: { x: number; y: number } } | null>(null);

  /** Torn cards, held locally for the undo window before the delete commits. */
  let torn = $state<BoardCard[]>([]);
  let undoTimer: ReturnType<typeof setTimeout> | undefined;

  const shown = $derived(cards.filter((card) => !torn.some((t) => t.noteId === card.noteId)));
  /** Each card's index in `shown`: its flow slot when it has no place yet. */
  const indexOf = $derived(new Map(shown.map((card, index) => [card.noteId, index])));
  const ordered = $derived(flowing ? narrowOrder(shown, placeOf) : shown);
  /** On a diagram, a card with no place yet waits in the tray; everything else is on the board. */
  const onBoard = $derived(diagram ? ordered.filter(isPlaced) : ordered);
  const tray = $derived(diagram ? ordered.filter((card) => !isPlaced(card)) : []);

  function isPlaced(card: BoardCard): boolean {
    return card.pos !== undefined || localPos.has(card.noteId);
  }

  function placeOf(card: BoardCard, index: number): { x: number; y: number } {
    return localPos.get(card.noteId) ?? card.pos ?? flowPosition(index);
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

  function moveTo(card: BoardCard, wanted: { x: number; y: number }): void {
    const place = clampPlace ? clampPlace(card, wanted) : wanted;
    if (card.pos?.x === place.x && card.pos?.y === place.y) return;
    localPos.set(card.noteId, place);
    onMove?.(card, place.x, place.y);
  }

  function commitTorn(): void {
    for (const card of torn) {
      onDelete?.(card);
    }
    torn = [];
  }

  function tearOff(card: BoardCard): void {
    if (readOnly || card.owner !== ownPeerId) return;
    if (undoTimer !== undefined) clearTimeout(undoTimer);
    // A previous tear's window closed when this one opened: commit it, then hold this card.
    commitTorn();
    torn = [card];
    undoTimer = setTimeout(() => {
      commitTorn();
      undoTimer = undefined;
    }, 5_000);
  }

  // A step change ends the undo window: the tear commits against the step the card was torn
  // from, so the next rung's carry never resurrects it (and undo cannot re-post it there).
  // Ordinary updates (a new card, an edit) leave the window open.
  let previousStepId = stepId;
  $effect(() => {
    if (stepId !== previousStepId) {
      previousStepId = stepId;
      localPos.clear();
      dragging = null;
      if (torn.length > 0) {
        if (undoTimer !== undefined) clearTimeout(undoTimer);
        undoTimer = undefined;
        commitTorn();
      }
    }
  });

  // The edit textarea takes focus once, when an edit opens — not on every view update:
  // re-focusing mid-edit would blur-commit and reopen the card under the pointer.
  let focusedEdit: string | null = null;
  $effect(() => {
    if (editingId !== null && focusedEdit !== editingId) {
      focusedEdit = editingId;
      const input = boardEl?.querySelector<HTMLTextAreaElement>('.sticky-edit');
      input?.focus();
      input?.setSelectionRange(input.value.length, input.value.length);
    } else if (editingId === null) {
      focusedEdit = null;
    }
  });

  // Ctrl+Z undoes a tear from anywhere on the page — the toast is the affordance, and the
  // shortcut must not depend on which element happens to hold focus.
  $effect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && torn.length > 0) {
        event.preventDefault();
        undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  function undo(): void {
    if (undoTimer !== undefined) clearTimeout(undoTimer);
    undoTimer = undefined;
    torn = [];
  }

  /** A commit just closed an edit: the click events of that same gesture must not reopen it. */
  let suppressEditUntil = 0;

  function startEdit(card: BoardCard): void {
    if (readOnly || card.owner !== ownPeerId) return;
    if (performance.now() < suppressEditUntil) return;
    editingId = card.noteId;
    editDraft = card.text;
  }

  function commitEdit(noteId: string): void {
    // One commit per edit: Enter and the blur that follows it must not send twice. The
    // comparison reads the live card list, not the closure's card: a view update that
    // landed while the textarea was open must not make the commit compare stale text.
    if (editingId !== noteId) return;
    const text = editDraft.trim();
    editingId = null;
    // The click that follows the commit's blur is the same gesture, not a new edit.
    suppressEditUntil = performance.now() + 400;
    const live = cards.find((candidate) => candidate.noteId === noteId);
    if (text !== '' && live && text !== live.text) onEdit?.(live, text);
  }

  function post(event?: SubmitEvent): void {
    event?.preventDefault();
    const text = draft.trim();
    if (text === '' || !onAdd) return;
    onAdd(text);
    draft = '';
  }

  /** A mouse lifts after 4px of travel; a finger after a long press, so a tap stays a tap. */
  const SENSORS = [
    PointerSensor.configure({
      activationConstraints: (event) =>
        event.pointerType === 'touch'
          ? [new PointerActivationConstraints.Delay({ value: 250, tolerance: 5 })]
          : [new PointerActivationConstraints.Distance({ value: 4 })],
    }),
  ];

  function textOf(id: unknown): string {
    return shown.find((card) => card.noteId === String(id))?.text ?? 'note';
  }

  const announcements = {
    dragstart: (event: DragStartEvent) =>
      `Picked up the note “${textOf(event.operation.source?.id)}”.`,
    dragend: (event: DragEndEvent) =>
      event.canceled
        ? 'The note went back.'
        : event.operation.target?.id === 'tear'
          ? 'Torn off. Control Z brings it back.'
          : 'The note is placed.',
  };

  function dragStart(event: DragStartEvent): void {
    const { source, position } = event.operation;
    if (!source?.element) return;
    const rect = source.element.getBoundingClientRect();
    dragging = {
      noteId: String(source.id),
      grab: { x: position.initial.x - rect.left, y: position.initial.y - rect.top },
    };
  }

  function dragEnd(event: DragEndEvent): void {
    const drag = dragging;
    dragging = null;
    if (event.canceled || !drag) return;
    const card = shown.find((candidate) => candidate.noteId === drag.noteId);
    if (!card) return;
    const targetId = event.operation.target ? String(event.operation.target.id) : '';
    if (targetId === 'tear') {
      tearOff(card);
    } else if (targetId.startsWith('card:')) {
      reorder(card, targetId.slice('card:'.length));
    } else if (
      (targetId.startsWith('board:') || targetId.startsWith('zone:')) &&
      !flowing &&
      boardEl
    ) {
      const place = dropPlace(
        event.operation.position.current,
        drag.grab,
        boardEl.getBoundingClientRect(),
      );
      if (place) moveTo(card, place);
    }
    // Anything else (no target, or a flowing board in the narrow form): the card goes home.
  }

  /** Narrow-form reorder: the dropped card lands next to the card it was dropped on. */
  function reorder(card: BoardCard, targetNoteId: string): void {
    const from = ordered.findIndex((candidate) => candidate.noteId === card.noteId);
    const to = ordered.findIndex((candidate) => candidate.noteId === targetNoteId);
    if (from === -1 || to === -1) return;
    const places = ordered.map((candidate) =>
      placeOf(candidate, indexOf.get(candidate.noteId) ?? 0),
    );
    const place = reorderPlace(places, from, to);
    if (place) moveTo(card, place);
  }

  /** The keyboard path: arrows nudge, Enter edits, Delete tears off (undo is page-wide). */
  function cardKey(event: KeyboardEvent, card: BoardCard, index: number): void {
    if (editingId === card.noteId) return;
    const mine = card.owner === ownPeerId && !readOnly;
    if (event.key === 'Enter' && mine) {
      event.preventDefault();
      startEdit(card);
      return;
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && mine) {
      event.preventDefault();
      tearOff(card);
      return;
    }
    if (!mine || !onMove) return;
    // Shift takes bigger steps: across a diagram's zone in a few presses.
    const step = event.shiftKey ? 0.1 : 0.02;
    const pos = placeOf(card, index);
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = delta[event.key];
    if (move) {
      event.preventDefault();
      const fromTray = diagram && !isPlaced(card);
      moveTo(card, { x: clamp01(pos.x + move[0]), y: clamp01(pos.y + move[1]) });
      // Leaving the tray re-creates the card on the diagram: keep the keyboard on it.
      if (fromTray) {
        void tick().then(() =>
          boardEl?.querySelector<HTMLElement>(`[data-note="${card.noteId}"]`)?.focus(),
        );
      }
    }
  }

  function editKey(event: KeyboardEvent, card: BoardCard): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      commitEdit(card.noteId);
    } else if (event.key === 'Escape') {
      editingId = null;
    }
  }

  function composerKey(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      post();
    }
  }
</script>

<DragDropProvider
  sensors={SENSORS}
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
    if (editingId !== null && String(event.operation.source?.id) === editingId) {
      event.preventDefault();
    }
  }}
  onDragStart={dragStart}
  onDragEnd={dragEnd}
>
  {#if diagram && (tray.length > 0 || shown.length === 0)}
    <div class="board-tray" data-testid="board-tray">
      <p class="muted tray-hint">{shown.length === 0 ? emptyText : trayHint}</p>
      {#each tray as card (card.noteId)}
        {@render sticky(card)}
      {/each}
    </div>
  {/if}
  <div class={diagram ? 'diagram-scroll' : 'board-wrap'}>
    <DropZone
      id="board:{testId}"
      class={diagram ? 'note-board diagram' : 'note-board'}
      data-testid={testId}
      data-layout=""
      bind:element={boardEl}
    >
      {@render backdrop?.()}
      {#each onBoard as card (card.noteId)}
        {@render sticky(card)}
      {/each}
      {#if shown.length === 0 && !diagram}
        <p class="muted board-empty" data-testid="board-empty">{emptyText}</p>
      {/if}
      {#if dragging !== null}
        <DropZone
          id="tear"
          priority={4}
          class="tear-strip"
          data-testid="tear-strip"
          aria-hidden="true"
        >
          Drop here to tear it off
        </DropZone>
      {/if}
    </DropZone>
  </div>
</DragDropProvider>

{#snippet sticky(card: BoardCard)}
  {@const index = indexOf.get(card.noteId) ?? 0}
  {@const mine = card.owner === ownPeerId && !readOnly}
  <StickyCard
    {card}
    place={placeOf(card, index)}
    placed={isPlaced(card)}
    {mine}
    movable={mine && onMove !== undefined}
    reorderable={mine && onMove !== undefined && flowing}
    staying={() => shown.some((candidate) => candidate.noteId === card.noteId)}
    onkeydown={(event) => cardKey(event, card, index)}
    onclick={(event) => {
      if (event.defaultPrevented || event.detail === 0) return; // keyboard is cardKey's job
      if (mine) startEdit(card);
    }}
  >
    {#if editingId === card.noteId}
      <textarea
        class="sticky-edit"
        data-testid="note-edit"
        value={editDraft}
        oninput={(event) => {
          editDraft = event.currentTarget.value;
        }}
        onkeydown={(event) => editKey(event, card)}
        onblur={() => commitEdit(card.noteId)}
        maxlength="2000"
        rows="3"></textarea>
    {:else}
      <p class="sticky-text" data-testid="note-text">
        {card.text}
      </p>
    {/if}
    {#if cardAttachments}
      {@render cardAttachments(card)}
    {/if}
    <footer class="sticky-foot">
      <span class="sticky-author">{card.ownerName}</span>
      {#if rungLabel && card.bornStepId !== card.stepId}
        <span
          class="sticky-born"
          data-testid="note-born"
          title="Born in {rungLabel(card.bornStepId)}"
        >
          {rungLabel(card.bornStepId)}
        </span>
      {/if}
      {#if card.held}
        <span class="sticky-seal" data-testid="note-held">held</span>
      {/if}
      {#if onDot}
        {@const count = dotCount?.(card) ?? 0}
        {@const dotted = myDot?.(card) ?? false}
        <button
          type="button"
          class="sticky-dot"
          class:on={dotted}
          data-testid="note-dot"
          aria-pressed={dotted}
          aria-label={dotted ? 'Take your dot back' : 'Put a dot on this note'}
          disabled={!dotted && (dotsLeft ?? 0) <= 0}
          onclick={(event) => {
            event.stopPropagation();
            onDot(card);
          }}
        >
          ●{#if count > 0}<span data-testid="note-dot-count">{count}</span>{/if}
        </button>
      {/if}
      {#if cardExtras}
        {@render cardExtras(card)}
      {/if}
      {#if mine}
        <button
          type="button"
          class="sticky-tear"
          data-testid="note-tear"
          aria-label="Tear off this note"
          onclick={(event) => {
            event.stopPropagation();
            tearOff(card);
          }}
        >
          ×
        </button>
      {/if}
    </footer>
  </StickyCard>
{/snippet}

{#if torn.length > 0}
  <p class="undo-toast" role="status" data-testid="note-undo">
    Torn off.
    <button type="button" data-testid="note-undo-button" onclick={undo}>Undo</button>
  </p>
{/if}

{#if onAdd && !readOnly}
  <form class="board-composer" onsubmit={post}>
    <textarea
      data-testid="note-input"
      bind:this={composerEl}
      bind:value={draft}
      onkeydown={composerKey}
      placeholder={composerPlaceholder}
      maxlength="2000"
      rows="1"></textarea>
    <button type="submit" class="board-post" data-testid="save-note" aria-label="Post note">
      +
    </button>
  </form>
{/if}
