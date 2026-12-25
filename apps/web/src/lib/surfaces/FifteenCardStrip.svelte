<script lang="ts">
  // The strip under one 15% card: the help thread when the step offers help, and the author's
  // two marks (no permission needed, bring to my group) or the read-only mark on a brought card.
  import { Check, EyeOff, UsersRound } from '@lucide/svelte';

  import AudienceTag from '#lib/surfaces/AudienceTag.svelte';
  import { longPressTip } from '#lib/ui/tip';
  import type { BoardCard } from './board';
  import { CONTROL_FLAG, SHARED_STATUS } from './fifteen';
  import FifteenHelpThread from './FifteenHelpThread.svelte';

  interface Props {
    readonly ownPeerId: string;
    readonly card: BoardCard;
    readonly tags: readonly string[];
    readonly showHelp: boolean;
    readonly helps: readonly BoardCard[];
    readonly helpOpen: boolean;
    helpDraft: string;
    readonly helpPlaceholder: string;
    readonly onToggleControl: () => void;
    readonly onToggleShare: () => void;
    readonly onOpenHelp: () => void;
    readonly onCancelHelp: () => void;
    readonly onSaveHelp: () => void;
  }

  let {
    ownPeerId,
    card,
    tags,
    showHelp,
    helps,
    helpOpen,
    helpDraft = $bindable(''),
    helpPlaceholder,
    onToggleControl,
    onToggleShare,
    onOpenHelp,
    onCancelHelp,
    onSaveHelp,
  }: Props = $props();

  const shareLabel = $derived(
    card.status === SHARED_STATUS ? 'Brought to my group' : 'Bring to my group',
  );
  const control = $derived(tags.includes(CONTROL_FLAG));
</script>

{#if showHelp}
  <FifteenHelpThread
    {ownPeerId}
    {card}
    {helps}
    open={helpOpen}
    bind:draft={helpDraft}
    placeholder={helpPlaceholder}
    onOpen={onOpenHelp}
    onCancel={onCancelHelp}
    onSave={onSaveHelp}
  />
{/if}
{#if card.owner === ownPeerId}
  <div class="fifteen-flags">
    {#if card.status === SHARED_STATUS}
      <AudienceTag audience="group" label="Shared with group" testId="fifteen-shared" />
    {:else}
      <AudienceTag audience="you" testId="fifteen-only-you" />
    {/if}
    <button
      type="button"
      class="btn btn-sm fifteen-flag"
      class:btn-primary={control}
      data-testid="flag-control"
      aria-pressed={control}
      onclick={(event) => {
        // A mark is not a tap on the card: it must not open the card's editor.
        event.stopPropagation();
        onToggleControl();
      }}
    >
      <Check
        size={14}
        strokeWidth={1.5}
        aria-hidden="true"
        class={control ? undefined : 'icon-action'}
      />
      <span>No permission needed</span>
    </button>
    <button
      type="button"
      class="btn btn-sm fifteen-flag"
      class:btn-primary={card.status === SHARED_STATUS}
      data-testid="flag-share"
      aria-pressed={card.status === SHARED_STATUS}
      onclick={(event) => {
        event.stopPropagation();
        onToggleShare();
      }}
    >
      {#if card.status === SHARED_STATUS}
        <EyeOff size={16} strokeWidth={1.5} aria-hidden="true" />
      {:else}
        <UsersRound size={16} strokeWidth={1.5} aria-hidden="true" class="icon-people" />
      {/if}
      <span>{shareLabel}</span>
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
    <Check size={12} aria-hidden="true" class="icon-action" />
  </span>
{/if}

<style>
  .fifteen-mark {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    font-size: 0.75rem;
    min-width: 2rem;
    min-height: 2rem;
  }
  /* The audience pill and the two marked flags wrap as one row of labelled buttons. */
  .fifteen-flags {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem;
    width: 100%;
  }
  .fifteen-flag {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    min-height: 2rem;
  }
  :global(.fifteen-card[data-column]) .fifteen-flag {
    min-height: 2.75rem;
  }
  :global(.fifteen-card[data-column]) .fifteen-mark {
    min-width: 2.75rem;
    min-height: 2.75rem;
  }
  @media (pointer: coarse) {
    .fifteen-flag {
      min-height: 2.75rem;
    }
    .fifteen-mark {
      min-width: 2.75rem;
      min-height: 2.75rem;
    }
  }
</style>
