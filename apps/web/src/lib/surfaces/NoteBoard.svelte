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

  import {
    Accessibility,
    Feedback,
    PointerActivationConstraints,
    PointerSensor,
    type DragEndEvent,
    type DragStartEvent,
  } from '@dnd-kit/dom';
  import { DragDropProvider } from '@dnd-kit/svelte';
  import { Plus, Reply, X } from '@lucide/svelte';
  import { tick, untrack, type Snippet } from 'svelte';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';

  import RelayedBy from '#lib/RelayedBy.svelte';
  import { iconClass } from '#lib/icon-roles';
  import EmojiPicker from '#lib/notes/EmojiPicker.svelte';
  import InkMenu from '#lib/notes/InkMenu.svelte';
  import SymbolPicker from '#lib/notes/SymbolPicker.svelte';
  import { chooseInk, preferredInk } from '#lib/notes/ink-choice.svelte';
  import { stackReplies } from '#lib/notes/reply-stack';
  import { symbolsOf } from '#lib/notes/symbol';
  import { longPressTip } from '#lib/ui/tip';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { getUndoContext, type UndoEntry } from '#lib/ui/undo.svelte';
  import AudienceTag, { type Audience } from './AudienceTag.svelte';

  import {
    clamp01,
    colorIndexOf,
    dropPlace,
    flowPosition,
    inkIndexOfCard,
    inkOfCard,
    narrowOrder,
    reorderPlace,
    type BoardCard,
    type InkMember,
  } from './board';
  import DropZone from './DropZone.svelte';
  import { glideMoved, layoutRects } from './motion';
  import { getRoomActions } from '#lib/room-actions';
  import StickyCard from './StickyCard.svelte';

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
    /** Step-specific widgets shown in a strip directly under the note face (never inside it). */
    readonly cardStrip?: Snippet<[BoardCard]>;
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
    backdrop,
    trayHint = 'Drag each card onto the board.',
    readOnly = false,
    ranked = false,
    testId = 'note-board',
    emptyText = 'Nothing here yet.',
  }: Props = $props();

  const undoStack = getUndoContext();
  const noteActions = getRoomActions();
  const canReply = $derived(noteActions !== undefined && onAdd !== undefined && !readOnly);

  let boardEl = $state<HTMLDivElement | null>(null);
  let draft = $state('');
  let composerEl = $state<HTMLTextAreaElement | null>(null);
  let undoTimer: ReturnType<typeof setTimeout> | undefined;
  let undoButtonEl = $state<HTMLButtonElement | null>(null);

  /** The card being edited, and its draft text. */
  let editingId = $state<string | null>(null);
  let editDraft = $state('');
  let editEl = $state<HTMLTextAreaElement | null>(null);
  /** A press on the edit tools keeps the edit open even where buttons do not take focus. */
  let editToolPointer = false;
  /** The card whose inline reply composer is open, and its draft. */
  let replyingId = $state<string | null>(null);
  let replyDraft = $state('');
  let replyEl = $state<HTMLTextAreaElement | null>(null);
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
  /** The card being dragged, and where on it the pointer grabbed (px from its top-left). */
  let dragging = $state<{ noteId: string; grab: { x: number; y: number } } | null>(null);

  /** Torn cards, held locally for the undo window before the delete commits. */
  let torn = $state<BoardCard[]>([]);
  /** The room's undo entry for the open tear, so the stack drops it when the window closes. */
  let tearEntry: UndoEntry | undefined;

  const shown = $derived(cards.filter((card) => !torn.some((t) => t.noteId === card.noteId)));
  /** Root cards with the replies that stack under them; ranked boards order roots only. */
  const stacks = $derived(stackReplies(shown));
  const roots = $derived(stacks.map((stack) => stack.root));
  const stackOf = $derived(new Map(stacks.map((stack) => [stack.root.noteId, stack])));
  const repliesById = $derived(
    new Set(stacks.flatMap((stack) => stack.replies.map((card) => card.noteId))),
  );
  /** Each root's index in `roots`: its flow slot when it has no place yet. */
  const indexOf = $derived(new Map(roots.map((card, index) => [card.noteId, index])));
  const ordered = $derived.by(() => {
    if (!flowing || ranked) return roots;
    const byPlace = narrowOrder(roots, placeOf);
    if (!column) return byPlace;
    // Column view only: a stable sort puts my own cards first, then everyone else's, each in
    // placement order.
    return [
      ...byPlace.filter((card) => card.owner === ownPeerId),
      ...byPlace.filter((card) => card.owner !== ownPeerId),
    ];
  });
  /** On a diagram that keeps its geometry, an unplaced root waits in the tray; rest sit on the board. */
  const onBoard = $derived(geometry ? ordered.filter(isPlaced) : ordered);
  const tray = $derived(geometry ? ordered.filter((card) => !isPlaced(card)) : []);

  function isPlaced(card: BoardCard): boolean {
    return (
      !ranked &&
      !repliesById.has(card.noteId) &&
      (card.pos !== undefined || localPos.has(card.noteId))
    );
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
    if (canMove !== undefined && !canMove(card, place.x, place.y)) return;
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
    const myNotes = shown.filter((candidate) => candidate.owner === ownPeerId);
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

  // A sitting change (structure, step or round) clears unsent drafts, as the writing dock does.
  const sitting = $derived(stepKey !== '' ? stepKey : stepId);
  let previousSitting = untrack(() => sitting);
  $effect(() => {
    if (sitting === previousSitting) return;
    previousSitting = sitting;
    draft = '';
    editingId = null;
    editDraft = '';
    replyingId = null;
    replyDraft = '';
  });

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
      replyingId = null;
      replyDraft = '';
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

  // A reply composer takes focus when it opens, once per card.
  let focusedReply: string | null = null;
  $effect(() => {
    if (replyingId !== null && focusedReply !== replyingId) {
      focusedReply = replyingId;
      void tick().then(() => {
        replyEl?.focus();
        replyEl?.setSelectionRange(replyEl.value.length, replyEl.value.length);
      });
    } else if (replyingId === null) {
      focusedReply = null;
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

  /** Recolour a card (its author, or a facilitator); the author's roster ink clears with `null`. */
  function recolorCard(card: BoardCard, ink: number): void {
    if (noteActions === undefined) return;
    const ownInk = colorIndexOf(card.owner, roster);
    noteActions.recolor(card, ink === ownInk ? null : ink);
  }

  /** Whether the viewer may recolour this card: its author, or a facilitator. */
  function mayRecolor(card: BoardCard): boolean {
    return !readOnly && noteActions !== undefined && noteActions.canRecolor(card);
  }

  /** Open or close the inline reply composer under one card. */
  function toggleReply(card: BoardCard): void {
    if (replyingId === card.noteId) {
      replyingId = null;
      replyDraft = '';
      focusReplyButton(card.noteId);
      return;
    }
    replyingId = card.noteId;
    replyDraft = '';
  }

  function focusReplyButton(noteId: string): void {
    void tick().then(() =>
      boardEl?.querySelector<HTMLElement>(`[data-note="${noteId}"] .note-reply`)?.focus(),
    );
  }

  function postReply(card: BoardCard): void {
    const text = replyDraft.trim();
    if (text === '' || noteActions === undefined || !canReply) return;
    noteActions.reply(card, text);
    replyingId = null;
    replyDraft = '';
    focusBody(card.noteId);
  }

  function replyKey(event: KeyboardEvent, card: BoardCard): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      postReply(card);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      replyingId = null;
      replyDraft = '';
      focusReplyButton(card.noteId);
    }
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

  /** Post one note's text (a submitted draft or a tapped symbol) with its undo entry. */
  function postText(text: string): void {
    if (text.trim() === '' || !onAdd || composerDisabled) return;
    awaitCard(text, (card) => {
      if (onDelete === undefined) return;
      pushUndo(`Undo: post "${shortText(text)}"`, () => {
        // Gone already (a torn copy was committed): nothing left to delete.
        const live = cards.find((candidate) => candidate.noteId === card.noteId);
        if (live) onDelete?.(live);
      });
    });
    onAdd(text);
  }

  function post(event?: SubmitEvent): void {
    event?.preventDefault();
    const text = draft.trim();
    if (text === '') return;
    postText(text);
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
    // Anything else (no target, or a flowing board): the card goes home.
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
    if (!mine || !onMove || ranked || flowDiagram || repliesById.has(card.noteId)) return;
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
      const fromTray = geometry && !isPlaced(card);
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

  function editToolDown(): void {
    editToolPointer = true;
    setTimeout(() => {
      editToolPointer = false;
    }, 0);
  }

  /** Leaving the edit field commits, unless focus moved to the card's own edit tools. */
  function editBlur(event: FocusEvent, card: BoardCard): void {
    if (editToolPointer) return;
    const next = event.relatedTarget;
    const tools =
      event.currentTarget instanceof Element
        ? event.currentTarget.closest('.note-edit-tools')
        : null;
    if (next instanceof Node && tools?.contains(next)) return;
    commitEdit(card.noteId);
  }

  function focusBody(noteId: string): void {
    void tick().then(() =>
      boardEl?.querySelector<HTMLElement>(`[data-note="${noteId}"] .note-body`)?.focus(),
    );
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
  <div
    class="board-frame"
    data-column={column ? '' : undefined}
    data-flow={column && !geometry ? '' : undefined}
  >
    {#if geometry && (tray.length > 0 || shown.length === 0)}
      <div class="board-tray" data-testid="board-tray">
        <p class="tray-hint">{shown.length === 0 ? emptyText : trayHint}</p>
        <div class="tray-cards" data-scroll-x>
          {#each tray as root (root.noteId)}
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
        {#each onBoard as root (root.noteId)}
          {@render stack(root)}
        {/each}
        {#if shown.length === 0 && !geometry}
          <p class="board-empty" data-testid="board-empty">{emptyText}</p>
        {/if}
        {#if dragging !== null && !geometry}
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

    {#if dragging !== null && geometry}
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
      {#if composerDisabled && composerDisabledLabel !== undefined}
        <p class="composer-writer-note" role="status" data-testid="composer-writer-only">
          {composerDisabledLabel}
        </p>
      {/if}
      <form class="board-composer note-composer" onsubmit={post}>
        <fieldset class="contents" disabled={composerDisabled}>
          <div class="composer-main">
            <InkMenu ink={$preferredInk} onPick={chooseInk} />
            <div class="composer-field">
              <textarea
                class="textarea max-h-32 min-h-12 [field-sizing:content] text-base"
                data-testid="note-input"
                data-artifact={composerArtifact}
                data-note-composer={composerArtifact}
                bind:this={composerEl}
                bind:value={draft}
                onkeydown={composerKey}
                placeholder={shownPlaceholder}
                maxlength="2000"
                rows="1"></textarea>
              <EmojiPicker
                target={() => composerEl}
                onInput={(value) => {
                  draft = value;
                }}
              />
              <SymbolPicker disabled={composerDisabled} onPick={(symbol) => postText(symbol)} />
            </div>
          </div>
          <button
            type="submit"
            class="btn btn-primary btn-circle"
            data-testid="save-note"
            aria-label="Post note"
          >
            <Plus size={20} aria-hidden="true" />
          </button>
          {#if audience}
            <div class="composer-meta">
              <AudienceTag {audience} label={audienceLabel} plain />
            </div>
          {/if}
        </fieldset>
      </form>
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
    {@const place = placeOf(root, indexOf.get(root.noteId) ?? 0)}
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
        {@render sticky(reply, true, false)}
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet bornTag(card: BoardCard)}
  {#if rungLabel && (card.bornStepId !== card.stepId || card.bornStructure !== undefined)}
    {@const origin = card.bornStructure ?? rungLabel(card.bornStepId)}
    <span
      class="note-provenance"
      data-testid="note-born"
      title={card.bornStructure ? `From ${card.bornStructure}` : `Born in ${origin}`}
    >
      From {origin}
    </span>
  {/if}
{/snippet}

{#snippet unit(card: BoardCard, positioned: boolean)}
  {@const born =
    rungLabel !== undefined &&
    (card.bornStepId !== card.stepId || card.bornStructure !== undefined)}
  {#if cardStrip || born}
    {@const place = placeOf(card, indexOf.get(card.noteId) ?? 0)}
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
      {@render sticky(card, false, positioned, positioned)}
      <div class="note-strip">
        {#if born}{@render bornTag(card)}{/if}
        {#if cardStrip}{@render cardStrip(card)}{/if}
      </div>
    </div>
  {:else}
    {@render sticky(card, false, positioned)}
  {/if}
{/snippet}

{#snippet sticky(card: BoardCard, isReply: boolean, placed: boolean, zeroPlace = false)}
  {@const index = isReply ? 0 : (indexOf.get(card.noteId) ?? 0)}
  {@const mine = card.owner === ownPeerId && !readOnly}
  {@const symbols = symbolsOf(card.text)}
  <StickyCard
    {card}
    ink={inkOfCard(card, roster)}
    place={isReply || zeroPlace ? { x: 0, y: 0 } : placeOf(card, index)}
    {placed}
    movable={mine && !isReply && onMove !== undefined && !ranked && !flowDiagram}
    reorderable={mine && !isReply && onMove !== undefined && flowing && !ranked && !diagram}
    fixed={ranked || isReply || flowDiagram}
    staying={() => shown.some((candidate) => candidate.noteId === card.noteId)}
    arrived={arrived.has(card.noteId)}
    chipOpen={chipMode && openChip === card.noteId}
    onintent={() => arrived.delete(card.noteId)}
  >
    {#if editingId === card.noteId}
      <div class="note-edit-tools">
        <textarea
          class="note-edit-field"
          data-testid="note-edit"
          data-note-edit
          data-note-icon
          aria-label="Edit note"
          value={editDraft}
          bind:this={editEl}
          oninput={(event) => {
            editDraft = event.currentTarget.value;
          }}
          onkeydown={(event) => editKey(event, card)}
          onblur={(event) => editBlur(event, card)}
          maxlength="2000"
          rows="3"></textarea>
        <div
          class="note-edit-controls"
          role="group"
          aria-label="Note edit tools"
          onpointerdown={editToolDown}
        >
          <EmojiPicker
            target={() => editEl}
            noteIcon
            onInput={(value) => {
              editDraft = value;
            }}
          />
        </div>
      </div>
    {:else if mine}
      <button
        type="button"
        class="note-body"
        data-testid="note-body"
        data-note-icon
        onclick={() => startEdit(card)}
        onkeydown={(event) => cardKey(event, card, index)}
      >
        {#if symbols !== null}
          <span class="note-text symbol-text" data-testid="note-text">
            <span class="symbol-glyphs" aria-hidden="true">
              {#each symbols as symbol, symbolIndex (symbolIndex)}<span>{symbol}</span>{/each}
            </span>
            <span class="sr-only">{card.text}</span>
          </span>
        {:else}
          <span
            class="note-text"
            class:clamped={!expanded.has(card.noteId)}
            data-testid="note-text"
            {@attach clipWatch(card.noteId)}
          >
            {card.text}
          </span>
        {/if}<span class="sr-only"> Enter edits, Delete removes.</span>
      </button>
    {:else}
      {#if symbols !== null}
        <p class="note-text symbol-text" data-testid="note-text">
          <span class="symbol-glyphs" aria-hidden="true">
            {#each symbols as symbol, symbolIndex (symbolIndex)}<span>{symbol}</span>{/each}
          </span>
          <span class="sr-only">{card.text}</span>
        </p>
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
    {/if}
    {#if editingId !== card.noteId && symbols === null && (clipped.has(card.noteId) || expanded.has(card.noteId))}
      <button
        type="button"
        class="note-more"
        data-note-icon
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
      {#if card.held}
        <AudienceTag audience="you" label="Only you" testId="note-held" />
      {/if}
      {#if mayRecolor(card)}
        <InkMenu
          ink={inkIndexOfCard(card, roster)}
          onPick={(ink) => recolorCard(card, ink)}
          palette
          testId="note-colour"
        />
      {/if}
      {#if canReply}
        <button
          type="button"
          class="note-reply tip"
          data-testid="note-reply"
          data-note-icon
          data-tip="Reply"
          data-tip-align="end"
          aria-label={`Reply to ${card.ownerName}'s card`}
          aria-expanded={replyingId === card.noteId}
          onclick={(event) => {
            event.stopPropagation();
            toggleReply(card);
          }}
          {@attach longPressTip}
        >
          <Reply size={16} strokeWidth={1.75} class={iconClass('action')} aria-hidden="true" />
        </button>
      {/if}
      {#if onDot}
        {@const count = dotCount?.(card) ?? 0}
        {@const dotted = myDot?.(card) ?? false}
        <button
          type="button"
          class="note-dot tip"
          data-note-icon
          class:on={dotted}
          data-testid="note-dot"
          data-tip={dotted ? 'Take your dot back' : 'Put a dot on this note'}
          data-tip-align="end"
          aria-pressed={dotted}
          aria-label={dotted ? 'Take your dot back' : 'Put a dot on this note'}
          disabled={!dotted && (dotsLeft ?? 0) <= 0}
          onclick={(event) => {
            event.stopPropagation();
            dot(card, dotted);
          }}
          {@attach longPressTip}
        >
          <span class="dot-mark {iconClass('action')}" aria-hidden="true"></span>
          {#if count > 0}<span data-testid="note-dot-count">{count}</span>{/if}
        </button>
      {/if}
      {#if cardExtras}
        {@render cardExtras(card)}
      {/if}
      {#if mine}
        <button
          type="button"
          class="note-tear tip"
          data-testid="note-tear"
          data-note-icon
          data-tip="Set aside"
          data-tip-side="left"
          aria-label="Set this note aside"
          onclick={(event) => {
            event.stopPropagation();
            tearOff(card);
          }}
          {@attach longPressTip}
        >
          <X size={16} class={iconClass('negate')} aria-hidden="true" />
        </button>
      {/if}
    </footer>
    {#if replyingId === card.noteId}
      <form
        class="note-reply-form"
        onsubmit={(event) => {
          event.preventDefault();
          postReply(card);
        }}
      >
        <textarea
          class="textarea textarea-sm note-reply-input"
          data-testid="reply-input"
          data-note-icon
          data-reply-to={card.noteId}
          aria-label={`Reply to ${card.ownerName}`}
          placeholder={forPointer(`Reply to ${card.ownerName}… Enter to post`)}
          rows="1"
          maxlength="2000"
          bind:this={replyEl}
          bind:value={replyDraft}
          onkeydown={(event) => replyKey(event, card)}></textarea>
        <EmojiPicker
          target={() => replyEl}
          noteIcon
          onInput={(value) => {
            replyDraft = value;
          }}
        />
        <button
          type="submit"
          class="btn btn-primary btn-circle btn-sm"
          data-testid="reply-save"
          data-note-icon
          aria-label="Post reply"
        >
          <Reply size={15} aria-hidden="true" />
        </button>
      </form>
    {/if}
  </StickyCard>
{/snippet}

<style>
  /* Trailing, so the card's middle stays a grab surface (a press on a control never lifts it). */
  .note-reply {
    display: inline-grid;
    place-items: center;
    width: 1.75rem;
    height: 1.75rem;
    margin-inline-start: auto;
    padding: 0;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: inherit;
    opacity: 0.8;
    cursor: pointer;
  }

  .note-reply:hover,
  .note-reply:focus-visible {
    opacity: 1;
    background: color-mix(in oklab, currentColor 12%, transparent);
  }

  .note-edit-tools {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }

  .note-edit-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }

  .note-reply-form {
    display: flex;
    align-items: flex-end;
    gap: 0.35rem;
  }

  .note-reply-input {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 2.25rem;
  }

  /* The author line shares the row with the card's controls: it shrinks and ellipsizes so a
     control never sits over the name and the note keeps one shape whether or not the surface
     shows per-note icons. */
  .note-foot {
    row-gap: 0.35rem;
  }
  .note-author {
    flex: 1 1 0;
    max-width: 100%;
  }

  .note-composer {
    flex-wrap: wrap;
  }

  .composer-main {
    display: flex;
    flex: 1 1 14rem;
    align-items: stretch;
    gap: 0.4rem;
    min-width: 0;
  }

  .composer-field {
    display: flex;
    flex: 1 1 auto;
    align-items: flex-end;
    gap: 0.35rem;
    min-width: 0;
  }

  .composer-field :global(.textarea) {
    min-width: 0;
  }

  /* The second row: who will see the card. */
  .composer-meta {
    flex: 1 0 100%;
    min-width: 0;
  }

  /* On a narrow board the field takes the whole row and the swatch, emoji, symbols and send
     sit on one row beneath it, so the writing space is not squeezed by three icons (the
     placeholder stays on one line). The audience line sits in the spare fifth column of that
     row rather than adding a third row, so the composer stays short enough to dock at a
     phone's lower edge and be seen without scrolling. Flattening the main/field wrappers into
     the form grid keeps the DOM order: swatch, field, pickers, send, audience. */
  .board-frame[data-column] .note-composer {
    display: grid;
    grid-template-columns: auto auto auto auto minmax(0, 1fr);
    align-items: center;
    column-gap: 0.35rem;
    row-gap: 0.35rem;
  }
  .board-frame[data-column] .note-composer .composer-main,
  .board-frame[data-column] .note-composer .composer-field {
    display: contents;
  }
  .board-frame[data-column] .note-composer :global(.textarea) {
    grid-row: 1;
    grid-column: 1 / -1;
    width: 100%;
    min-width: 0;
  }
  .board-frame[data-column] .note-composer .composer-meta {
    grid-row: 2;
    grid-column: 5;
    align-self: center;
  }
  @media (max-width: 47.99rem) {
    .note-composer {
      display: grid;
      grid-template-columns: auto auto auto auto minmax(0, 1fr);
      align-items: center;
      column-gap: 0.35rem;
      row-gap: 0.35rem;
    }
    .note-composer .composer-main,
    .note-composer .composer-field {
      display: contents;
    }
    .note-composer :global(.textarea) {
      grid-row: 1;
      grid-column: 1 / -1;
      width: 100%;
      min-width: 0;
    }
    .note-composer .composer-meta {
      grid-row: 2;
      grid-column: 5;
      align-self: center;
    }
  }
</style>
