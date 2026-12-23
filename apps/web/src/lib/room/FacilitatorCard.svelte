<script lang="ts">
  import AudienceTag from '#lib/surfaces/AudienceTag.svelte';
  import StructureGlyph from '#lib/StructureGlyph.svelte';

  /** What the facilitator is told beyond the step's words: the line to say, advice, and what's next. */
  interface FacilitatorGuide {
    readonly say?: string;
    readonly note?: string;
    readonly comingUp?:
      | {
          readonly kind: 'step';
          readonly title: string;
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
   * never render it.
   */
  interface Props {
    readonly guide: FacilitatorGuide;
  }

  let { guide }: Props = $props();
</script>

<aside
  class="facilitator-card"
  data-testid="facilitator-guide"
  aria-label="Only you: facilitator notes"
>
  <div class="facilitator-head">
    <AudienceTag audience="you" testId="facilitator-only-tag" />
  </div>

  {#if guide.say || guide.note}
    <div class="guide-now" data-testid="facilitator-now">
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
            {guide.comingUp.title}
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
  .facilitator-card {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    min-width: 0;
    padding: 0.7rem 0.85rem;
    border: 1px dashed color-mix(in oklab, var(--color-base-content) 32%, transparent);
    border-radius: 0.9rem;
    background: var(--color-base-200);
    color: var(--color-base-content);
    font-size: 0.875rem;
    line-height: 1.4;
  }
  .facilitator-head {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.8125rem;
    font-weight: 700;
    letter-spacing: 0.02em;
  }
  .guide-now,
  .guide-next {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    min-width: 0;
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
    cursor: pointer;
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
