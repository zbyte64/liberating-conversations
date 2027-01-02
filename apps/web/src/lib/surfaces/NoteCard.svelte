<script lang="ts">
  // One paper card on the note board: its body (tap to edit my own, read-only text otherwise),
  // the reply thread toggle, dot voting, recolour, reactions, set aside, and the inline reply
  // composer.
  // The board keeps the list, drag state and undo stack; this card owns the open editor and
  // reply draft so a board with many cards never shares one edit field.
  import { Reply, X } from '@lucide/svelte';
  import { tick, untrack, type Snippet } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';

  import RelayedBy from '#lib/RelayedBy.svelte';
  import { iconClass } from '#lib/icon-roles';
  import CardSource from '#lib/notes/CardSource.svelte';
  import EmojiPicker from '#lib/notes/EmojiPicker.svelte';
  import InkMenu from '#lib/notes/InkMenu.svelte';
  import NoteFlagControl from '#lib/notes/NoteFlagControl.svelte';
  import NoteReactions from '#lib/notes/NoteReactions.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import WholeDates from '#lib/notes/WholeDates.svelte';
  import { noteTarget } from '#lib/prompt-answers';
  import { longPressTip } from '#lib/ui/tip';

  import AudienceTag from './AudienceTag.svelte';
  import StickyCard from './StickyCard.svelte';
  import { colorIndexOf, inkIndexOfCard, type BoardCard, type InkMember } from './board';
  import { getRoomActions } from '#lib/room-actions';

  interface Props {
    readonly card: BoardCard;
    readonly index: number;
    readonly ownPeerId: string;
    readonly roster?: readonly InkMember[];
    readonly ink: string;
    readonly place: { readonly x: number; readonly y: number };
    readonly placed: boolean;
    readonly movable: boolean;
    readonly reorderable: boolean;
    readonly fixed: boolean;
    readonly staying: () => boolean;
    readonly arrived: boolean;
    readonly chipOpen: boolean;
    readonly readOnly: boolean;
    readonly canReply: boolean;
    /** Changes when the sitting changes: drops any open editor or reply draft. */
    readonly resetKey: string;
    readonly dotCount?: (card: BoardCard) => number;
    readonly myDot?: (card: BoardCard) => boolean;
    readonly dotsLeft?: number;
    readonly cardExtras?: Snippet<[BoardCard]>;
    readonly cardAttachments?: Snippet<[BoardCard]>;
    /** Step-specific answer controls, shown in the face's `.note-strip` after its foot. */
    readonly cardStrip?: Snippet<[BoardCard]>;
    /** Where a carried card was born ("From 1"), shown in its foot beside the author. */
    readonly provenance?: { readonly label: string; readonly title: string };
    /** Strips the "Enter to …" hint when the board has no Enter habit (touch, column view). */
    readonly forPointer: (placeholder: string) => string;
    /** True when the press that opened this card was the end of a drag (do not edit). */
    readonly consumeDragClick: () => boolean;
    readonly onCommitEdit: (card: BoardCard, text: string) => void;
    readonly onKey: (event: KeyboardEvent, card: BoardCard, index: number) => void;
    readonly onTear: () => void;
    readonly onDot?: (card: BoardCard) => void;
    readonly onIntent: () => void;
    readonly onEditing: (noteId: string, editing: boolean) => void;
    readonly onFocusBody?: (noteId: string) => void;
  }

  let {
    card,
    index,
    ownPeerId,
    roster,
    ink,
    place,
    placed,
    movable,
    reorderable,
    fixed,
    staying,
    arrived,
    chipOpen,
    readOnly,
    canReply,
    resetKey,
    dotCount,
    myDot,
    dotsLeft,
    cardExtras,
    cardAttachments,
    cardStrip,
    provenance,
    forPointer,
    consumeDragClick,
    onCommitEdit,
    onKey,
    onTear,
    onDot,
    onIntent,
    onEditing,
    onFocusBody,
  }: Props = $props();

  const noteActions = getRoomActions();
  const symbols = $derived(symbolsOf(card.text));
  const mine = $derived(card.owner === ownPeerId && !readOnly);
  const withheldPlaceholder = $derived(card.withheld?.placeholder === true);
  const reflectionReply = $derived(noteActions?.replyMode === 'reflect');
  const effectiveInk = $derived(withheldPlaceholder ? 'var(--color-base-200)' : ink);
  /** Replies are for other people's notes: nobody answers their own card. */
  const replyable = $derived(canReply && card.owner !== ownPeerId);

  let editing = $state(false);
  let editDraft = $state('');
  let editEl = $state<HTMLTextAreaElement | null>(null);
  let editToolPointer = false;
  let focusedEdit = false;
  let suppressEditUntil = 0;
  let replying = $state(false);
  let replyDraft = $state('');
  let replyEl = $state<HTMLTextAreaElement | null>(null);
  let replyButtonEl = $state<HTMLButtonElement | null>(null);
  let focusedReply = false;

  /** Notes whose text runs past the card's clamp: only those get a "Read all of it" control. */
  const clipped = new SvelteSet<string>();
  /** Notes the reader has opened in full. */
  const expanded = new SvelteSet<string>();

  // A sitting change (structure, step or round) closes any open editor and drops drafts.
  let previousReset = untrack(() => resetKey);
  $effect(() => {
    if (resetKey === previousReset) return;
    previousReset = resetKey;
    if (editing) onEditing(card.noteId, false);
    editing = false;
    editDraft = '';
    replying = false;
    replyDraft = '';
  });

  $effect(() => {
    if (!editing) return;
    onEditing(card.noteId, true);
    return () => onEditing(card.noteId, false);
  });

  // The edit textarea takes focus once, when an edit opens — not on every view update:
  // re-focusing mid-edit would blur-commit and reopen the card under the pointer.
  $effect(() => {
    if (editing && !focusedEdit) {
      focusedEdit = true;
      const input = editEl;
      if (input !== null) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    } else if (!editing) {
      focusedEdit = false;
    }
  });

  // A reply composer takes focus when it opens, once per card.
  $effect(() => {
    if (replying && !focusedReply) {
      focusedReply = true;
      void tick().then(() => {
        const input = replyEl;
        if (input === null) return;
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      });
    } else if (!replying) {
      focusedReply = false;
    }
  });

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

  function toggleExpanded(): void {
    if (expanded.has(card.noteId)) expanded.delete(card.noteId);
    else expanded.add(card.noteId);
  }

  function startEdit(): void {
    if (!mine) return;
    if (consumeDragClick()) return;
    if (performance.now() < suppressEditUntil) return;
    editing = true;
    editDraft = card.text;
  }

  /** Recolour a card (its author, or a facilitator); the author's roster ink clears with `null`. */
  function recolorCard(value: number): void {
    if (noteActions === undefined) return;
    const ownInk = colorIndexOf(card.owner, roster);
    noteActions.recolor(card, value === ownInk ? null : value);
  }

  /** Whether the viewer may recolour this card: its author, or a facilitator. */
  function mayRecolor(): boolean {
    return !readOnly && noteActions !== undefined && noteActions.canRecolor(card);
  }

  function commitEdit(): void {
    // One commit per edit: Enter and the blur that follows it must not send twice.
    if (!editing) return;
    const text = editDraft.trim();
    editing = false;
    // The click that follows the commit's blur is the same gesture, not a new edit.
    suppressEditUntil = performance.now() + 400;
    if (text !== '') onCommitEdit(card, text);
  }

  function editKey(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      commitEdit();
      onFocusBody?.(card.noteId);
    } else if (event.key === 'Escape') {
      editing = false;
      onFocusBody?.(card.noteId);
    }
  }

  function editToolDown(): void {
    editToolPointer = true;
    setTimeout(() => {
      editToolPointer = false;
    }, 0);
  }

  /** Leaving the edit field commits, unless focus moved to the card's own edit tools. */
  function editBlur(event: FocusEvent): void {
    if (editToolPointer) return;
    const next = event.relatedTarget;
    const tools =
      event.currentTarget instanceof Element
        ? event.currentTarget.closest('.note-edit-tools')
        : null;
    if (next instanceof Node && tools?.contains(next)) return;
    commitEdit();
  }

  /** Open or close the inline reply composer under this card. */
  function toggleReply(): void {
    if (replying) {
      replying = false;
      replyDraft = '';
      focusReplyButton();
      return;
    }
    replying = true;
    replyDraft = '';
  }

  function focusReplyButton(): void {
    void tick().then(() => replyButtonEl?.focus());
  }

  function postReply(): void {
    const text = replyDraft.trim();
    if (text === '' || noteActions === undefined || !replyable) return;
    noteActions.reply(card, text);
    replying = false;
    replyDraft = '';
    onFocusBody?.(card.noteId);
  }

  function replyKey(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      postReply();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      replying = false;
      replyDraft = '';
      focusReplyButton();
    }
  }
</script>

<StickyCard
  {card}
  ink={effectiveInk}
  {place}
  {placed}
  {movable}
  {reorderable}
  {fixed}
  {staying}
  {arrived}
  {chipOpen}
  {cardStrip}
  onintent={onIntent}
>
  {#if withheldPlaceholder}
    <div class="note-withheld-placeholder" data-testid="withheld-placeholder">
      <p class="note-text">Withheld for the group</p>
    </div>
  {:else}
    {#if card.withheld !== undefined && !card.withheld.placeholder && card.withheld.reason}
      <div class="note-withheld-author" data-testid="withheld-author-notice">
        <p>Withheld for the group: {card.withheld.reason}</p>
        {#if mine && !editing}
          <button
            type="button"
            class="btn btn-xs btn-outline"
            data-testid="withheld-revise"
            data-note-icon
            onclick={(event) => {
              event.stopPropagation();
              startEdit();
            }}
          >
            Revise
          </button>
        {/if}
      </div>
    {/if}
    {#if editing}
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
          onkeydown={editKey}
          onblur={editBlur}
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
        onclick={startEdit}
        onkeydown={(event) => onKey(event, card, index)}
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
            <WholeDates text={card.text} />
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
          <WholeDates text={card.text} />
        </p>
      {/if}
    {/if}
    {#if !editing && card.source !== undefined}
      <CardSource source={card.source} />
    {/if}
    {#if !editing && symbols === null && (clipped.has(card.noteId) || expanded.has(card.noteId))}
      <button
        type="button"
        class="note-more"
        data-note-icon
        aria-expanded={expanded.has(card.noteId)}
        onclick={toggleExpanded}
      >
        {expanded.has(card.noteId) ? 'Show less' : 'Read all of it'}
      </button>
    {/if}
    {#if cardAttachments}
      {@render cardAttachments(card)}
    {/if}
    <footer class="note-foot">
      <span class="note-author">{card.ownerName}</span>
      {#if card.answersName !== undefined}
        <span class="note-author" data-testid="note-answers">to {card.answersName}</span>
      {/if}
      {#if provenance}
        <span class="note-provenance" data-testid="note-born" title={provenance.title}>
          {provenance.label}
        </span>
      {/if}
      <RelayedBy name={card.relayedBy} />
      {#if card.held}
        <AudienceTag audience="you" label="Only you" testId="note-held" />
      {/if}
      {#if card.reflection === true}
        <span class="note-tag" data-testid="note-reflection">What I heard</span>
      {/if}
      {#if mayRecolor()}
        <InkMenu
          ink={inkIndexOfCard(card, roster)}
          onPick={(value) => recolorCard(value)}
          palette
          testId="note-colour"
        />
      {/if}
      {#if replyable}
        <button
          type="button"
          class="note-reply tip"
          data-testid="note-reply"
          data-note-icon
          data-tip="Reply"
          data-tip-align="end"
          aria-label={`Reply to ${card.ownerName}'s card`}
          aria-expanded={replying}
          bind:this={replyButtonEl}
          onclick={(event) => {
            event.stopPropagation();
            toggleReply();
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
            onDot?.(card);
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
      <NoteFlagControl {card} {ownPeerId} readonly={readOnly} />
      <!-- A card placed on a diagram is a compact chip: its counts show, the trigger does not. -->
      <NoteReactions
        target={noteTarget(card.noteId)}
        about={`${card.ownerName}'s note`}
        readonly={placed}
      />
    </footer>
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
          onTear();
        }}
        {@attach longPressTip}
      >
        <X size={16} class={iconClass('negate')} aria-hidden="true" />
      </button>
    {/if}
    {#if replying}
      <form
        class="note-reply-form"
        onsubmit={(event) => {
          event.preventDefault();
          postReply();
        }}
      >
        {#if reflectionReply}
          <span class="note-reply-label label-caps" data-testid="reply-reflection-label">
            What I heard
          </span>
        {/if}
        <textarea
          class="textarea textarea-sm note-reply-input"
          data-testid="reply-input"
          data-note-icon
          data-reply-to={card.noteId}
          aria-label={reflectionReply ? 'What I heard' : `Reply to ${card.ownerName}`}
          placeholder={reflectionReply
            ? forPointer('What I heard… Enter to post')
            : forPointer(`Reply to ${card.ownerName}… Enter to post`)}
          rows="1"
          maxlength="2000"
          bind:this={replyEl}
          bind:value={replyDraft}
          onkeydown={replyKey}></textarea>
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
  {/if}
</StickyCard>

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

  /* The author line shares the row with the card's controls: it grows into what fits, keeps a
     readable floor and never squeezes to nothing under the provenance mark and icons; when
     the card is too narrow for one row the foot wraps under it (surfaces-core.css). */
  .note-foot {
    row-gap: 0.35rem;
  }
  .note-author {
    flex: 1 1 4rem;
    min-width: min(100%, 2.5rem);
    max-width: 100%;
  }
  :global(.placed) .note-foot {
    flex-wrap: wrap;
  }
  :global(.placed) .note-author {
    min-width: min(100%, 5rem);
  }
</style>
