<script lang="ts">
  // The sticky-note board (catalog §2.1, the shared primitive every surface composes).
  //
  // Paper cards on a table: drag to rearrange (the place is shared state), tap to edit in
  // place, tear off with an undo, an always-ready composer where Enter posts. Every gesture
  // has a keyboard path: Tab to a card, arrows nudge, Enter edits, Delete tears off, Ctrl+Z
  // undoes (the room's undo stack, via `getUndoContext`). At 360px the board is a vertical flow
  // with the same gestures.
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
  import { Plus, X } from '@lucide/svelte';
  import { tick, untrack, type Snippet } from 'svelte';
  import { MediaQuery, SvelteMap, SvelteSet } from 'svelte/reactivity';

  import RelayedBy from '#lib/RelayedBy.svelte';
  import { getUndoContext, type UndoEntry } from '#lib/ui/undo.svelte';

  import {
    clamp01,
    dropPlace,
    flowPosition,
    inkOfOwner,
    narrowOrder,
    reorderPlace,
    type BoardCard,
    type InkMember,
  } from './board';
  import DropZone from './DropZone.svelte';
  import { glideMoved, layoutRects } from './motion';
  import StickyCard from './StickyCard.svelte';

  interface Props {
    readonly cards: readonly BoardCard[];
    readonly ownPeerId: string;
    /** The room's replicated roster, so every card carries its author's stable ink. */
    readonly roster?: readonly InkMember[];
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
    ranked = false,
    testId = 'note-board',
    emptyText = 'Nothing here yet.',
  }: Props = $props();

  const undoStack = getUndoContext();

  let boardEl = $state<HTMLDivElement | null>(null);
  let draft = $state('');
  let composerEl = $state<HTMLTextAreaElement | null>(null);
  let undoButtonEl = $state<HTMLButtonElement | null>(null);

  /** The card being edited, and its draft text. */
  let editingId = $state<string | null>(null);
  let editDraft = $state('');
  /** On a narrow diagram, the placed chip opened by tap to read its text and controls. */
  let openChip = $state<string | null>(null);

  /** The narrow form (catalog §1.5): a vertical flow in placement order. */
  const narrow = new MediaQuery('(max-width: 40rem)');
  /** A diagram keeps its geometry at every width, so only a plain board flows when narrow. */
  const diagram = $derived(backdrop !== undefined);
  const flowing = $derived((narrow.current || ranked) && !diagram);
  /** Optimistic places of just-moved cards, until the `moveNote` echo carries them. */
  const localPos = new SvelteMap<string, { x: number; y: number }>();
  /** The card being dragged, and where on it the pointer grabbed (px from its top-left). */
  let dragging = $state<{ noteId: string; grab: { x: number; y: number } } | null>(null);

  /** Torn cards, held locally for the undo window before the delete commits. */
  let torn = $state<BoardCard[]>([]);
  let undoTimer: ReturnType<typeof setTimeout> | undefined;
  /** The room's undo entry for the open tear, so the stack drops it when the window closes. */
  let tearEntry: UndoEntry | undefined;

  const shown = $derived(cards.filter((card) => !torn.some((t) => t.noteId === card.noteId)));
  /** Each card's index in `shown`: its flow slot when it has no place yet. */
  const indexOf = $derived(new Map(shown.map((card, index) => [card.noteId, index])));
  const ordered = $derived(flowing && !ranked ? narrowOrder(shown, placeOf) : shown);
  /** On a diagram, a card with no place yet waits in the tray; everything else is on the board. */
  const onBoard = $derived(diagram ? ordered.filter(isPlaced) : ordered);
  const tray = $derived(diagram ? ordered.filter((card) => !isPlaced(card)) : []);

  function isPlaced(card: BoardCard): boolean {
    return !ranked && (card.pos !== undefined || localPos.has(card.noteId));
  }

  /** On a narrow diagram a placed chip expands on tap; its own controls keep their gestures. */
  function boardClick(event: MouseEvent): void {
    if (!diagram || !narrow.current) return;
    const target = event.target instanceof Element ? event.target : null;
    const card = target?.closest<HTMLElement>('.sticky-note.placed');
    if (card === null || card === undefined) return;
    const noteId = card.dataset.note;
    if (noteId === undefined) return;
    if (target?.closest('button, textarea, input, select, a[href]')) return;
    openChip = openChip === noteId ? null : noteId;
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

  // Cards already on the board: it only decides which cards are new. The first run takes the
  // board as it is, so cards already there are not arrivals.
  const seen = new SvelteSet<string>();
  let seeded = false;
  /** A post on its way: the first card of mine with this text is the one it made. */
  let pending: { text: string; arrived: (card: BoardCard) => void } | undefined;
  /** Notes others posted and nobody has touched yet: amber, until a touch or ~4s. */
  const arrived = new SvelteSet<string>();
  const ARRIVED_MS = 4_000;

  $effect(() => {
    const fresh = cards.filter((card) => !seen.has(card.noteId));
    for (const card of fresh) seen.add(card.noteId);
    if (!seeded) {
      seeded = true;
      return;
    }
    for (const card of fresh) {
      if (card.owner !== ownPeerId) {
        arrived.add(card.noteId);
        setTimeout(() => arrived.delete(card.noteId), ARRIVED_MS);
      } else if (pending?.text === card.text) {
        const { arrived: onArrived } = pending;
        pending = undefined;
        onArrived(card);
      }
    }
  });

  /** Run `onArrived` with the card my next post of this text makes. */
  function awaitCard(text: string, onArrived: (card: BoardCard) => void): void {
    pending = { text, arrived: onArrived };
  }

  function pushUndo(label: string, revert: () => void): void {
    undoStack?.push({ label, undo: revert });
  }

  function shortText(text: string): string {
    return text.length > 32 ? `${text.slice(0, 31)}…` : text;
  }

  function moveTo(card: BoardCard, wanted: { x: number; y: number }): void {
    const place = clampPlace ? clampPlace(card, wanted) : wanted;
    if (card.pos?.x === place.x && card.pos?.y === place.y) return;
    const before = placeOf(card, indexOf.get(card.noteId) ?? 0);
    localPos.set(card.noteId, place);
    onMove?.(card, place.x, place.y);
    pushUndo(`Undo: move "${shortText(card.text)}"`, () => {
      localPos.set(card.noteId, before);
      onMove?.(card, before.x, before.y);
    });
  }

  /** Close the undo window: the held cards are deleted. Their stack entry stays (undo re-posts). */
  function commitTorn(): void {
    const gone = torn;
    torn = [];
    for (const card of gone) onDelete?.(card);
  }

  function tearOff(card: BoardCard): void {
    if (readOnly || card.owner !== ownPeerId) return;
    // Keyboard focus on this card's controls would fall to the page: it moves to the next note
    // of mine, else to the toast's Undo (where Enter or Control Z brings the card back; a
    // focused composer would take Control Z as its own text undo).
    const hadFocus =
      boardEl?.querySelector(`[data-note="${card.noteId}"]`)?.contains(document.activeElement) ??
      false;
    const myNotes = ordered.filter((candidate) => candidate.owner === ownPeerId);
    const slot = myNotes.findIndex((candidate) => candidate.noteId === card.noteId);
    const next = myNotes[slot + 1] ?? myNotes[slot - 1];
    if (undoTimer !== undefined) clearTimeout(undoTimer);
    // A previous tear's window closed when this one opened: commit it, then hold this card.
    commitTorn();
    torn = [card];
    const at = isPlaced(card) ? placeOf(card, indexOf.get(card.noteId) ?? 0) : undefined;
    // Inside the window undo keeps the card; after it, undo posts the note again where it was.
    tearEntry = {
      get label() {
        return torn.some((t) => t.noteId === card.noteId)
          ? `Undo: delete "${shortText(card.text)}"`
          : `Undo: restore "${shortText(card.text)}"`;
      },
      undo: () => restore(card, at),
    };
    undoStack?.push(tearEntry);
    undoTimer = setTimeout(() => {
      commitTorn();
      undoTimer = undefined;
    }, 5_000);
    if (hadFocus) {
      void tick().then(() => {
        const target = next
          ? boardEl?.querySelector<HTMLElement>(`[data-note="${next.noteId}"] .note-body`)
          : null;
        (target ?? undoButtonEl ?? composerEl)?.focus();
      });
    }
  }

  /** Undo a tear: in the window the card never left; after it, post the note again at its place. */
  function restore(card: BoardCard, at: { x: number; y: number } | undefined): void {
    if (torn.some((t) => t.noteId === card.noteId)) {
      if (undoTimer !== undefined) clearTimeout(undoTimer);
      undoTimer = undefined;
      torn = [];
      return;
    }
    if (!onAdd) return;
    awaitCard(card.text, (fresh) => {
      if (at === undefined) return;
      localPos.set(fresh.noteId, at);
      onMove?.(fresh, at.x, at.y);
    });
    onAdd(card.text);
  }

  // A step change ends the undo window: the tear commits against the step the card was torn
  // from, so the next rung's carry never resurrects it (and undo cannot re-post it there).
  // Ordinary updates (a new card, an edit) leave the window open.
  let previousStepId = untrack(() => stepId);
  $effect(() => {
    if (stepId !== previousStepId) {
      previousStepId = stepId;
      localPos.clear();
      dragging = null;
      openChip = null;
      if (undoTimer !== undefined) clearTimeout(undoTimer);
      undoTimer = undefined;
      commitTorn();
      if (tearEntry !== undefined) undoStack?.remove(tearEntry);
      tearEntry = undefined;
    }
  });

  // The edit textarea takes focus once, when an edit opens — not on every view update:
  // re-focusing mid-edit would blur-commit and reopen the card under the pointer.
  let focusedEdit: string | null = null;
  $effect(() => {
    if (editingId !== null && focusedEdit !== editingId) {
      focusedEdit = editingId;
      const input = boardEl?.querySelector<HTMLTextAreaElement>('.note-edit-field');
      input?.focus();
      input?.setSelectionRange(input.value.length, input.value.length);
    } else if (editingId === null) {
      focusedEdit = null;
    }
  });

  /** The toast's Undo: the same revert the room's stack runs for this tear. */
  function undoTear(): void {
    const entry = tearEntry;
    if (entry === undefined) return;
    undoStack?.remove(entry);
    // The toast's button leaves with the toast: the card it brings back takes the keyboard.
    const card = torn[0];
    entry.undo();
    if (card) focusBody(card.noteId);
  }

  /** Notes whose text runs past the card's clamp: only those get a "Read all of it" control. */
  const clipped = new SvelteSet<string>();
  /** Notes the reader has opened in full. */
  const expanded = new SvelteSet<string>();

  /** Keeps `clipped` true for a card whose text is taller than its clamp (re-measured on resize). */
  function clipWatch(noteId: string) {
    return (node: HTMLElement) => {
      const measure = () => {
        if (node.scrollHeight > node.clientHeight + 1) clipped.add(noteId);
        else clipped.delete(noteId);
      };
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(node);
      return () => observer.disconnect();
    };
  }

  function toggleExpanded(noteId: string): void {
    if (expanded.has(noteId)) expanded.delete(noteId);
    else expanded.add(noteId);
  }

  /** Keyboard focus goes to a card's body once the control that had it has left the DOM. */
  function focusBody(noteId: string): void {
    void tick().then(() =>
      boardEl?.querySelector<HTMLElement>(`[data-note="${noteId}"] .note-body`)?.focus(),
    );
  }

  /** A commit just closed an edit: the click events of that same gesture must not reopen it. */
  let suppressEditUntil = 0;
  /**
   * A drag that began on the note's text ends with that button's click, which must not open the
   * editor. Only that one click is swallowed: the next press anywhere clears the flag.
   */
  let dragClick = false;

  function startEdit(card: BoardCard): void {
    if (readOnly || card.owner !== ownPeerId) return;
    if (dragClick) {
      dragClick = false;
      return;
    }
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
    if (text !== '' && live && text !== live.text) {
      const before = live.text;
      onEdit?.(live, text);
      pushUndo(`Undo: edit "${shortText(before)}"`, () => onEdit?.(live, before));
    }
  }

  function post(event?: SubmitEvent): void {
    event?.preventDefault();
    const text = draft.trim();
    if (text === '' || !onAdd) return;
    awaitCard(text, (card) => {
      if (onDelete === undefined) return;
      pushUndo(`Undo: post "${shortText(text)}"`, () => {
        // Gone already (a torn copy was committed): nothing left to delete.
        const live = cards.find((candidate) => candidate.noteId === card.noteId);
        if (live) onDelete?.(live);
      });
    });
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
      // dnd-kit refuses a drag that starts on a button. The note's text is a button (it opens the
      // editor on a click), and it is where people grab a card, so a press there may still drag;
      // the card's other buttons (dot, set aside) stay presses only.
      preventActivation: (event) => {
        const target = event.target instanceof Element ? event.target : null;
        const control = target?.closest('button, input, textarea, select, a[href]');
        return (
          control !== null && control !== undefined && !control.classList.contains('note-body')
        );
      },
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
          ? 'Set aside. Control Z brings it back.'
          : 'The note is placed.',
  };

  function dragStart(event: DragStartEvent): void {
    // At the lift, `position.current` is the press point (dnd-kit's snapshot has no `initial`).
    const { source, position } = event.operation;
    if (!source?.element) return;
    const rect = source.element.getBoundingClientRect();
    dragging = {
      noteId: String(source.id),
      grab: { x: position.current.x - rect.left, y: position.current.y - rect.top },
    };
  }

  function dragEnd(event: DragEndEvent): void {
    const drag = dragging;
    dragging = null;
    dragClick = true;
    window.addEventListener('pointerdown', () => (dragClick = false), {
      capture: true,
      once: true,
    });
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

  /** The keyboard path on a card's body: arrows nudge, Delete tears off (Ctrl+Z is the room's). */
  function cardKey(event: KeyboardEvent, card: BoardCard, index: number): void {
    if (editingId === card.noteId) return;
    const mine = card.owner === ownPeerId && !readOnly;
    if ((event.key === 'Delete' || event.key === 'Backspace') && mine) {
      event.preventDefault();
      tearOff(card);
      return;
    }
    if (!mine || !onMove || ranked) return;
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
      if (fromTray) focusBody(card.noteId);
    }
  }

  function editKey(event: KeyboardEvent, card: BoardCard): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      commitEdit(card.noteId);
      focusBody(card.noteId);
    } else if (event.key === 'Escape') {
      editingId = null;
      focusBody(card.noteId);
    }
  }

  function composerKey(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      post();
    }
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
  <div class="board-frame h-full w-full">
    {#if diagram && (tray.length > 0 || shown.length === 0)}
      <div class="board-tray" data-testid="board-tray">
        <p class="tray-hint">{shown.length === 0 ? emptyText : trayHint}</p>
        <div class="tray-cards">
          {#each tray as card (card.noteId)}
            {@render sticky(card)}
          {/each}
        </div>
      </div>
    {/if}
    <div class={diagram ? 'diagram-scroll' : 'board-wrap'}>
      <DropZone
        id="board:{testId}"
        class={diagram ? 'note-board diagram' : 'note-board'}
        data-testid={testId}
        data-layout=""
        bind:element={boardEl}
        onclick={boardClick}
      >
        {@render backdrop?.()}
        {#each onBoard as card (card.noteId)}
          {@render sticky(card)}
        {/each}
        {#if shown.length === 0 && !diagram}
          <p class="board-empty" data-testid="board-empty">{emptyText}</p>
        {/if}
        {#if dragging !== null && !diagram}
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

    {#if dragging !== null && diagram}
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

    {#if torn.length > 0}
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
      <form class="board-composer" onsubmit={post}>
        <textarea
          class="textarea max-h-32 min-h-12 [field-sizing:content] text-base"
          data-testid="note-input"
          bind:this={composerEl}
          bind:value={draft}
          onkeydown={composerKey}
          placeholder={composerPlaceholder}
          maxlength="2000"
          rows="1"></textarea>
        <button
          type="submit"
          class="btn btn-primary btn-circle"
          data-testid="save-note"
          aria-label="Post note"
        >
          <Plus size={20} aria-hidden="true" />
        </button>
      </form>
    {/if}
  </div>
</DragDropProvider>

{#snippet sticky(card: BoardCard)}
  {@const index = indexOf.get(card.noteId) ?? 0}
  {@const mine = card.owner === ownPeerId && !readOnly}
  <StickyCard
    {card}
    ink={inkOfOwner(card.owner, roster)}
    place={placeOf(card, index)}
    placed={!flowing && isPlaced(card)}
    movable={mine && onMove !== undefined && !ranked}
    reorderable={mine && onMove !== undefined && flowing && !ranked}
    fixed={ranked}
    staying={() => shown.some((candidate) => candidate.noteId === card.noteId)}
    arrived={arrived.has(card.noteId)}
    chipOpen={diagram && narrow.current && openChip === card.noteId}
    onintent={() => arrived.delete(card.noteId)}
  >
    {#if editingId === card.noteId}
      <textarea
        class="note-edit-field"
        data-testid="note-edit"
        aria-label="Edit note"
        value={editDraft}
        oninput={(event) => {
          editDraft = event.currentTarget.value;
        }}
        onkeydown={(event) => editKey(event, card)}
        onblur={() => commitEdit(card.noteId)}
        maxlength="2000"
        rows="3"></textarea>
    {:else if mine}
      <button
        type="button"
        class="note-body"
        data-testid="note-body"
        onclick={() => startEdit(card)}
        onkeydown={(event) => cardKey(event, card, index)}
      >
        <span
          class="note-text"
          class:clamped={!expanded.has(card.noteId)}
          data-testid="note-text"
          {@attach clipWatch(card.noteId)}
        >
          {card.text}
        </span><span class="sr-only"> Enter edits, Delete removes.</span>
      </button>
    {:else}
      <p
        class="note-text"
        class:clamped={!expanded.has(card.noteId)}
        data-testid="note-text"
        {@attach clipWatch(card.noteId)}
      >
        {card.text}
      </p>
    {/if}
    {#if editingId !== card.noteId && (clipped.has(card.noteId) || expanded.has(card.noteId))}
      <button
        type="button"
        class="note-more"
        aria-expanded={expanded.has(card.noteId)}
        onclick={() => toggleExpanded(card.noteId)}
      >
        {expanded.has(card.noteId) ? 'Show less' : 'Read all of it'}
      </button>
    {/if}
    {#if cardAttachments}
      {@render cardAttachments(card)}
    {/if}
    <footer class="note-foot">
      <span class="note-author">{card.ownerName}</span>
      <RelayedBy name={card.relayedBy} />
      {#if rungLabel && (card.bornStepId !== card.stepId || card.bornStructure !== undefined)}
        {@const origin = card.bornStructure ?? rungLabel(card.bornStepId)}
        <span
          class="note-tag"
          data-testid="note-born"
          title={card.bornStructure ? `From ${card.bornStructure}` : `Born in ${origin}`}
        >
          {origin}
        </span>
      {/if}
      {#if card.held}
        <span class="note-tag" data-testid="note-held">held</span>
      {/if}
      {#if onDot}
        {@const count = dotCount?.(card) ?? 0}
        {@const dotted = myDot?.(card) ?? false}
        <button
          type="button"
          class="note-dot"
          class:on={dotted}
          data-testid="note-dot"
          aria-pressed={dotted}
          aria-label={dotted ? 'Take your dot back' : 'Put a dot on this note'}
          disabled={!dotted && (dotsLeft ?? 0) <= 0}
          onclick={(event) => {
            event.stopPropagation();
            dot(card, dotted);
          }}
        >
          <span class="dot-mark" aria-hidden="true"></span>
          {#if count > 0}<span data-testid="note-dot-count">{count}</span>{/if}
        </button>
      {/if}
      {#if cardExtras}
        {@render cardExtras(card)}
      {/if}
      {#if mine}
        <button
          type="button"
          class="note-tear"
          data-testid="note-tear"
          aria-label="Set this note aside"
          onclick={(event) => {
            event.stopPropagation();
            tearOff(card);
          }}
        >
          <X size={16} aria-hidden="true" />
        </button>
      {/if}
    </footer>
  </StickyCard>
{/snippet}
