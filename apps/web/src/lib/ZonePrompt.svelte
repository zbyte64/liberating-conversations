<script lang="ts">
  import type { Snippet } from 'svelte';

  import CategoryGlyph from '#lib/CategoryGlyph.svelte';
  import { categoryOf } from '#lib/categories';
  import { iconClass } from '#lib/icon-roles';
  import PromptAnswers from '#lib/PromptAnswers.svelte';
  import { zoneTarget } from '#lib/prompt-answers';
  import { longPressTip } from '#lib/ui/tip';

  /**
   * The prompt card that heads one group of notes: a zone, a rung, a column, a place, a slot.
   * The sheet-white card in the structure's category colour (the Pipdecks frame), with the
   * category glyph (word in its tip, since the poster already named it), the group's label, its
   * prompt, how many notes answer it, and the icon-and-count answers. The notes that answer it
   * render after it, inside the same `.prompt-stack`, so they read as stacked under it.
   *
   * Use it as the heading of every grouped notes surface, in the board view and the column view
   * alike, so one group looks the same at every width.
   */
  interface Props {
    readonly structureId: string;
    /** The group's id (a zone id, a rung id): the answers' target is `zone:<groupId>`. */
    readonly groupId: string;
    readonly label: string;
    readonly prompt?: string | undefined;
    /** How many notes answer this group; absent, no count shows. */
    readonly count?: number | undefined;
    /** What is counted, singular (default "note"): "question", "placement", "card". */
    readonly noun?: string;
    /** The plural, when it is not just `noun` + "s" (e.g. "axis" → "axes"). */
    readonly nouns?: string;
    /** The heading level the label takes (a surface already headed by the step's h1). */
    readonly level?: 2 | 3 | 4;
    /** Show the one-tap answers (off for read-only harvests and summaries). */
    readonly answers?: boolean;
    readonly testId?: string;
    /** What sits on the card under its words (a zone cap, a step's own control). */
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
    level = 3,
    answers = true,
    testId = 'zone-prompt',
    children,
  }: Props = $props();

  const countNoun = $derived(count === 1 ? noun : (nouns ?? `${noun}s`));

  const category = $derived(categoryOf(structureId));
  const headingId = $derived(`zone-prompt-${groupId}`);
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
    {#if count !== undefined}
      <span class="prompt-card-count" data-testid="zone-prompt-count">
        {count}
        {countNoun}
      </span>
    {/if}
  </div>
  <svelte:element this={`h${level}`} id={headingId} class="prompt-card-title">
    {label}
  </svelte:element>
  {#if prompt && prompt.trim() !== '' && prompt.trim() !== label.trim()}
    <p class="prompt-card-text">{prompt}</p>
  {/if}
  {#if children}
    {@render children()}
  {/if}
  {#if answers}
    <PromptAnswers target={zoneTarget(groupId)} about={label} compact />
  {/if}
</div>

<style>
  .zone-category {
    display: inline-flex;
    align-items: center;
    flex: none;
  }
</style>
