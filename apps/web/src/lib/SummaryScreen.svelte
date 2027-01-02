<script lang="ts">
  import WholeDates from '#lib/notes/WholeDates.svelte';
  import { foldedIsLong } from '#lib/notes/folded-long';
  import { onMount, tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import type { FlowView, SummaryArtifactView, SummaryView } from '@libcon/agent-peer';
  import { build, type CadenceStatus } from '@libcon/engine';
  import { ChevronRight } from '@lucide/svelte';
  import CategoryGlyph from '#lib/CategoryGlyph.svelte';
  import { categoryOf, firstOccurrences } from '#lib/categories';
  import { cadenceDueDate } from '#lib/cadence';
  import Proposals from '#lib/room/Proposals.svelte';
  import AudienceTag from '#lib/surfaces/AudienceTag.svelte';
  import { stackReplies } from '#lib/notes/reply-stack';
  import { inkOfCard, tiltOf, type InkMember } from '#lib/surfaces/board';
  import { formatDuration } from '#lib/builder/describe';
  import { palette, type PaletteEntry } from '#lib/builder/palette';
  import { nextSuggestions } from '#lib/builder/suggestions';
  import NoteReactions from '#lib/notes/NoteReactions.svelte';
  import { noteTarget } from '#lib/prompt-answers';
  import { longPressTip } from '#lib/ui/tip';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  // The screen shown between two structures of an LS string (ROADMAP Phase 3, bullet 5).
  //
  // The engine puts the summary up when the facilitator finishes a structure (`summarized`),
  // with the artifacts that structure left behind; `nextStructure` starts the next entry, with
  // the string's carry-overs applied. The last structure's summary is the string's closing
  // screen, so there is no "next structure" button then. The prompt comes from the structure's
  // own summary screen (its `summaryScreen` text, `{structure}` and `{next}` filled in).
  //
  // A facilitator may change the next structure while the summary is up (`changeNext`): the
  // footer names what comes next and offers an inline picker of the library's suggestions, then
  // every other structure. Picking one updates the title and prompt for the whole room.
  //
  // It owns the whole stage like a step does: the structure that just ended set large, the
  // question for the room, and what came out as the same cards the board used.

  interface Props {
    readonly summary: SummaryView;
    /** The room's replicated roster, for the author inks. */
    readonly roster?: readonly InkMember[];
    readonly canFacilitate: boolean;
    /** True in an agent assembly, where nobody is asked to answer here. */
    readonly assembly?: boolean;
    /** The string's cadence and current run, when the string repeats (ADR 0048). */
    readonly cadence?: CadenceStatus | null;
    /** The expansion proposal open on this summary, when there is one (ADR 0053). */
    readonly proposals?: FlowView['proposals'];
    /** True when this person holds `design` and may accept or object to the expansion. */
    readonly canDecideProposal?: boolean;
  }

  let {
    summary,
    roster,
    canFacilitate,
    assembly = false,
    cadence = null,
    proposals = [],
    canDecideProposal = false,
  }: Props = $props();

  let pickerOpen = $state(false);
  let pickerTrigger = $state<HTMLButtonElement | null>(null);
  let pickerPanel = $state<HTMLElement | null>(null);
  let footer = $state<HTMLElement | null>(null);

  /** Summary card items that run past the clamp, and cards opened in full. */
  const clippedItems = new SvelteSet<string>();
  const expandedCards = new SvelteSet<string>();

  function clipWatch(itemKey: string) {
    return (node: HTMLElement) => {
      const measure = () => {
        if (node.scrollHeight > node.clientHeight + 1) clippedItems.add(itemKey);
        else clippedItems.delete(itemKey);
      };
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(node);
      return () => observer.disconnect();
    };
  }

  function toggleCard(key: string): void {
    if (expandedCards.has(key)) expandedCards.delete(key);
    else expandedCards.add(key);
  }

  const hasExpansion = $derived(proposals.length > 0);

  /** The picker's two groups: what goes well next, then every other structure, minus the current next. */
  const choices = $derived.by(() => {
    if (summary.next === null) {
      return { suggested: [] as readonly PaletteEntry[], others: [] as readonly PaletteEntry[] };
    }
    const current = summary.next.structureId;
    const suggested = nextSuggestions(summary.structureId).filter((entry) => entry.id !== current);
    const suggestedIds = new Set(suggested.map((entry) => entry.id));
    const others = palette().filter((entry) => entry.id !== current && !suggestedIds.has(entry.id));
    return { suggested, others };
  });

  async function openPicker(): Promise<void> {
    pickerOpen = true;
    await tick();
    // Bring the whole footer (picker and its actions) into view, then focus the first choice.
    footer?.scrollIntoView({ block: 'end' });
    pickerPanel
      ?.querySelector<HTMLButtonElement>('[data-testid="change-next-option"]')
      ?.focus({ preventScroll: true });
  }

  async function closePicker(): Promise<void> {
    pickerOpen = false;
    await tick();
    pickerTrigger?.focus();
  }

  function togglePicker(): void {
    if (pickerOpen) void closePicker();
    else void openPicker();
  }

  async function pick(structureId: string): Promise<void> {
    pickerOpen = false;
    actions.changeNext(structureId);
    await tick();
    pickerTrigger?.focus();
  }

  function onWindowKeydown(event: KeyboardEvent): void {
    if (!pickerOpen || event.key !== 'Escape' || event.defaultPrevented) return;
    const active = document.activeElement;
    if (active !== pickerTrigger && !pickerPanel?.contains(active)) return;
    event.preventDefault();
    void closePicker();
  }

  let heading = $state<HTMLElement | null>(null);
  // Finishing a structure replaces the console button with this screen; keep focus on the screen.
  onMount(() => heading?.focus());

  const column = $derived(viewPrefs.column);

  const structureCategory = $derived(categoryOf(summary.structureId));
  const nextCategory = $derived(
    summary.next === null ? null : categoryOf(summary.next.structureId),
  );

  /** The header names its category; later categories in the list are named once, in order. */
  const categoryNamesShown = $derived.by(() => {
    const listed = [...choices.suggested, ...choices.others];
    // The header, then the next structure, then the choices, in reading order.
    const first = firstOccurrences([
      structureCategory.id,
      nextCategory?.id ?? structureCategory.id,
      ...listed.map((choice) => choice.category),
    ]);
    return {
      next: nextCategory !== null && first.has(1),
      choiceIds: new Set(
        listed.flatMap((choice, index) => (first.has(index + 2) ? [choice.id] : [])),
      ),
    };
  });
</script>

<svelte:window onkeydown={onWindowKeydown} />

<section
  class="summary-screen flex flex-col gap-6 px-4 pt-6 pb-8 md:gap-8 md:px-8 md:pt-10"
  aria-labelledby="summary-heading"
  data-column={column ? '' : undefined}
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
    <div class="flex flex-wrap items-center gap-3" data-category={structureCategory.id}>
      <p class="text-lg font-semibold opacity-80" data-testid="summary-structure">
        {summary.structureTitle}
      </p>
      <!-- A structure made for this room has no category: "Other" would name nothing. -->
      {#if structureCategory.id !== 'other'}
        <span class="category-label" data-testid="summary-category">
          <CategoryGlyph id={structureCategory.id} size={14} />
          {structureCategory.name}
        </span>
      {/if}
    </div>
    <p
      class="max-w-[46ch] text-lg leading-snug text-pretty md:text-2xl md:leading-snug"
      data-testid="summary-prompt"
    >
      {summary.prompt}
    </p>
    <!-- Agents get no turn on this screen, so an assembly promises no answer here. -->
    {#if !assembly}
      <p class="text-base opacity-80" data-testid="summary-answer-where">
        Say it out loud, or write it in the chat.
      </p>
    {/if}
  </header>

  {#snippet summaryCard(artifact: SummaryArtifactView, prefix: string, cardKey: string)}
    {@const key = `${prefix}:${cardKey}`}
    {@const ink =
      artifact.ink !== undefined || artifact.owner !== undefined
        ? inkOfCard({ owner: artifact.owner ?? '', ink: artifact.ink }, roster)
        : undefined}
    <div class="summary-unit">
      <article
        class="note-face summary-card"
        class:neutral={ink === undefined}
        data-testid={prefix}
        data-note-id={artifact.noteId}
        style:background={ink ?? 'var(--color-base-200)'}
        style:--tilt={artifact.noteId !== undefined ? `${tiltOf(artifact.noteId)}deg` : '0deg'}
      >
        <ul class="flex flex-col gap-1" data-testid="{prefix}-items">
          {#each artifact.items as item, itemIndex (itemIndex)}
            {@const itemKey = `${key}:${itemIndex}`}
            <li
              class="note-text"
              class:clamped={!expandedCards.has(key) && artifact.headline !== true}
              data-testid="{prefix}-text"
              {@attach clipWatch(itemKey)}
            >
              <WholeDates text={item} />
            </li>
          {/each}
        </ul>
        {#if artifact.details !== undefined}
          <dl class="summary-details" data-testid="{prefix}-details">
            {#each artifact.details as detail, detailIndex (detailIndex)}
              {#if detail.folded === true && foldedIsLong(detail.text)}
                <div>
                  <dt class="sr-only">{detail.label}:</dt>
                  <dd>
                    <details data-testid="{prefix}-folded">
                      <summary class="summary-folded">{detail.label}</summary>
                      {detail.text}
                    </details>
                  </dd>
                </div>
              {:else}
                <div>
                  <dt>{detail.label}:</dt>
                  <dd><WholeDates text={detail.text} /></dd>
                </div>
              {/if}
            {/each}
          </dl>
        {/if}
        {#if artifact.headline !== true && (expandedCards.has(key) || artifact.items.some( (_, itemIndex) => clippedItems.has(`${key}:${itemIndex}`) ))}
          <button
            type="button"
            class="note-more"
            aria-expanded={expandedCards.has(key)}
            onclick={() => toggleCard(key)}
          >
            {expandedCards.has(key) ? 'Show less' : 'Read all of it'}
          </button>
        {/if}
        <footer class="note-foot">
          <strong class="note-author" data-testid="{prefix}-owner" title={artifact.ownerName}>
            {artifact.ownerName}
          </strong>
          {#if artifact.onlyYou}
            <AudienceTag audience="you" testId="summary-private" />
          {/if}
          {#if artifact.noteId !== undefined}
            <!-- The note's reactions followed it here; the summary shows them, it takes none. -->
            <NoteReactions
              target={noteTarget(artifact.noteId)}
              about={`${artifact.ownerName}'s note`}
              readonly
            />
          {/if}
        </footer>
        {#if artifact.label !== '' || artifact.badge !== undefined}
          <div class="note-strip summary-strip">
            {#if artifact.label !== ''}
              <span class="summary-label">{artifact.label}</span>
            {/if}
            {#if artifact.badge !== undefined}
              <span class="note-tag" data-testid="summary-badge">{artifact.badge}</span>
            {/if}
          </div>
        {/if}
      </article>
    </div>
  {/snippet}

  {#snippet artifactCards(artifacts: readonly SummaryArtifactView[], prefix: string)}
    <!-- A card answering another (a reply, a chain's next rung) stacks under its root. Cards
      without a note id (list entries, tallies) get a positional key and never stack. -->
    {@const stacks = stackReplies(
      artifacts.map((artifact, index) => ({
        artifact,
        noteId: artifact.noteId ?? `#${index}`,
        ...(artifact.replyTo !== undefined ? { replyTo: artifact.replyTo } : {}),
      })),
    )}
    <ul class="artifact-cards note-grid" data-testid="{prefix}s">
      {#each stacks as stack (stack.root.noteId)}
        <li class="note-stack">
          {@render summaryCard(stack.root.artifact, prefix, stack.root.noteId)}
          {#each stack.replies as reply (reply.noteId)}
            {@render summaryCard(reply.artifact, prefix, reply.noteId)}
          {/each}
        </li>
      {/each}
    </ul>
  {/snippet}

  {#if summary.decided !== undefined}
    <section aria-labelledby="summary-decided-heading" class="flex flex-col gap-3">
      <h2 id="summary-decided-heading" class="label-caps opacity-75">What was decided</h2>
      {@render artifactCards(summary.decided, 'summary-decision')}
    </section>
  {/if}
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

  {#snippet optionGroup(entries: readonly PaletteEntry[], label: string, headingId: string)}
    {#if entries.length > 0}
      <section class="flex flex-col gap-1.5" aria-labelledby={headingId}>
        <h3 id={headingId} class="label-caps opacity-75">{label}</h3>
        <ul class="flex flex-col divide-y divide-base-300">
          {#each entries as choice (choice.id)}
            {@const choiceCategory = categoryOf(choice.id)}
            <li>
              <button
                type="button"
                class="flex w-full flex-col gap-0.5 rounded-field px-3 py-2.5 text-left transition-colors hover:bg-base-200 focus-visible:bg-base-200"
                data-testid="change-next-option"
                data-structure-id={choice.id}
                data-category={choice.category}
                onclick={() => pick(choice.id)}
              >
                <span class="flex flex-wrap items-center gap-2 font-semibold">
                  {#if categoryNamesShown.choiceIds.has(choice.id)}
                    <span class="category-label">
                      <CategoryGlyph id={choice.category} size={14} />
                      {choiceCategory.name}
                    </span>
                  {:else}
                    <span
                      class="category-label tip"
                      role="img"
                      aria-label={choiceCategory.name}
                      data-tip={choiceCategory.name}
                      {@attach longPressTip}
                    >
                      <CategoryGlyph id={choice.category} size={14} />
                    </span>
                  {/if}
                  {choice.title}
                </span>
                <span class="text-sm opacity-80">{choice.promise}</span>
                <span class="text-sm opacity-75">
                  {formatDuration(choice.timeMs)} · {choice.groups}
                </span>
              </button>
            </li>
          {/each}
        </ul>
      </section>
    {/if}
  {/snippet}

  {#snippet expansionPanel()}
    {#if proposals.length > 0}
      <div class="flex flex-col gap-2" data-testid="summary-expansion">
        <Proposals
          {proposals}
          current={null}
          canDecide={canDecideProposal}
          onDecide={(type, proposalId) =>
            actions.dispatch(
              type === 'acceptProposal'
                ? build.acceptProposal(proposalId)
                : build.rejectProposal(proposalId),
            )}
          onAnswer={(proposalId, option) =>
            actions.dispatch(build.answerExpansion(proposalId, option))}
        />
      </div>
    {/if}
  {/snippet}

  <!-- The footer stays in flow at the end of the summary: a sticky action bar would cover the
       last card's text on a phone instead of scrolling clear with it. -->
  <footer
    bind:this={footer}
    class:shrink-0={!hasExpansion}
    class="-mx-4 flex flex-col gap-3 bg-base-100 px-4 pt-2 pb-3 md:-mx-8 md:px-8"
  >
    {#if summary.last}
      <p class="text-lg" data-testid="summary-last">
        That was the last structure of the string. The session is over.
      </p>
      {#if cadence}
        <div class="flex flex-col gap-2" data-testid="summary-cadence">
          {#if cadence.nextRunAt !== null}
            <p class="text-base" data-testid="next-run-due">
              Next run due <time datetime={new Date(cadence.nextRunAt).toISOString()}>
                {cadenceDueDate(cadence.nextRunAt)}
              </time>.
            </p>
          {/if}
          <p class="text-sm opacity-75" data-testid="run-download-reminder">
            Download this run before you start the next one. Kept entries and open commitments carry
            over; everything else stays in this export.
          </p>
          {#if canFacilitate}
            <button
              type="button"
              class="btn btn-primary btn-lg self-start"
              data-testid="start-next-run"
              onclick={() => actions.dispatch(build.startNextRun())}
            >
              Start run {cadence.run + 1} now
              <ChevronRight size={20} strokeWidth={1.75} aria-hidden="true" />
            </button>
          {:else if cadence.start === 'auto' && cadence.nextRunAt !== null}
            <p class="opacity-75" data-testid="next-run-waiting">
              Run {cadence.run + 1} starts by itself on
              <time datetime={new Date(cadence.nextRunAt).toISOString()}>
                {cadenceDueDate(cadence.nextRunAt)}
              </time>.
            </p>
          {:else}
            <p class="opacity-75" data-testid="next-run-waiting">
              Waiting for the facilitator to start run {cadence.run + 1}.
            </p>
          {/if}
        </div>
      {/if}
    {:else if canFacilitate}
      {#if pickerOpen && summary.next}
        <section
          id="change-next-picker"
          bind:this={pickerPanel}
          aria-labelledby="change-next-heading"
          class="flex min-h-0 flex-col gap-3"
          data-testid="change-next-picker"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 id="change-next-heading" class="font-display text-2xl">Choose what comes next</h2>
            <button
              type="button"
              class="btn btn-outline btn-sm"
              data-testid="change-next-cancel"
              onclick={() => void closePicker()}
            >
              Cancel
            </button>
          </div>
          <div class="flex max-h-[min(38dvh,17rem)] min-h-0 flex-col gap-4 overflow-y-auto pr-1">
            {@render optionGroup(choices.suggested, 'Goes well next', 'change-next-suggested')}
            {@render optionGroup(choices.others, 'Other structures', 'change-next-others')}
          </div>
        </section>
      {/if}
      {#if summary.nextBlocked}
        <p class="text-sm" role="status" data-testid="summary-next-blocked">
          {summary.nextBlocked}
        </p>
      {/if}
      {#if summary.next}
        <p
          class="flex flex-wrap items-center gap-2 text-sm"
          data-testid="summary-next"
          data-category={nextCategory?.id}
        >
          <span class="opacity-75">Up next:</span>
          <strong class="font-semibold">{summary.next.title}</strong>
          {#if nextCategory}
            {#if categoryNamesShown.next}
              <span class="category-label">
                <CategoryGlyph id={nextCategory.id} size={14} />
                {nextCategory.name}
              </span>
            {:else}
              <span
                class="category-label tip"
                role="img"
                aria-label={nextCategory.name}
                data-tip={nextCategory.name}
                {@attach longPressTip}
              >
                <CategoryGlyph id={nextCategory.id} size={14} />
              </span>
            {/if}
          {/if}
        </p>
      {/if}
      {@render expansionPanel()}
      <div class="flex flex-wrap items-center gap-3">
        <button
          type="button"
          class="btn btn-primary btn-lg"
          data-testid="next-structure"
          disabled={summary.nextBlocked !== undefined}
          onclick={() => actions.dispatch(build.nextStructure())}
        >
          Go on to the next structure
          <ChevronRight size={20} strokeWidth={1.75} aria-hidden="true" />
        </button>
        {#if summary.next}
          <button
            type="button"
            class="btn btn-outline"
            bind:this={pickerTrigger}
            data-testid="change-next"
            disabled={summary.nextBlocked !== undefined}
            aria-expanded={pickerOpen}
            aria-controls={pickerOpen ? 'change-next-picker' : undefined}
            onclick={togglePicker}
          >
            Change what comes next
          </button>
        {/if}
      </div>
    {:else}
      {@render expansionPanel()}
      <p class="opacity-75" data-testid="summary-waiting">Waiting for the facilitator to go on.</p>
    {/if}
  </footer>
</section>

<style>
  /* The summary takes focus so screen readers land on it; it is not a control, so no box. */
  .summary-title:focus {
    outline: none;
  }
  /* A summary card face holds its note and its artifact label/badge in the answer row, so the
     same note keeps the same face as on every step (Note Size Rule, Face Rule). */
  .summary-unit {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    min-width: 0;
  }
  .artifact-cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, min(100%, var(--note-w)));
    align-items: start;
    gap: 0.75rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  /* The card's ink, softened (a neutral card's ink is the page's). */
  /* What the card says beside its own words stands apart from them, each fact under its name. */
  .summary-details {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    margin: 0.5rem 0 0;
    padding-top: 0.5rem;
    border-top: 1px solid color-mix(in oklab, currentcolor 25%, transparent);
    font-size: 0.875rem;
  }
  .summary-details dt {
    display: inline;
    font-weight: 600;
  }
  .summary-details dd {
    display: inline;
    margin: 0;
  }
  .summary-folded {
    min-height: 2rem;
    align-content: center;
    font-weight: 600;
    cursor: pointer;
  }
  .summary-label {
    color: color-mix(in oklab, var(--color-ink-text) 75%, transparent);
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 1.35;
  }
</style>
