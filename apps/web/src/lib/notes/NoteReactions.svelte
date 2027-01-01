<script lang="ts">
  // A note card's reactions (ADR 0056): the four one-tap answers, aimed at this one note. The
  // foot shows a glyph and count for each answer someone gave, with the viewer's own marked;
  // one small trigger opens the four choices. Tapping a chip gives (or takes back) that answer
  // too. Words live in the tips and names, so the row stays one line. It never makes the foot
  // wrap: the item's basis is the trigger alone, and chips that do not fit clip at the start
  // (the popover still lists every count). Renders nothing outside a room (no context).
  import { SmilePlus } from '@lucide/svelte';
  import { tick } from 'svelte';

  import { iconClass } from '#lib/icon-roles';
  import { PROMPT_ANSWER_ICONS, PROMPT_ANSWER_ROLES } from '#lib/prompt-answer-icons';
  import {
    EMPTY_TALLY,
    PROMPT_ANSWER_LABELS,
    PROMPT_ANSWERS,
    type PromptAnswer,
  } from '#lib/prompt-answers';
  import { getRoomActions } from '#lib/room-actions';
  import { longPressTip } from '#lib/ui/tip';

  interface Props {
    /** `noteTarget(id)`. */
    readonly target: string;
    /** Whose note this is, for the names ("Reactions to Maya's note"). */
    readonly about: string;
    /** Counts only: no trigger and no taps (a summary, a placed or tray card). */
    readonly readonly?: boolean;
  }

  let { target, about, readonly = false }: Props = $props();

  const actions = getRoomActions();
  const tally = $derived(actions?.tally(target) ?? EMPTY_TALLY);
  const given = $derived(PROMPT_ANSWERS.filter((answer) => tally.counts[answer] > 0));
  const interactive = $derived(actions?.canContribute === true && !readonly);

  let open = $state(false);
  let menuEl = $state<HTMLDivElement | null>(null);
  let triggerEl = $state<HTMLButtonElement | null>(null);

  function nameOf(answer: PromptAnswer): string {
    const count = tally.counts[answer];
    return `${PROMPT_ANSWER_LABELS[answer]}, ${count} ${count === 1 ? 'person' : 'people'}`;
  }

  /** Give `answer`, or take it back when it is already this person's. */
  function give(answer: PromptAnswer): void {
    actions?.answer(target, tally.mine === answer ? null : answer);
  }

  function close(): void {
    open = false;
    triggerEl?.focus();
  }

  function toggle(): void {
    open = !open;
    if (open) void tick().then(() => menuEl?.querySelector<HTMLElement>('.react-choice')?.focus());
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

{#if actions !== undefined && (interactive || given.length > 0)}
  <div
    class="note-reactions"
    class:interactive
    role="group"
    aria-label={`Reactions to ${about}`}
    data-testid="note-reactions"
    data-target={target}
  >
    <span class="note-reaction-chips">
      {#each given as answer (answer)}
        {@const Icon = PROMPT_ANSWER_ICONS[answer]}
        {#if interactive}
          <button
            type="button"
            class="note-reaction tip"
            class:mine={tally.mine === answer}
            data-note-icon
            data-tip={PROMPT_ANSWER_LABELS[answer]}
            aria-pressed={tally.mine === answer}
            aria-label={nameOf(answer)}
            data-testid={`note-reaction-count-${answer}`}
            onclick={(event) => {
              event.stopPropagation();
              give(answer);
            }}
            {@attach longPressTip}
          >
            <span class="reaction-face" aria-hidden="true">
              <Icon size={13} strokeWidth={2} class={iconClass(PROMPT_ANSWER_ROLES[answer])} />
              {tally.counts[answer]}
            </span>
          </button>
        {:else}
          <span
            class="note-reaction"
            class:mine={tally.mine === answer}
            role="img"
            title={PROMPT_ANSWER_LABELS[answer]}
            aria-label={nameOf(answer)}
            data-testid={`note-reaction-count-${answer}`}
          >
            <span class="reaction-face" aria-hidden="true">
              <Icon size={13} strokeWidth={2} class={iconClass(PROMPT_ANSWER_ROLES[answer])} />
              {tally.counts[answer]}
            </span>
          </span>
        {/if}
      {/each}
    </span>
    {#if interactive}
      <!-- svelte-ignore a11y_no_static_element_interactions (Escape from anywhere in the menu closes it) -->
      <div class="react-menu" bind:this={menuEl} onkeydown={key}>
        <button
          type="button"
          class="note-react tip"
          data-note-icon
          data-tip="React"
          data-tip-align="end"
          aria-label={`React to ${about}`}
          aria-haspopup="true"
          aria-expanded={open}
          data-testid="note-react"
          bind:this={triggerEl}
          onclick={(event) => {
            event.stopPropagation();
            toggle();
          }}
          {@attach longPressTip}
        >
          <SmilePlus size={16} strokeWidth={1.75} class={iconClass('social')} aria-hidden="true" />
        </button>
        {#if open}
          <!-- A non-modal popover of its per-note icon, like the emoji and colour popovers. -->
          <div
            class="react-pop"
            role="dialog"
            aria-label={`React to ${about}`}
            data-testid="note-react-popover"
          >
            {#each PROMPT_ANSWERS as answer (answer)}
              {@const Icon = PROMPT_ANSWER_ICONS[answer]}
              <button
                type="button"
                class="react-choice tip"
                data-tip={PROMPT_ANSWER_LABELS[answer]}
                aria-pressed={tally.mine === answer}
                aria-label={nameOf(answer)}
                data-testid={`note-reaction-${answer}`}
                onclick={(event) => {
                  event.stopPropagation();
                  give(answer);
                  close();
                }}
                {@attach longPressTip}
              >
                <Icon
                  size={18}
                  strokeWidth={1.75}
                  class={iconClass(PROMPT_ANSWER_ROLES[answer])}
                  aria-hidden="true"
                />
                {#if tally.counts[answer] > 0}
                  <span class="react-choice-count" aria-hidden="true">{tally.counts[answer]}</span>
                {/if}
              </button>
            {/each}
          </div>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  /* A flex item whose basis is the trigger alone (0 when counts only), so it never wraps the
     foot; it grows to its content and gives the rest back to the author line. Last in the
     foot, so the trigger keeps the trailing corner whatever else this step puts in the row. */
  .note-reactions {
    display: flex;
    flex: 1 1 0;
    align-items: center;
    justify-content: flex-end;
    gap: 0.2rem;
    min-width: 0;
    max-width: max-content;
    /* Trails the row on faces whose author line does not grow. */
    margin-inline-start: auto;
  }
  .note-reactions.interactive {
    min-width: var(--react-size, 1.75rem);
  }

  /* Chips that do not fit clip at the start; tips above them stay visible. */
  .note-reaction-chips {
    display: flex;
    justify-content: flex-end;
    gap: 0.2rem;
    min-width: 0;
    overflow-x: clip;
    overflow-y: visible;
  }

  /* The chip's target is the row's height (44px in the column view); its face stays a small
     pill so a count never reads as a button bar. */
  .note-reaction {
    display: inline-grid;
    flex: none;
    place-items: center;
    min-width: var(--react-chip-height, 1.5rem);
    height: var(--react-chip-height, 1.5rem);
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-ink-text);
    font: inherit;
    font-size: 0.75rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1;
  }
  button.note-reaction {
    cursor: pointer;
  }
  .reaction-face {
    display: inline-flex;
    align-items: center;
    gap: 0.15rem;
    height: 1.5rem;
    padding: 0 0.35rem;
    border: 1.5px solid transparent;
    border-radius: 999px;
    background: color-mix(in oklab, var(--color-ink-text) 9%, transparent);
  }
  button.note-reaction:hover .reaction-face,
  button.note-reaction:focus-visible .reaction-face {
    background: color-mix(in oklab, var(--color-ink-text) 16%, transparent);
  }
  .note-reaction.mine .reaction-face {
    border-color: var(--color-ink-text);
  }

  .react-menu {
    position: relative;
    display: inline-flex;
    flex: none;
  }

  .note-react {
    display: inline-grid;
    place-items: center;
    width: var(--react-size, 1.75rem);
    height: var(--react-size, 1.75rem);
    padding: 0;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: var(--color-ink-text);
    opacity: 0.8;
    cursor: pointer;
  }
  /* A coarse pointer gets a 44px target from an invisible hit area: the trigger (and the
     card's foot) keep their size. */
  @media (pointer: coarse) {
    .note-react::before {
      position: absolute;
      inset: -0.5rem;
      content: '';
    }
  }
  .note-react:hover,
  .note-react:focus-visible,
  .note-react[aria-expanded='true'] {
    opacity: 1;
    background: color-mix(in oklab, var(--color-ink-text) 12%, transparent);
  }

  /* Opens inwards from the card's trailing edge, so it never widens the board's scroll area. */
  .react-pop {
    position: absolute;
    right: 0;
    bottom: calc(100% + 0.4rem);
    z-index: 30;
    display: flex;
    gap: 0.25rem;
    padding: 0.3rem;
    border: 1px solid var(--color-base-300);
    border-radius: var(--radius-box);
    background: var(--color-base-200);
    color: var(--color-base-content);
    box-shadow: var(--shadow-paper);
  }

  .react-choice {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.2rem;
    min-width: 2.75rem;
    height: 2.75rem;
    padding: 0 0.4rem;
    border: 1px solid transparent;
    border-radius: 999px;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 0.875rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }
  .react-choice:hover,
  .react-choice:focus-visible {
    background: color-mix(in oklab, var(--color-base-content) 8%, transparent);
  }
  .react-choice[aria-pressed='true'] {
    border-color: var(--color-base-content);
    background: color-mix(in oklab, var(--color-base-content) 10%, transparent);
  }
</style>
