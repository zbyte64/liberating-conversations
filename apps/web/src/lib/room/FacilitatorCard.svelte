<script lang="ts">
  import { MediaQuery } from 'svelte/reactivity';

  import AudienceTag from '#lib/surfaces/AudienceTag.svelte';
  import StructureGlyph from '#lib/StructureGlyph.svelte';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';

  /** What the facilitator is told beyond the step's words: the line to say, advice, and what's next. */
  interface FacilitatorGuide {
    readonly say?: string;
    readonly note?: string;
    readonly comingUp?:
      | {
          readonly kind: 'step';
          readonly title: string;
          readonly ifNeeded?: true;
          readonly say?: string;
          readonly note?: string;
        }
      | {
          readonly kind: 'structure';
          readonly id: string;
          readonly title: string;
          readonly promise?: string;
        };
  }

  /**
   * The facilitator's own card beside the prompt card: the "Only you" sheet with a dashed
   * hairline, carrying the line to say, the step's advice and what comes next. Participants
   * never render it. The line to say and the advice are clamped so the card is never taller
   * than the step's own words; "Show all" beside the tag opens them.
   *
   * Where the card stacks under the step's words (a tablet, a phone, the column view) it folds to
   * one line: the tag, the line to say cut to fit, and "Show all", which opens the advice and
   * what comes next.
   */
  interface Props {
    readonly guide: FacilitatorGuide;
  }

  let { guide }: Props = $props();

  let expanded = $state(false);
  let clamped = $state(false);
  /** The breakpoint where PromptStrip stacks the card under the prompt card. */
  const narrow = new MediaQuery('(max-width: 63.99rem)');
  const compact = $derived(narrow.current || viewPrefs.column);
  const hasMore = $derived(
    guide.say !== undefined || guide.note !== undefined || guide.comingUp !== undefined,
  );
  let nowEl = $state<HTMLElement | null>(null);

  $effect(() => {
    const el = nowEl;
    if (el === null || expanded) return;
    void guide.say;
    void guide.note;
    const lines = [...el.children].filter(
      (child): child is HTMLElement => child instanceof HTMLElement,
    );
    const measure = (): void => {
      clamped = lines.some((line) => line.scrollHeight > line.clientHeight + 2);
    };
    const resize = new ResizeObserver(measure);
    for (const line of lines) resize.observe(line);
    measure();
    return () => resize.disconnect();
  });
</script>

<aside
  class="facilitator-card"
  data-testid="facilitator-guide"
  data-compact={compact ? 'true' : undefined}
  data-expanded={expanded ? 'true' : undefined}
  aria-label="Only you: facilitator notes"
>
  <div class="facilitator-head">
    <AudienceTag audience="you" testId="facilitator-only-tag" />
    {#if clamped || expanded || (compact && hasMore)}
      <button
        type="button"
        class="guide-more link"
        aria-expanded={expanded}
        data-testid="facilitator-more"
        onclick={() => (expanded = !expanded)}
      >
        {expanded ? 'Show less' : 'Show all'}
      </button>
    {/if}
  </div>

  {#if guide.say || guide.note}
    <div
      class="guide-now"
      data-testid="facilitator-now"
      data-expanded={expanded ? 'true' : undefined}
      bind:this={nowEl}
    >
      {#if guide.say}
        <blockquote class="guide-say" data-testid="facilitator-say">
          <span class="sr-only">Say: </span>“{guide.say}”
        </blockquote>
      {/if}
      {#if guide.note}
        <p class="guide-note" data-testid="facilitator-note">{guide.note}</p>
      {/if}
    </div>
  {/if}

  {#if guide.comingUp}
    <details class="guide-next" data-testid="coming-up">
      <summary class="guide-next-summary">
        <span class="label-caps guide-label">Coming up</span>
        {#if guide.comingUp.kind === 'step'}
          <span class="guide-next-title" data-testid="coming-up-title">
            {guide.comingUp.title}{guide.comingUp.ifNeeded === true ? ', if needed' : ''}
          </span>
        {:else}
          <span class="guide-next-title with-glyph" data-testid="coming-up-title">
            <StructureGlyph structureId={guide.comingUp.id} size={14} />
            <span>{guide.comingUp.title}</span>
          </span>
        {/if}
      </summary>
      {#if guide.comingUp.kind === 'step'}
        {#if guide.comingUp.say}
          <blockquote class="guide-say" data-testid="coming-up-say">
            <span class="sr-only">Say: </span>“{guide.comingUp.say}”
          </blockquote>
        {/if}
        {#if guide.comingUp.note}
          <p class="guide-note" data-testid="coming-up-note">{guide.comingUp.note}</p>
        {/if}
      {:else if guide.comingUp.promise}
        <p class="guide-next-promise" data-testid="coming-up-promise">
          {guide.comingUp.promise}
        </p>
      {/if}
    </details>
  {/if}
</aside>

<style>
  /* A region of the poster's head, not a card inside the card: the eye-off tag separates it
     from the step's words, and the poster's frame stays the only box. */
  .facilitator-card {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    min-width: 0;
    padding: 0;
    color: var(--color-base-content);
    font-size: 0.875rem;
    line-height: 1.4;
  }
  .facilitator-head {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.875rem;
    font-weight: 700;
    letter-spacing: 0.02em;
  }
  .guide-more {
    display: inline-flex;
    align-items: center;
    min-height: 1.5rem;
    margin-left: auto;
    padding: 0;
    font-size: 0.875rem;
    font-weight: 600;
    letter-spacing: normal;
    cursor: pointer;
  }
  /* The column view's 44px target overhangs the tag's row instead of making it taller. */
  :global(.stage[data-column]) .guide-more {
    min-height: 2.75rem;
    margin-block: -0.5rem;
  }
  /* Two lines each until "Show all": the card stays as short as the step's words beside it. */
  .guide-now:not([data-expanded]) > :is(.guide-say, .guide-note) {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  .guide-now,
  .guide-next {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    min-width: 0;
  }
  /* Folded to one line where it stacks: the tag, the first line of the card's words, "Show all".
     The head's two items join the card's own row so the words sit between them. */
  .facilitator-card[data-compact]:not([data-expanded]) {
    flex-direction: row;
    align-items: center;
    gap: 0.5rem;
  }
  .facilitator-card[data-compact]:not([data-expanded]) .facilitator-head {
    display: contents;
  }
  .facilitator-card[data-compact]:not([data-expanded]) .guide-now {
    flex: 1 1 0;
    order: 1;
  }
  .facilitator-card[data-compact]:not([data-expanded]) .guide-now > * {
    display: block;
    overflow: hidden;
    max-width: none;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .facilitator-card[data-compact]:not([data-expanded]) .guide-now > * + *,
  .facilitator-card[data-compact]:not([data-expanded]) .guide-next {
    display: none;
  }
  .facilitator-card[data-compact]:not([data-expanded]) .guide-more {
    order: 2;
  }
  .guide-label {
    margin: 0;
    opacity: 0.65;
  }
  .guide-say {
    margin: 0;
    max-width: 48ch;
    font-weight: 700;
    font-style: italic;
    text-wrap: pretty;
  }
  .guide-note,
  .guide-next-promise {
    margin: 0;
    max-width: 48ch;
    opacity: 0.86;
    text-wrap: pretty;
  }
  .guide-next-title {
    margin: 0;
    font-weight: 600;
  }
  .guide-next-summary {
    overflow: hidden;
    cursor: pointer;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .guide-next[open] .guide-next-summary {
    white-space: normal;
  }
  .guide-next-summary .guide-label {
    margin-right: 0.5rem;
  }
  .guide-next-title.with-glyph {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    min-width: 0;
  }
  .guide-next-title.with-glyph span {
    min-width: 0;
    text-wrap: balance;
  }
</style>
