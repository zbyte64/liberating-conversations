<script lang="ts">
  // The answer row inside one 15% card: the author's two marks (no permission needed, bring to
  // my group) or the read-only mark on a brought card. Help offers are replies, not row controls.
  // Both marks are answer pills (`.note-choice`) whose width never changes between states: the
  // labels are constant and the glyph sits in a fixed slot, so toggling a flag can never reflow
  // or rewrap the row. The audience tag keeps its own line above them for the same reason.
  import { Check, EyeOff, UsersRound } from '@lucide/svelte';

  import AudienceTag from '#lib/surfaces/AudienceTag.svelte';
  import { longPressTip } from '#lib/ui/tip';
  import type { BoardCard } from './board';
  import { CONTROL_FLAG, SHARED_STATUS } from './fifteen';

  interface Props {
    readonly ownPeerId: string;
    readonly card: BoardCard;
    readonly tags: readonly string[];
    /** The solo step: every card is still only its author's, a brought one reaches the group next. */
    readonly solo: boolean;
    readonly onToggleControl: () => void;
    readonly onToggleShare: () => void;
  }

  let { ownPeerId, card, tags, solo, onToggleControl, onToggleShare }: Props = $props();

  const control = $derived(tags.includes(CONTROL_FLAG));
  const shared = $derived(card.status === SHARED_STATUS);
</script>

{#if card.owner === ownPeerId}
  <div class="fifteen-flags">
    <div class="fifteen-tag-row">
      {#if shared && solo}
        <AudienceTag audience="you" label="Only you, then your group" testId="fifteen-bringing" />
      {:else if shared}
        <AudienceTag audience="group" label="Shared with group" testId="fifteen-shared" />
      {:else}
        <AudienceTag audience="you" testId="fifteen-only-you" />
      {/if}
    </div>
    <button
      type="button"
      class="note-choice fifteen-flag"
      data-testid="flag-control"
      aria-pressed={control}
      onclick={(event) => {
        // A mark is not a tap on the card: it must not open the card's editor.
        event.stopPropagation();
        onToggleControl();
      }}
    >
      <span class="fifteen-glyph" aria-hidden="true">
        <Check size={15} strokeWidth={1.75} />
      </span>
      <span>No permission needed</span>
    </button>
    <button
      type="button"
      class="note-choice fifteen-flag"
      data-testid="flag-share"
      aria-pressed={shared}
      onclick={(event) => {
        event.stopPropagation();
        onToggleShare();
      }}
    >
      <span class="fifteen-glyph" aria-hidden="true">
        {#if shared}
          <EyeOff size={15} strokeWidth={1.75} />
        {:else}
          <UsersRound size={15} strokeWidth={1.75} />
        {/if}
      </span>
      <span>Bring to my group</span>
    </button>
  </div>
{:else if control}
  <span
    class="fifteen-mark tip"
    role="img"
    aria-label="No permission needed"
    data-tip="No permission needed"
    data-testid="flag-control-mark"
    {@attach longPressTip}
  >
    <Check size={13} aria-hidden="true" />
  </span>
{/if}

<style>
  /* One row of pills that wraps whole pills; the tag row above it never shares a line with the
     flags, so its label changing between states cannot change the flags' line count. */
  .fifteen-flags {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem;
    width: 100%;
    min-width: 0;
  }
  .fifteen-tag-row {
    display: flex;
    flex: 0 0 100%;
    align-items: center;
    min-width: 0;
  }
  .fifteen-tag-row :global(.audience-tag) {
    max-width: 100%;
  }
  /* The answer row's generic `span` ink rule would paint the dark tag in the card's ink: the
     tag keeps its light-on-ink label. */
  .fifteen-tag-row :global(.audience-tag.note-tag) {
    color: var(--color-ink-1);
  }
  /* The glyph slot is fixed: swapping the icon never changes either pill's width. */
  .fifteen-glyph {
    display: inline-grid;
    flex: none;
    place-items: center;
    width: 0.95rem;
    height: 0.95rem;
  }
  .fifteen-glyph :global(svg) {
    width: 0.95rem;
    height: 0.95rem;
  }
  .fifteen-flag {
    white-space: nowrap;
  }
  /* The read-only "no permission needed" mark on someone else's brought card: the same pill
     family, not a control. */
  .fifteen-mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 1.75rem;
    padding: 0.1rem 0.55rem;
    border: 1.5px solid var(--color-ink-text);
    border-radius: 999px;
    color: var(--color-ink-text);
    line-height: 1.2;
  }
  :global(.stage[data-column]) .fifteen-mark {
    min-height: 2.75rem;
  }
  @media (pointer: coarse) {
    .fifteen-mark {
      min-height: 2.75rem;
    }
  }
</style>
