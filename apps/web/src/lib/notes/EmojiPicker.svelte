<script lang="ts">
  // A smile button beside a write field that opens the curated workshop emoji grid (feedback
  // 2026-12-20, item 6). Choosing one inserts it at the field's caret and returns focus there;
  // Escape closes, arrow keys move in the grid, and an outside press closes the popover.
  import { Smile } from '@lucide/svelte';
  import { tick } from 'svelte';

  import { iconClass } from '#lib/icon-roles';
  import { longPressTip } from '#lib/ui/tip';

  import { EMOJI_COLUMNS, WORKSHOP_EMOJI, emojiFocusTarget, insertEmojiAtCaret } from './emoji';

  interface Props {
    /** The textarea or text input the emoji is inserted into. */
    readonly target: () => HTMLTextAreaElement | HTMLInputElement | null;
    /** Called with the field's new value (so the caller's bound state stays in step). */
    readonly onInput?: (value: string) => void;
    readonly disabled?: boolean;
    readonly label?: string;
    readonly testId?: string;
    /** True when the trigger sits inside a note's face (a per-note icon). */
    readonly noteIcon?: boolean;
  }

  let {
    target,
    onInput,
    disabled = false,
    label = 'Add emoji',
    testId = 'emoji-picker',
    noteIcon = false,
  }: Props = $props();

  let open = $state(false);
  let rootEl = $state<HTMLDivElement | null>(null);
  let triggerEl = $state<HTMLButtonElement | null>(null);
  const choiceEls: (HTMLButtonElement | null)[] = [];

  function close(): void {
    if (!open) return;
    open = false;
    triggerEl?.focus();
  }

  function toggle(): void {
    if (disabled) return;
    open = !open;
    if (open) void tick().then(() => choiceEls[0]?.focus());
  }

  function choose(index: number): void {
    const emoji = WORKSHOP_EMOJI[index];
    if (emoji !== undefined) {
      const field = target();
      if (field !== null) {
        const start = field.selectionStart ?? field.value.length;
        const end = field.selectionEnd ?? start;
        const inserted = insertEmojiAtCaret(field.value, emoji, start, end);
        field.value = inserted.value;
        onInput?.(inserted.value);
        field.focus();
        field.setSelectionRange(inserted.caret, inserted.caret);
      }
    }
    open = false;
  }

  function choiceKey(event: KeyboardEvent, index: number): void {
    const targetIndex = emojiFocusTarget(index, event.key, WORKSHOP_EMOJI.length, EMOJI_COLUMNS);
    if (targetIndex === null) return;
    event.preventDefault();
    choiceEls[targetIndex]?.focus();
  }

  $effect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent): void => {
      const node = event.target instanceof Node ? event.target : null;
      if (node !== null && rootEl?.contains(node)) return;
      open = false;
    };
    // Escape closes the open popover wherever focus is (a re-render or a step change can move
    // focus off the grid); captured first, so only the popover closes, not a sheet behind it.
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
    };
  });
</script>

<div class="emoji-picker" bind:this={rootEl}>
  <button
    type="button"
    class="btn btn-ghost btn-circle btn-sm emoji-trigger tip"
    aria-label={label}
    data-tip={label}
    aria-haspopup="dialog"
    aria-expanded={open}
    {disabled}
    data-note-icon={noteIcon ? '' : undefined}
    data-testid={testId}
    bind:this={triggerEl}
    onclick={toggle}
    {@attach longPressTip}
  >
    <Smile size={18} strokeWidth={1.5} class={iconClass('social')} aria-hidden="true" />
  </button>
  {#if open}
    <div class="emoji-pop" role="dialog" aria-label="Emoji" data-testid="{testId}-popover">
      <div class="emoji-grid" role="group" aria-label="Workshop emoji">
        {#each WORKSHOP_EMOJI as emoji, index (emoji)}
          <button
            type="button"
            class="emoji-choice"
            aria-label={emoji}
            data-testid="emoji-choice"
            bind:this={choiceEls[index]}
            onclick={() => choose(index)}
            onkeydown={(event) => choiceKey(event, index)}
          >
            {emoji}
          </button>
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  .emoji-picker {
    position: relative;
    display: inline-flex;
    flex: none;
  }

  button.emoji-trigger {
    color: inherit;
  }

  /* The trigger is a step action in a composer toolbar: 44px in the column view and on a coarse
   * pointer (contract §5). */
  @media (max-width: 47.99rem), (pointer: coarse) {
    button.emoji-trigger {
      min-width: 2.75rem;
      min-height: 2.75rem;
    }
  }

  .emoji-pop {
    position: absolute;
    right: 0;
    bottom: calc(100% + 0.4rem);
    z-index: 30;
    padding: 0.45rem;
    border: 1px solid var(--color-base-300);
    border-radius: var(--radius-box);
    background: var(--color-base-200);
    color: var(--color-base-content);
  }

  .emoji-grid {
    display: grid;
    grid-template-columns: repeat(6, 1.9rem);
    gap: 0.15rem;
  }

  .emoji-choice {
    display: grid;
    place-items: center;
    width: 1.9rem;
    height: 1.9rem;
    padding: 0;
    border: 0;
    border-radius: var(--radius-field);
    background: transparent;
    font-size: 1.125rem;
    line-height: 1;
    cursor: pointer;
  }

  .emoji-choice:hover,
  .emoji-choice:focus-visible {
    background: color-mix(in oklab, var(--color-base-content) 12%, transparent);
  }

  .emoji-choice:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 0;
  }
</style>
