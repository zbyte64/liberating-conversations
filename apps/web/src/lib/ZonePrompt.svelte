<script lang="ts">
  import type { Snippet } from 'svelte';

  import CategoryGlyph from '#lib/CategoryGlyph.svelte';
  import { categoryOf } from '#lib/categories';
  import { iconClass } from '#lib/icon-roles';
  import { longPressTip } from '#lib/ui/tip';

  /**
   * The head of one group of notes: a zone, a rung, a column, a place, a slot. One line: the
   * category glyph (word in its tip, since the poster already named it), the group's label and
   * how many notes answer it, with the group's prompt as one muted line under it (clamped; a
   * "More" toggle opens the rest). The `.prompt-stack` that wraps it is the zone's frame, so the
   * notes that answer it render after it inside that frame and read as stacked on it
   * (categories.css).
   *
   * Use it as the heading of every grouped notes surface, in the board view and the column view
   * alike, so one group looks the same at every width.
   */
  interface Props {
    readonly structureId: string;
    /** The group's id (a zone id, a rung id). */
    readonly groupId: string;
    readonly label: string;
    readonly prompt?: string | undefined;
    /** How many notes answer this group; absent, no count shows. */
    readonly count?: number | undefined;
    /** What is counted, singular (default "note"): "question", "placement", "card". */
    readonly noun?: string;
    /** The plural, when it is not just `noun` + "s" (e.g. "axis" → "axes"). */
    readonly nouns?: string;
    /**
     * The heading level the label takes. The step title is the page's h1, so a group that is a
     * region of the step is an h2 (the default); a group nested inside another headed region
     * takes the next level under it.
     */
    readonly level?: 2 | 3 | 4;
    readonly testId?: string;
    /** What sits in the head under its words (a zone cap, a step's own control). */
    readonly children?: Snippet;
  }

  let {
    structureId,
    groupId,
    label,
    prompt,
    count,
    noun = 'note',
    nouns,
    level = 2,
    testId = 'zone-prompt',
    children,
  }: Props = $props();

  const countNoun = $derived(count === 1 ? noun : (nouns ?? `${noun}s`));

  const category = $derived(categoryOf(structureId));
  const headingId = $derived(`zone-prompt-${groupId}`);
  const promptText = $derived(
    prompt !== undefined && prompt.trim() !== '' && prompt.trim() !== label.trim()
      ? prompt.trim()
      : '',
  );

  /** A prompt of a sentence shows whole: a "More" over its last words costs more than it saves. */
  const SHORT = 80;
  const short = $derived(promptText.length <= SHORT);

  /** A longer prompt is clamped to one line; it opens when the person asks for the rest. */
  let open = $state(false);
  /** Whether the clamped line hides any of the prompt (only then the toggle shows). */
  let clipped = $state(false);

  function measureClip(element: HTMLElement): () => void {
    const check = (): void => {
      if (open) return;
      clipped = element.scrollHeight > element.clientHeight + 1;
    };
    const resize = new ResizeObserver(check);
    resize.observe(element);
    check();
    return () => resize.disconnect();
  }
</script>

<div class="prompt-card" data-category={category.id} data-testid={testId} data-group={groupId}>
  <div class="prompt-card-head">
    <span
      class="zone-category tip {iconClass('category')}"
      data-tip={category.name}
      aria-label={category.name}
      role="img"
      {@attach longPressTip}
    >
      <CategoryGlyph id={category.id} size={14} />
    </span>
    <svelte:element this={`h${level}`} id={headingId} class="prompt-card-title">
      {label}
    </svelte:element>
    {#if count !== undefined}
      <span class="prompt-card-count" data-testid="zone-prompt-count">
        {count}
        {countNoun}
      </span>
    {/if}
  </div>
  {#if promptText !== ''}
    <div class="prompt-card-line">
      <p
        class="prompt-card-text"
        data-open={open || short ? '' : undefined}
        title={open || short ? undefined : promptText}
        {@attach measureClip}
      >
        {promptText}
      </p>
      {#if !short && (clipped || open)}
        <button
          type="button"
          class="prompt-card-more"
          aria-expanded={open}
          data-testid="zone-prompt-more"
          onclick={() => (open = !open)}
        >
          {open ? 'Less' : 'More'}
        </button>
      {/if}
    </div>
  {/if}
  {#if children}
    {@render children()}
  {/if}
</div>

<style>
  .zone-category {
    display: inline-flex;
    align-items: center;
    flex: none;
  }
</style>
