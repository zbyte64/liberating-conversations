<script lang="ts">
  import type { Snippet } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';

  /**
   * On a phone, a block of reading that sits above a step's board folds to one line: its summary
   * cut to fit and "Show all", which opens the whole block ("Show less" folds it again). The
   * facilitator's card folds the same way. Wider screens render the block as it is.
   */
  interface Props {
    /** The one line shown while folded: usually the block's first words. */
    readonly summary: Snippet;
    readonly children: Snippet;
    /** Controls that stay in reach beside the summary while folded (a seat to take). */
    readonly actions?: Snippet;
    /** What the block is, for the toggle's name ("the consent loop rule"). */
    readonly label: string;
    readonly testId?: string;
    /** True when the summary is a whole short message: it takes a second line before it is cut. */
    readonly wrap?: boolean;
    /** True when the block is what the step is for: it is then shown whole on a phone too. */
    readonly always?: boolean;
  }

  let { summary, children, actions, label, testId, wrap = false, always = false }: Props = $props();

  const phone = new MediaQuery('(max-width: 47.99rem)');
  let open = $state(false);
</script>

{#if !phone.current || always}
  {@render children()}
{:else}
  <div class="phone-fold" data-testid={testId} data-open={open ? 'true' : undefined}>
    <div class="phone-fold-row">
      {#if !open}
        <div class="phone-fold-summary" data-wrap={wrap ? '' : undefined}>{@render summary()}</div>
        {@render actions?.()}
      {/if}
      <button
        type="button"
        class="phone-fold-toggle link"
        aria-expanded={open}
        aria-label={open ? `Show less of ${label}` : `Show all of ${label}`}
        onclick={() => (open = !open)}
      >
        {open ? 'Show less' : 'Show all'}
      </button>
    </div>
    {#if open}
      {@render children()}
    {/if}
  </div>
{/if}

<style>
  .phone-fold {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
  }
  .phone-fold-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }
  /* The summary keeps to one line; its words are all in the block once it opens. */
  .phone-fold-summary {
    flex: 1 1 0;
    min-width: 0;
  }
  .phone-fold-summary > :global(*) {
    display: block;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .phone-fold-summary[data-wrap] > :global(*) {
    display: -webkit-box;
    white-space: normal;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  /* A 44px target that overhangs the row instead of making it taller. */
  .phone-fold-toggle {
    display: inline-flex;
    flex: none;
    align-items: center;
    min-height: 2.75rem;
    margin-block: -0.5rem;
    margin-left: auto;
    padding: 0;
    font-size: 0.875rem;
    font-weight: 600;
    cursor: pointer;
  }
</style>
