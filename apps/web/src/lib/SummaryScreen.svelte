<script lang="ts">
  import { onMount } from 'svelte';
  import type { SummaryArtifactView, SummaryView } from '@libcon/agent-peer';
  import { ChevronRight } from '@lucide/svelte';

  // The screen shown between two structures of an LS string (ROADMAP Phase 3, bullet 5).
  //
  // The engine puts the summary up when the facilitator finishes a structure (`summarized`),
  // with the artifacts that structure left behind; `nextStructure` starts the next entry, with
  // the string's carry-overs applied. The last structure's summary is the string's closing
  // screen, so there is no "next structure" button then. The prompt comes from the structure's
  // own summary screen (its `summaryScreen` text, `{structure}` and `{next}` filled in).
  //
  // It owns the whole stage like a step does: the structure that just ended set large, the
  // question for the room, and what came out as the same cards the board used.

  interface Props {
    readonly summary: SummaryView;
    readonly canFacilitate: boolean;
    readonly onNext: () => void;
  }

  let { summary, canFacilitate, onNext }: Props = $props();

  // Only the facilitator's "go on" button needs to stay reachable while the cards scroll. Static
  // text (the string's closing line, or "waiting") must not pin over the cards.
  const pinned = $derived(canFacilitate && !summary.last);

  let heading = $state<HTMLElement | null>(null);
  // Finishing a structure replaces the console button with this screen; keep focus on the screen.
  onMount(() => heading?.focus());
</script>

<section
  class="flex flex-col gap-6 px-4 pt-6 pb-8 md:gap-8 md:px-8 md:pt-10"
  aria-labelledby="summary-heading"
  data-testid="summary-screen"
>
  <header class="flex flex-col gap-3">
    <h1
      bind:this={heading}
      id="summary-heading"
      class="summary-title font-display text-[clamp(2.5rem,6vw,5.5rem)] text-balance"
      data-testid="summary-title"
      tabindex="-1"
    >
      {summary.title}
    </h1>
    <p class="text-lg font-semibold opacity-80" data-testid="summary-structure">
      {summary.structureTitle}
    </p>
    <p
      class="max-w-[46ch] text-lg leading-snug text-pretty md:text-2xl md:leading-snug"
      data-testid="summary-prompt"
    >
      {summary.prompt}
    </p>
  </header>

  {#snippet artifactCards(artifacts: readonly SummaryArtifactView[], prefix: string)}
    <ul
      class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3"
      data-testid="{prefix}s"
    >
      {#each artifacts as artifact, index (index)}
        <li
          class="flex flex-col gap-2 rounded-[0.9rem] bg-base-200 p-4 shadow-[var(--shadow-paper)]"
          data-testid={prefix}
        >
          <ul class="flex flex-col gap-1" data-testid="{prefix}-items">
            {#each artifact.items as item, itemIndex (itemIndex)}
              <li class="text-base leading-snug font-semibold" data-testid="{prefix}-text">
                {item}
              </li>
            {/each}
          </ul>
          <span class="mt-auto flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs">
            <strong class="font-semibold" data-testid="{prefix}-owner">
              {artifact.ownerName}
            </strong>
            <span class="opacity-75">{artifact.label}</span>
            {#if artifact.onlyYou}
              <span class="note-tag" data-testid="summary-private">Only you see this</span>
            {/if}
          </span>
        </li>
      {/each}
    </ul>
  {/snippet}

  {#if summary.artifacts.length > 0 || summary.notes.length > 0}
    {#if summary.artifacts.length > 0}
      <section aria-labelledby="summary-artifacts-heading" class="flex flex-col gap-3">
        <h2 id="summary-artifacts-heading" class="label-caps opacity-75">What came out</h2>
        {@render artifactCards(summary.artifacts, 'summary-artifact')}
      </section>
    {/if}
    {#if summary.notes.length > 0}
      <details class="flex flex-col gap-3" data-testid="summary-notes">
        <summary class="cursor-pointer text-sm font-semibold opacity-80">
          Raw notes from this structure
        </summary>
        <div class="pt-3">
          {@render artifactCards(summary.notes, 'summary-note-card')}
        </div>
      </details>
    {/if}
  {:else}
    <p class="opacity-75" data-testid="summary-artifacts-empty">
      {summary.roomHasItems
        ? 'Nothing you can see was written down in this structure.'
        : 'Nothing was written down in this structure.'}
    </p>
  {/if}

  <footer
    class:sticky={pinned}
    class:bottom-0={pinned}
    class="-mx-4 flex flex-col gap-2 bg-base-100 px-4 pt-2 pb-3 md:-mx-8 md:px-8"
  >
    {#if summary.last}
      <p class="text-lg" data-testid="summary-last">
        That was the last structure of the string. The session is over.
      </p>
    {:else if canFacilitate}
      <button
        type="button"
        class="btn btn-primary btn-lg self-start"
        data-testid="next-structure"
        onclick={onNext}
      >
        Go on to the next structure
        <ChevronRight size={20} strokeWidth={1.75} aria-hidden="true" />
      </button>
    {:else}
      <p class="opacity-75" data-testid="summary-waiting">Waiting for the facilitator to go on.</p>
    {/if}
  </footer>
</section>

<style>
  /* The summary takes focus so screen readers land on it; it is not a control, so no box. */
  .summary-title:focus {
    outline: none;
  }
</style>
