<script lang="ts">
  // The sticky-note board (catalog §2.1, the shared primitive every surface composes).
  //
  // Paper cards on a table: drag to rearrange (the place is shared state), tap to edit in
  // place, tear off with an undo, an always-ready composer where Enter posts. Every gesture
  // has a keyboard path: Tab to a card, arrows nudge, Enter edits, Delete tears off, Ctrl+Z
  // undoes. At 360px the board is a vertical flow with the same gestures.
  //
  // The component owns no session state: cards come in as data, gestures go out as callbacks.
  // While a card is held by the pointer its place is local (no command per pixel); the drop
  // commits one `moveNote`. A tear-off is local until the undo window closes, then one
  // `deleteNote` — the undo never needs a round trip.

  import type { Snippet } from 'svelte';
  import {
    clamp01,
    colorIndexOf,
    flowPosition,
    NOTE_COLORS,
    tiltOf,
    type BoardCard,
  } from './board';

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
    onDelete,
    dotCount,
    myDot,
    onDot,
    dotsLeft,
    composerPlaceholder = 'Write a note… Enter to post',
    cardExtras,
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

  /** The card under the pointer, and its live place (fractions). */
  let dragId = $state<string | null>(null);
  let dragPos = $state<{ x: number; y: number } | null>(null);

  /** Torn cards, held locally for the undo window before the delete commits. */
  let torn = $state<BoardCard[]>([]);
  let undoTimer: ReturnType<typeof setTimeout> | undefined;

  const shown = $derived(cards.filter((card) => !torn.some((t) => t.noteId === card.noteId)));

  function placeOf(card: BoardCard, index: number): { x: number; y: number } {
    if (dragId === card.noteId && dragPos) return dragPos;
    return card.pos ?? flowPosition(index);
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

  /**
   * Pointer gestures: a press only arms the drag; the card lifts once the pointer actually
   * moves (so a plain click stays a click-to-edit, catalog §2.1). The place follows the
   * pointer live and commits on release.
   */
  let armed: {
    card: BoardCard;
    index: number;
    x: number;
    y: number;
    onTear: boolean;
    onDot: boolean;
  } | null = null;
  /** A drag that just landed must not also read as a click-to-edit. */
  let justDragged = false;

  function press(event: PointerEvent, card: BoardCard, index: number): void {
    const target = event.target as HTMLElement;
    const onTear = target.closest('.sticky-tear') !== null;
    const onDot = target.closest('.sticky-dot') !== null;
    // A dot is anyone's gesture (voting on a neighbour's card is the point); a tear or an
    // edit is the author's. A dot button never lifts the card.
    if (onDot) {
      if (readOnly) return;
      armed = { card, index, x: event.clientX, y: event.clientY, onTear: false, onDot: true };
      return;
    }
    if (readOnly || card.owner !== ownPeerId || editingId === card.noteId) return;
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    armed = { card, index, x: event.clientX, y: event.clientY, onTear, onDot: false };
    // The tear button is a click of its own: no capture, so its click event stays its own.
    if (!onTear) (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  function dragMove(event: PointerEvent, card: BoardCard): void {
    if (armed && armed.card.noteId === card.noteId && dragId === null) {
      const distance = Math.hypot(event.clientX - armed.x, event.clientY - armed.y);
      if (distance < 4) return;
      dragId = card.noteId;
      // A card lifted out of the grid keeps its on-screen place until the pointer moves it:
      // seed the fractions from where it actually sits, not from a flow slot.
      const board = boardEl?.getBoundingClientRect();
      const lifted = (event.currentTarget as HTMLElement).getBoundingClientRect();
      dragPos = board
        ? {
            x: clamp01((lifted.left - board.left) / board.width),
            y: clamp01((lifted.top - board.top) / board.height),
          }
        : placeOf(card, armed.index);
    }
    if (dragId !== card.noteId || !boardEl) return;
    const rect = boardEl.getBoundingClientRect();
    dragPos = {
      x: clamp01((event.clientX - rect.left) / rect.width - 0.1),
      y: clamp01((event.clientY - rect.top) / rect.height - 0.06),
    };
  }

  function drop(card: BoardCard): void {
    const wasArmed = armed;
    armed = null;
    if (wasArmed?.card.noteId !== card.noteId) return;
    if (wasArmed.onTear) {
      tearOff(card);
      return;
    }
    if (wasArmed.onDot) {
      onDot?.(card);
      return;
    }
    if (dragId !== card.noteId) return;
    const pos = dragPos;
    dragId = null;
    justDragged = true;
    dragPos = null;
    if (pos && (pos.x !== card.pos?.x || pos.y !== card.pos?.y)) onMove?.(card, pos.x, pos.y);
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
    const step = 0.02;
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
      onMove(card, clamp01(pos.x + move[0]), clamp01(pos.y + move[1]));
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

<div class="note-board" data-testid={testId} bind:this={boardEl}>
  {#each shown as card, index (card.noteId)}
    {@const pos = placeOf(card, index)}
    {@const mine = card.owner === ownPeerId && !readOnly}
    {@const placed = card.pos !== undefined || dragId === card.noteId}
    <article
      class="sticky"
      class:placed
      class:held={card.held}
      class:dragging={dragId === card.noteId}
      data-testid="note-card"
      data-note={card.noteId}
      data-owner={card.owner}
      data-born={card.bornStepId}
      tabindex={mine ? 0 : -1}
      role="button"
      aria-label={mine ? `Note: ${card.text}. Enter edits, Delete removes.` : undefined}
      style:left={placed ? `${pos.x * 100}%` : undefined}
      style:top={placed ? `${pos.y * 100}%` : undefined}
      style:background={NOTE_COLORS[colorIndexOf(card.owner)]}
      style:--tilt="{tiltOf(card.noteId)}deg"
      onpointerdown={(event) => press(event, card, index)}
      onpointermove={(event) => dragMove(event, card)}
      onpointerup={() => drop(card)}
      onpointercancel={() => drop(card)}
      onkeydown={(event) => cardKey(event, card, index)}
      onclick={(event) => {
        if (justDragged) {
          justDragged = false;
          return;
        }
        if (event.detail === 0) return; // keyboard activation is cardKey's job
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
              // Pointer dots are handled in pointerup (capture retargets the click);
              // this path serves the keyboard (detail 0).
              if (event.detail === 0) onDot(card);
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
              // Pointer tears are handled in pointerup (capture retargets the click);
              // this path serves the keyboard (detail 0).
              if (event.detail === 0) tearOff(card);
            }}
          >
            ×
          </button>
        {/if}
      </footer>
    </article>
  {/each}
  {#if shown.length === 0}
    <p class="muted board-empty" data-testid="board-empty">{emptyText}</p>
  {/if}
</div>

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
