<script lang="ts">
  // Need flags on another author's card (ADR 0064 §2): a small trigger opening the four needs,
  // each worded as what the flagger needs. Raising the same need withdraws the flag. No count
  // is shown here; the card only shows what the threshold did.
  import { Flag } from '@lucide/svelte';
  import { tick } from 'svelte';

  import type { FlagNeed } from '@libcon/engine';
  import { FLAG_NEED_OPTIONS, flagNeedLabel } from '#lib/notes/flag-options';
  import { getRoomActions } from '#lib/room-actions';
  import { longPressTip } from '#lib/ui/tip';

  interface Props {
    readonly card: {
      readonly artifactId: string;
      readonly noteId: string;
      readonly owner: string;
      readonly myFlag?: FlagNeed;
      readonly flagBlocked?: true;
    };
    readonly ownPeerId: string;
    readonly readonly?: boolean;
  }

  let { card, ownPeerId, readonly = false }: Props = $props();

  const actions = getRoomActions();
  const canFlag = $derived(
    actions !== undefined && !readonly && card.owner !== ownPeerId && card.flagBlocked !== true,
  );

  let open = $state(false);
  let menuEl = $state<HTMLDivElement | null>(null);
  let triggerEl = $state<HTMLButtonElement | null>(null);

  function close(): void {
    open = false;
    triggerEl?.focus();
  }

  function toggle(): void {
    open = !open;
    if (open) void tick().then(() => menuEl?.querySelector<HTMLElement>('.flag-choice')?.focus());
  }

  function choose(need: FlagNeed): void {
    if (actions === undefined) return;
    actions.flagNote(card, card.myFlag === need ? null : need);
    close();
  }

  function withdraw(): void {
    if (actions === undefined) return;
    actions.flagNote(card, null);
    close();
  }

  function key(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !open) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }

  $effect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent): void => {
      const node = event.target instanceof Node ? event.target : null;
      if (node !== null && menuEl?.contains(node)) return;
      open = false;
    };
    document.addEventListener('pointerdown', onPointer, true);
    return () => document.removeEventListener('pointerdown', onPointer, true);
  });
</script>

{#if canFlag}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions (Escape from anywhere in the menu closes it) -->
  <div class="note-flag" role="group" aria-label="Need flag" bind:this={menuEl} onkeydown={key}>
    <button
      type="button"
      class="note-flag-trigger tip"
      class:on={card.myFlag !== undefined}
      data-note-icon
      data-testid="note-flag"
      data-tip={card.myFlag === undefined
        ? 'Flag a need'
        : `You flagged: ${flagNeedLabel(card.myFlag)}`}
      data-tip-align="end"
      aria-label={card.myFlag === undefined
        ? 'Flag a need'
        : `Your need flag: ${flagNeedLabel(card.myFlag)}`}
      aria-haspopup="true"
      aria-expanded={open}
      aria-pressed={card.myFlag !== undefined}
      bind:this={triggerEl}
      onclick={(event) => {
        event.stopPropagation();
        toggle();
      }}
      {@attach longPressTip}
    >
      <Flag size={16} strokeWidth={1.75} aria-hidden="true" />
    </button>
    {#if open}
      <div
        class="flag-pop"
        role="dialog"
        aria-label="Flag what you need"
        data-testid="note-flag-popover"
      >
        {#each FLAG_NEED_OPTIONS as option (option.need)}
          <button
            type="button"
            class="flag-choice"
            class:selected={card.myFlag === option.need}
            aria-pressed={card.myFlag === option.need}
            data-testid={`note-flag-${option.need}`}
            onclick={(event) => {
              event.stopPropagation();
              choose(option.need);
            }}
          >
            {option.label}
          </button>
        {/each}
        {#if card.myFlag !== undefined}
          <button
            type="button"
            class="flag-choice withdraw"
            data-testid="note-flag-withdraw"
            onclick={(event) => {
              event.stopPropagation();
              withdraw();
            }}
          >
            Withdraw my flag
          </button>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .note-flag {
    position: relative;
    display: inline-flex;
    align-items: center;
  }
  .note-flag-trigger {
    display: inline-grid;
    place-items: center;
    width: 1.75rem;
    height: 1.75rem;
    padding: 0;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: inherit;
    opacity: 0.8;
    cursor: pointer;
  }
  .note-flag-trigger:hover,
  .note-flag-trigger:focus-visible,
  .note-flag-trigger.on {
    opacity: 1;
    background: color-mix(in oklab, currentColor 12%, transparent);
  }
  .flag-pop {
    position: absolute;
    inset-block-end: calc(100% + 0.35rem);
    inset-inline-end: 0;
    z-index: 20;
    display: flex;
    min-width: 13rem;
    flex-direction: column;
    gap: 0.15rem;
    padding: 0.35rem;
    border: 1px solid var(--color-base-300);
    border-radius: 0.65rem;
    background: var(--color-base-100);
    color: var(--color-base-content);
    box-shadow: 0 6px 20px color-mix(in oklab, black 18%, transparent);
  }
  .flag-choice {
    padding: 0.4rem 0.55rem;
    border: 0;
    border-radius: 0.4rem;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 0.85rem;
    text-align: start;
    cursor: pointer;
  }
  .flag-choice:hover,
  .flag-choice:focus-visible {
    background: color-mix(in oklab, currentColor 10%, transparent);
  }
  .flag-choice.selected {
    font-weight: 600;
    background: color-mix(in oklab, currentColor 14%, transparent);
  }
  .flag-choice.withdraw {
    border-block-start: 1px solid var(--color-base-300);
    border-radius: 0 0 0.4rem 0.4rem;
    opacity: 0.85;
  }
</style>
