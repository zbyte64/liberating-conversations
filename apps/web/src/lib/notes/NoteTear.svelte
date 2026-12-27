<script lang="ts">
  // The × tear glyph that sets one card aside: a quiet per-note icon in the card's top right
  // corner, inside the card, on every face (render it as a direct child of the `.sticky-note` /
  // `.note-face`, never in the foot or under the card). 28px square with a 44px hit area on
  // touch, 44px in the column view.
  import { X } from '@lucide/svelte';

  import { iconClass } from '#lib/icon-roles';
  import { longPressTip } from '#lib/ui/tip';

  interface Props {
    readonly onTear: () => void;
    readonly testId?: string;
    readonly note?: string;
    /** The accessible name, e.g. "Clear the challenge". */
    readonly label?: string;
    readonly tip?: string;
  }

  let {
    onTear,
    testId = 'note-tear',
    note,
    label = 'Set this note aside',
    tip = 'Set aside',
  }: Props = $props();
</script>

<button
  type="button"
  class="note-tear face-tear tip"
  data-testid={testId}
  data-note={note}
  data-note-icon
  data-tip={tip}
  data-tip-side="left"
  aria-label={label}
  onclick={(event) => {
    event.stopPropagation();
    onTear();
  }}
  {@attach longPressTip}
>
  <X size={16} class={iconClass('negate')} aria-hidden="true" />
</button>

<style>
  /* The `.tip` class (iconography.css) sets `position: relative`; the face scope keeps the
     glyph absolutely placed in the card's corner, clear of the foot's reactions. */
  :global(:is(.sticky-note, .note-face, .topic-card, .spec-card, .statement-note)) .face-tear {
    position: absolute;
    top: 0.3rem;
    right: 0.3rem;
    z-index: 1;
  }
  .face-tear {
    display: grid;
    flex: none;
    place-items: center;
    width: 1.75rem;
    height: 1.75rem;
    padding: 0;
    border: 0;
    border-radius: 9999px;
    background: transparent;
    color: var(--color-ink-text);
    opacity: 0.7;
    cursor: pointer;
  }
  .face-tear:hover,
  .face-tear:focus-visible {
    opacity: 1;
    background: color-mix(in oklab, var(--color-ink-text) 12%, transparent);
  }
  /* A coarse pointer gets a 44px target from an invisible hit area, so the glyph (and the
     card's corner) keep their size. */
  @media (pointer: coarse) {
    .face-tear::before {
      position: absolute;
      inset: -0.5rem;
      content: '';
    }
  }
  /* The column view's foot reserves 44px (surfaces-core.css): the glyph takes it. */
  :global(.stage[data-column])
    :global(:is(.sticky-note, .note-face):not(.placed, .placed *, .board-tray *))
    .face-tear {
    width: 2.75rem;
    height: 2.75rem;
  }
</style>
