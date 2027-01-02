<script lang="ts">
  import { stepPlaceText, type FlowView } from '@libcon/agent-peer';
  import { isCustomStructureId } from '@libcon/structures';
  import { ChevronDown, ChevronRight, ChevronUp } from '@lucide/svelte';

  import CategoryGlyph from '#lib/CategoryGlyph.svelte';
  import PictogramStrip from '#lib/PictogramStrip.svelte';
  import PromptAnswers from '#lib/PromptAnswers.svelte';
  import { categoryOf } from '#lib/categories';
  import { iconClass } from '#lib/icon-roles';
  import { pictogramsOf, pictogramsOfPlanStep, type PictogramPlanStep } from '#lib/pictograms';
  import { STEP_TARGET } from '#lib/prompt-answers';
  import { skipNotice } from '#lib/room/skip-notice';
  import { canContribute, isWatching } from '#lib/room/watching';
  import StructureGlyph from '#lib/StructureGlyph.svelte';
  import { colorIndexOf, NOTE_COLORS } from '#lib/surfaces/board';
  import { budgetState, formatPoints } from '#lib/surfaces/budget';
  import { longPressTip } from '#lib/ui/tip';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';

  /** The next step or structure the room moves to, with the facts its pictograms read. */
  interface NextUp {
    readonly kind: 'step' | 'structure';
    readonly title: string;
    readonly structureId: string;
    readonly planStep?: PictogramPlanStep | undefined;
    /** Passed over when this step leaves nothing open for it. */
    readonly ifNeeded?: true;
  }

  /**
   * The poster's head: the words of a running step. The poster (FlowPanels) carries the category
   * frame, sheet and shadow; the card itself is unframed and compact, so the board keeps the
   * height. Its rows: the title line (category glyph, step title, round and asker, the step's
   * pictograms, what comes next, the structure glyph and the fold), the question, the prompt
   * clamped with "Read all of it", and one row with who I am with, the target pips and the
   * one-tap answers. A fold control keeps it to its title line, remembered per device.
   *
   * Where the step sits in the string stays the top line's job; the same facts are kept here as
   * text for screen readers only, so the screen never says them twice.
   */
  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    /** Opens the Instructions sheet (the full prompt, the structure, the attribution). */
    readonly onMore: () => void;
    /** The running step in its structure plan: grouping, duration and declarations for pictograms. */
    readonly planStep?: PictogramPlanStep | undefined;
    /** What comes after this step (the "Next:" line). */
    readonly next?: NextUp | undefined;
    /** The device's local preferences storage. */
    readonly storage: Storage;
  }

  let { view, ownPeerId, onMore, planStep, next, storage }: Props = $props();

  const FOLD_KEY = 'libcon.promptFolded';

  function loadFolded(): boolean {
    try {
      return storage.getItem(FOLD_KEY) === '1';
    } catch {
      // Storage can be unavailable (private browsing): the card starts unfolded.
      return false;
    }
  }

  // Calm mode never starts folded: hiding the words adds work for the people it supports.
  let folded = $state(loadFolded() && !viewPrefs.calm);

  function toggleFold(): void {
    folded = !folded;
    try {
      if (folded) storage.setItem(FOLD_KEY, '1');
      else storage.removeItem(FOLD_KEY);
    } catch {
      // Storage can be unavailable: the fold still holds for this visit.
    }
  }

  const category = $derived(categoryOf(view.structureId));
  const pictograms = $derived(pictogramsOf(view, planStep));
  /** The next step's pictograms, as words for its tooltip and screen reader ("In pairs · 2 min"). */
  const nextFacts = $derived(
    (next?.planStep !== undefined ? pictogramsOfPlanStep(next.planStep, isWatching(view)) : [])
      .map((pictogram) => (pictogram.detail !== undefined ? pictogram.detail : pictogram.label))
      .join(' · '),
  );
  const nextTip = $derived(
    next === undefined
      ? ''
      : `Next: ${next.title}${next.ifNeeded === true ? ', if needed' : ''}${nextFacts !== '' ? ` (${nextFacts})` : ''}`,
  );

  const watching = $derived(isWatching(view));

  /** The people this person is with, themselves excluded, each with their ink. */
  const company = $derived(
    view.myGroup
      ? view.myGroup.members
          .map((peer, index) => ({ peer, name: view.myGroup?.names[index] ?? '' }))
          .filter((member) => member.peer !== ownPeerId)
      : [],
  );

  /**
   * Chips shown before the rest fold into "+N": a whole-room step puts everyone in my group,
   * and forty dots would push the step's answers off a phone screen.
   */
  const COMPANY_SHOWN = 5;
  const shownCompany = $derived(
    company.length > COMPANY_SHOWN + 1 ? company.slice(0, COMPANY_SHOWN) : company,
  );
  const hiddenCompany = $derived(company.length - shownCompany.length);

  /**
   * "Ben", "Ben and Ana", "Ben, Ana and Kim", or "Ben, Ana, … and 30 others": plain words for
   * the screen reader.
   */
  const companyLabel = $derived.by(() => {
    const names = shownCompany.map((member) => member.name.trim()).filter((name) => name !== '');
    if (hiddenCompany > 0) return `${names.join(', ')} and ${hiddenCompany} others`;
    if (names.length === 0) return '';
    if (names.length === 1) return names[0] ?? '';
    if (names.length === 2) return `${names[0]} and ${names[1]}`;
    return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  });

  const inkOf = (peer: string): string =>
    NOTE_COLORS[colorIndexOf(peer, view.roster)] ?? NOTE_COLORS[0];

  /** The steps the room went past to land on this one. */
  const skippedHere = $derived(
    skipNotice(
      'Skipped',
      view.skippedSteps.filter((skip) => skip.landedOn === view.stepId),
    ),
  );

  /** "Ada asks this time", when askers rotate (ADR 0048). */
  const askerName = $derived.by(() => {
    const peer = view.cadence?.asker ?? null;
    if (peer === null) return '';
    return view.roster.find((member) => member.peer === peer)?.name ?? '';
  });

  interface TargetProgress {
    readonly caption: string;
    readonly count: number;
    readonly filled: number;
  }

  /** Pips stay legible when a cap is large: at most 20 circles, always showing the numeral. */
  function pipsOf(total: number, done: number): { count: number; filled: number } {
    const count = Math.min(Math.max(1, total), 20);
    const filled =
      total <= count
        ? Math.min(total, done)
        : Math.round(Math.min(1, done / Math.max(1, total)) * count);
    return { count, filled };
  }

  /**
   * The target the step asks for: dollars in a chip budget, dots, or a notes cap. The budget
   * keeps one unit throughout: "$40 of $100 placed", with one pip per chip of the budget.
   */
  const targetProgress = $derived.by<TargetProgress | undefined>(() => {
    if (!canContribute(view)) return undefined;
    const vote = view.artifacts.find((artifact) => artifact.kind === 'votes');
    if (vote?.jar !== undefined && vote.jar > 0) {
      const budget = budgetState(vote, view.myDots);
      if (budget.budget) {
        const spent = Math.min(budget.allocation, budget.spent);
        const chips = Math.max(1, Math.floor(budget.allocation / budget.step));
        return {
          caption: `${formatPoints(spent)} of ${formatPoints(budget.allocation)} placed`,
          ...pipsOf(chips, Math.round(spent / budget.step)),
        };
      }
      // A per-slot ballot gives the allocation again in every slot: count all of them.
      const slotCount =
        vote.perSlot === true
          ? Math.max(1, view.artifacts.find((artifact) => artifact.slots)?.slots?.length ?? 1)
          : 1;
      const total = budget.allocation * slotCount;
      const spent = Math.min(total, budget.spent);
      return {
        caption: `${spent} of ${total} ${total === 1 ? 'dot' : 'dots'} placed`,
        ...pipsOf(total, spent),
      };
    }
    const notes = view.artifacts.find(
      (artifact) =>
        artifact.kind === 'notes' &&
        artifact.readOnly !== true &&
        (artifact.zones?.some((zone) => zone.capacity !== undefined) === true ||
          (artifact.slots?.length ?? 0) > 0),
    );
    if (notes !== undefined) {
      const capped = (notes.zones ?? []).filter((zone) => zone.capacity !== undefined);
      const total = capped.reduce((sum, zone) => sum + (zone.capacity ?? 0), 0);
      if (total > 0) {
        const zoneIds = new Set(capped.map((zone) => zone.id));
        const done = view.artifacts.filter(
          (artifact) =>
            artifact.artifactId === notes.artifactId &&
            artifact.zone !== undefined &&
            zoneIds.has(artifact.zone) &&
            artifact.text.trim() !== '',
        ).length;
        const placed = Math.min(total, done);
        return {
          caption: `${placed} of ${total} ${total === 1 ? 'note' : 'notes'} placed`,
          ...pipsOf(total, placed),
        };
      }
      const slots = notes.slots ?? [];
      if (slots.length > 0) {
        const slotIds = new Set(slots.map((slot) => slot.id));
        const filled = new Set(
          view.artifacts.flatMap((artifact) =>
            artifact.artifactId === notes.artifactId &&
            artifact.slot !== undefined &&
            slotIds.has(artifact.slot)
              ? [artifact.slot]
              : [],
          ),
        ).size;
        const placed = Math.min(slots.length, filled);
        return {
          caption: `${placed} of ${slots.length} ${slots.length === 1 ? 'note' : 'notes'} placed`,
          ...pipsOf(slots.length, placed),
        };
      }
    }
    return undefined;
  });

  /**
   * True while the foot row cannot hold the answers' words beside who I am with and the target:
   * the answers drop to glyph and count (each button still names its answer), the target keeps
   * its caption without the pips, and the chips pack tighter, so the row does not wrap for their
   * sake. The row's full width and the width it was crowded at are kept, so it only takes the
   * words back once the row has grown wider and they fit: the decision never flips at one width.
   * The measurement reads plain variables, not `crowded`, so the effect never depends on itself.
   */
  let footEl = $state<HTMLElement | null>(null);
  let crowded = $state(false);

  $effect(() => {
    const el = footEl;
    if (folded || el === null) {
      crowded = false;
      return;
    }
    // Start from the full row; the observer re-measures once it has painted.
    crowded = false;
    let isCrowded = false;
    let fullWidth = 0;
    let crowdedAt = 0;
    const measure = (): void => {
      const width = el.clientWidth;
      if (isCrowded) {
        // A little slack for margins and rounding.
        if (width <= crowdedAt || fullWidth + 8 > width) return;
        isCrowded = false;
        crowded = false;
        return;
      }
      const items = [
        ...el.querySelectorAll<HTMLElement>(':scope > :not(.company), :scope > .company > *'),
      ].filter((item) => item.offsetWidth > 0 && !item.classList.contains('sr-only'));
      const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
      fullWidth = items.reduce((sum, item) => sum + item.offsetWidth + gap, 0);
      const top = items[0]?.offsetTop ?? 0;
      if (!items.some((item) => item.offsetTop > top + 4)) return;
      isCrowded = true;
      crowdedAt = width;
      crowded = true;
    };
    const resize = new ResizeObserver(measure);
    resize.observe(el);
    measure();
    return () => resize.disconnect();
  });

  /** True while the title is cut (past two lines on a phone), so its tip carries the whole name. */
  let titleEl = $state<HTMLElement | null>(null);
  let titleCut = $state(false);

  $effect(() => {
    const el = titleEl;
    if (el === null) return;
    void view.stepTitle;
    const measure = (): void => {
      // The display face paints a little past its line: only a whole hidden line counts as cut.
      titleCut = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 8;
    };
    const resize = new ResizeObserver(measure);
    resize.observe(el);
    measure();
    return () => resize.disconnect();
  });

  /** True while the prompt is clamped to its lines, so the link only appears then. */
  let promptEl = $state<HTMLElement | null>(null);
  let clamped = $state(false);

  $effect(() => {
    const el = promptEl;
    if (folded || el === null) {
      clamped = false;
      return;
    }
    void view.prompt;
    const measure = (): void => {
      clamped = el.scrollHeight > el.clientHeight + 2;
    };
    const resize = new ResizeObserver(measure);
    resize.observe(el);
    measure();
    return () => resize.disconnect();
  });
</script>

<div
  class="prompt-card prompt-card-step"
  data-category={category.id}
  data-testid="prompt-card"
  data-folded={folded ? 'true' : undefined}
>
  <p class="sr-only" data-testid="flow-step">
    <span data-testid="flow-structure">{view.structureTitle}</span>, structure
    <span data-testid="structure-index">{view.structureIndex + 1}</span> of
    <span data-testid="structure-count">{view.structureCount}</span>,
    <span
      data-testid="step-place"
      data-step-index={view.stepIndex}
      data-step-count={view.stepCount}
    >
      {stepPlaceText(view)}
    </span>{#if view.rounds > 1}, round
      <span data-testid="round-index">{view.round}</span> of
      <span data-testid="round-count">{view.rounds}</span>{/if}
  </p>

  <div class="title-line">
    <div class="title-flow">
      <span class="title-group">
        <!-- The category is its glyph: the word is its tooltip and screen-reader text. -->
        <span
          class="category-mark tip"
          data-testid="prompt-category"
          data-tip={category.name}
          data-tip-side="bottom"
          data-tip-align="start"
          {@attach longPressTip}
        >
          <CategoryGlyph id={category.id} size={22} />
          <span class="sr-only">{category.name}</span>
        </span>
        <!-- On a phone the title keeps to three lines; cut, it carries its whole name as a tip (on
             a wrapper, so the focus a step change gives the heading never opens it). -->
        <span
          class="title-tip"
          class:tip={titleCut}
          data-tip={titleCut ? view.stepTitle : undefined}
          data-tip-side="bottom"
          data-tip-align="start"
          {@attach longPressTip}
        >
          <h1 class="step-title font-display" data-testid="step-title" tabindex="-1">
            <span class="step-title-text" bind:this={titleEl}>{view.stepTitle}</span>
          </h1>
        </span>
      </span>

      {#if !folded && (view.rounds > 1 || view.revisit !== undefined || askerName !== '' || isCustomStructureId(view.structureId))}
        <span class="step-meta">
          {#if view.rounds > 1}
            <span class="round label-caps" data-testid="round">
              round {view.round} of {view.rounds}
            </span>
          {/if}
          {#if view.revisit !== undefined}
            <!-- A loop brought the room back: without it the step looks like a mistake. -->
            <span class="round label-caps" data-testid="revisit">pass {view.revisit}</span>
          {/if}
          {#if askerName !== ''}
            <span class="asker label-caps" data-testid="asker">{askerName} asks this time</span>
          {/if}
          {#if isCustomStructureId(view.structureId)}
            <span class="badge badge-outline badge-sm" data-testid="room-custom-structure">
              Custom
            </span>
          {/if}
        </span>
      {/if}

      <PictogramStrip {pictograms} label="What this step asks" />

      {#if !folded && next !== undefined}
        <p
          class="next-up tip"
          data-testid="next-up"
          data-tip={nextTip}
          data-tip-side="bottom"
          data-tip-align="end"
          {@attach longPressTip}
        >
          <span class="next-label">Next:</span>
          {#if next.kind === 'structure'}
            <span class="glyph {iconClass('category')}">
              <StructureGlyph structureId={next.structureId} size={14} />
            </span>
          {/if}
          <span class="next-title">{next.title}</span>
          {#if next.ifNeeded === true}<span class="next-label">if needed</span>{/if}
          {#if nextFacts !== ''}
            <span class="sr-only">({nextFacts})</span>
          {/if}
          <ChevronRight size={16} strokeWidth={1.75} class="next-chevron" aria-hidden="true" />
        </p>
      {/if}
    </div>

    <span class="head-right">
      <!-- Glyph only: the top line writes the structure's name. -->
      <span
        class="structure-name glyph tip"
        data-testid="structure-name"
        data-tip={view.structureTitle}
        data-tip-side="bottom"
        data-tip-align="end"
        {@attach longPressTip}
      >
        <StructureGlyph structureId={view.structureId} size={18} />
      </span>
      <button
        type="button"
        class="fold-toggle tip"
        data-tip={folded ? 'Show the whole prompt' : 'Fold the prompt'}
        data-tip-side="bottom"
        data-tip-align="end"
        aria-expanded={!folded}
        aria-label={folded ? 'Show the whole prompt' : 'Fold the prompt'}
        data-testid="prompt-fold"
        onclick={toggleFold}
        {@attach longPressTip}
      >
        {#if folded}
          <ChevronDown
            size={18}
            strokeWidth={1.75}
            class={iconClass('action')}
            aria-hidden="true"
          />
        {:else}
          <ChevronUp size={18} strokeWidth={1.75} class={iconClass('action')} aria-hidden="true" />
        {/if}
      </button>
    </span>
  </div>

  {#if !folded}
    {#if view.question}
      <p class="step-question" data-testid="step-question">{view.question}</p>
    {/if}
    {#if view.prompt}
      <p
        class="step-prompt"
        data-whole={watching ? '' : undefined}
        data-testid="step-prompt"
        bind:this={promptEl}
      >
        {view.prompt}
      </p>
    {/if}
    {#if skippedHere !== ''}
      <p class="skipped" data-testid="skipped-note">{skippedHere}</p>
    {/if}

    <!-- "Read all of it" opens the clamped prompt from the row under it, so it costs no row of
         its own and covers no words. -->
    <div class="step-foot" data-crowded={crowded ? 'true' : undefined} bind:this={footEl}>
      {#if clamped}
        <button type="button" class="read-more link text-sm font-semibold" onclick={onMore}>
          Read all of it
        </button>
      {/if}
      {#if watching}
        <p class="text-sm opacity-80" data-testid="watching-note">
          You are watching. The agents write and decide.
        </p>
      {:else if company.length > 0}
        <p class="company" data-testid="my-group">
          <span class="sr-only">With {companyLabel}</span>
          {#each shownCompany as member (member.peer)}
            <span class="company-chip" style:--chip-ink={inkOf(member.peer)} aria-hidden="true">
              <span
                class="ink-dot"
                style:background-color={inkOf(member.peer)}
                data-ink-owner={member.peer}
                aria-hidden="true"
              ></span>
              <span class="company-name">{member.name}</span>
            </span>
          {/each}
          {#if hiddenCompany > 0}
            <span class="company-chip company-more" aria-hidden="true" data-testid="my-group-more">
              +{hiddenCompany}
            </span>
          {/if}
        </p>
      {/if}

      {#if targetProgress !== undefined}
        <p class="target-pips" data-testid="target-pips">
          <span class="pips" aria-hidden="true">
            {#each Array.from({ length: targetProgress.count }, (_, index) => index) as slot (slot)}
              <span class="pip" class:filled={slot < targetProgress.filled}></span>
            {/each}
          </span>
          <span class="target-caption">{targetProgress.caption}</span>
        </p>
      {/if}

      <PromptAnswers target={STEP_TARGET} about={view.stepTitle} />
    </div>
  {/if}
</div>

<style>
  /* The poster (FlowPanels) is the frame: the step card is its unframed, compact head. */
  .prompt-card-step {
    gap: 0.3rem;
    min-width: 0;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    box-shadow: none;
  }

  /* The title line: everything that names the step flows in one wrapping row; the structure
     glyph and the fold stay pinned at its right end. */
  .title-line {
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
    min-width: 0;
  }
  .title-flow {
    display: flex;
    flex: 1 1 auto;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.875rem;
    min-width: 0;
    min-height: 2.25rem;
  }
  /* The glyph never leaves its title for a line of its own. */
  .title-group {
    display: flex;
    flex: 0 1 auto;
    align-items: center;
    gap: 0.45rem;
    min-width: 0;
  }
  .category-mark {
    display: inline-flex;
    flex: none;
    align-items: center;
  }
  .step-title {
    min-width: 0;
    margin: 0;
    font-size: clamp(1.5rem, 1.9vw, 2rem);
    line-height: 1;
    text-wrap: balance;
    overflow-wrap: anywhere;
  }
  /* Programmatic focus after a step change, for someone moving by keyboard (the browser's
     focus-visible heuristic): a ring in the stage's ink. A pointer user sees no box. */
  .step-title:focus {
    outline: none;
  }
  .step-title:focus-visible {
    outline: 2px solid var(--color-base-content);
    outline-offset: 2px;
    border-radius: var(--radius-field);
  }
  .step-meta {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.15rem 0.65rem;
    min-width: 0;
  }
  .round,
  .asker {
    opacity: 0.75;
  }
  /* What comes next takes the rest of the line, right-aligned; squeezed, its name ellipsizes
     and the tooltip carries it whole with the next step's pictograms. */
  .next-up {
    display: flex;
    flex: 1 0 9rem;
    align-items: center;
    justify-content: flex-end;
    gap: 0.3rem;
    min-width: 0;
    margin: 0;
    font-size: 0.875rem;
    white-space: nowrap;
  }
  .next-label {
    flex: none;
    opacity: 0.75;
  }
  .next-title {
    min-width: 0;
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
  }
  .next-up :global(.next-chevron) {
    flex: none;
    opacity: 0.7;
  }
  .head-right {
    display: flex;
    flex: none;
    align-items: center;
    gap: 0.25rem;
  }
  .structure-name {
    margin: 0;
  }
  .glyph {
    display: inline-flex;
    align-items: center;
    flex: none;
  }
  .fold-toggle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: 2.25rem;
    height: 2.25rem;
    border: 0;
    border-radius: 9999px;
    background: transparent;
    color: var(--color-base-content);
    cursor: pointer;
  }
  .fold-toggle:hover {
    background: color-mix(in oklab, var(--color-base-content) 8%, transparent);
  }

  /* The question reads as the card's headline: a long one keeps to one line where the card is
     wide enough. */
  .step-question {
    margin: 0;
    max-width: 100ch;
    font-size: 1.125rem;
    font-weight: 700;
    line-height: 1.28;
    text-wrap: pretty;
    overflow-wrap: anywhere;
  }
  /* Three lines in the column view on a tablet or desktop, two on a phone and a wider board. */
  .step-prompt {
    display: -webkit-box;
    max-width: 70ch;
    margin: 0;
    overflow: hidden;
    font-size: 1rem;
    line-height: 1.4;
    opacity: 0.88;
    text-wrap: pretty;
    overflow-wrap: anywhere;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }
  /* As tall as the answers it sits beside: a full touch target that adds no height. */
  .read-more {
    display: inline-flex;
    flex: none;
    align-items: center;
    min-height: 2.75rem;
    padding: 0;
    margin-right: 0.375rem;
    white-space: nowrap;
    cursor: pointer;
  }
  .skipped {
    margin: 0;
    font-size: 0.875rem;
  }

  /* Who I am with, the target and the one-tap answers share one row; the answers keep the
     right end when the row has room. */
  .step-foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.375rem;
    min-width: 0;
    margin-top: 0.125rem;
  }
  .step-foot > :global(.prompt-answers) {
    margin-left: auto;
  }
  .target-pips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    margin: 0;
    font-size: 0.875rem;
    font-weight: 600;
  }
  .pips {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 0.25rem;
  }
  .pip {
    width: 0.75rem;
    height: 0.75rem;
    border: 1.5px solid var(--color-base-content);
    border-radius: 9999px;
    background: transparent;
  }
  .pip.filled {
    background: var(--color-base-content);
  }
  /* Each chip is an item of the row itself, so the chips pack around "Read all of it" and the
     answers instead of pushing either onto a line of its own. */
  .company {
    display: contents;
  }
  .company-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    padding: 0.125rem 0.625rem 0.125rem 0.25rem;
    border-radius: 9999px;
    background-color: color-mix(in oklab, var(--chip-ink) 28%, transparent);
    font-size: 0.875rem;
    font-weight: 600;
  }
  .ink-dot {
    flex: none;
    width: 1rem;
    height: 1rem;
    border-radius: 9999px;
  }

  /* A wider board: two prompt lines; on a desktop the step's answers are a size smaller, so the
     row is no taller than the title line's controls. */
  @media (min-width: 48rem) {
    :global(.stage:not([data-column])) .step-prompt {
      -webkit-line-clamp: 2;
      line-clamp: 2;
    }
  }
  @media (min-width: 64rem) {
    :global(.stage:not([data-column])) .step-foot :global(.prompt-answer),
    :global(.stage:not([data-column])) .read-more {
      min-height: 2.25rem;
    }
  }
  /* A desktop board tall enough to spare two more lines: the prompt takes the question's measure
     and reads whole. "Read all of it" stays for a prompt longer than that. */
  @media (min-width: 64rem) and (min-height: 43.75rem) {
    :global(.stage:not([data-column])) .step-prompt {
      max-width: 100ch;
      -webkit-line-clamp: 4;
      line-clamp: 4;
    }
  }
  /* A narrow card on a wide screen (beside the facilitator's card) keeps the answers to glyph
     and count; each button still names its answer. On a phone the words sit under the glyphs. */
  @media (min-width: 48rem) {
    @container prompt (max-width: 40rem) {
      .step-foot :global(.prompt-answer-label) {
        display: none;
      }
    }
    .step-foot[data-crowded] :global(.prompt-answer-label) {
      display: none;
    }
  }
  .step-foot[data-crowded] .pips {
    display: none;
  }
  .step-foot[data-crowded] .company-chip {
    gap: 0.25rem;
    padding-right: 0.5rem;
  }

  /* Phone: the title and its controls share the first line, and what follows (round, pictograms,
     what comes next) wraps under both at the card's full width. A tighter type scale keeps the
     board's own composer under the card in view. */
  @media (max-width: 47.99rem) {
    .title-line {
      flex-wrap: wrap;
      row-gap: 0.25rem;
      column-gap: 0.5rem;
    }
    /* Tighter pictograms, so what comes next more often shares their line. */
    .title-line :global(.pictogram-strip) {
      column-gap: 0.5rem;
    }
    .title-flow {
      display: contents;
    }
    .title-group {
      flex: 1 1 calc(100% - 5.5rem);
    }
    /* The 44px controls overhang the title's line by a few pixels rather than setting its
       height. */
    .head-right {
      order: 1;
      margin-block: -0.25rem;
    }
    .step-meta,
    .title-flow > :global(.pictogram-strip),
    .next-up {
      order: 2;
    }
    /* What comes next shares the pictograms' line when its whole name fits there; otherwise it
       takes the next line (a phone has no hover to read a cut name by). */
    .next-up {
      flex: 1 0 auto;
      max-width: 100%;
    }
    .title-tip {
      display: flex;
      min-width: 0;
    }
    .step-title {
      min-width: 0;
      font-size: 1.5rem;
    }
    .step-title-text {
      display: -webkit-box;
      overflow: hidden;
      -webkit-box-orient: vertical;
      line-clamp: 3;
      -webkit-line-clamp: 3;
    }
    .fold-toggle {
      width: 2.75rem;
      height: 2.75rem;
    }
    .step-question {
      font-size: 1rem;
    }
    .step-prompt {
      font-size: 0.875rem;
      line-height: 1.38;
      -webkit-line-clamp: 2;
      line-clamp: 2;
    }
    /* Who I am with is a row of overlapping ink dots, so the answers keep their row; the names
       stay as the row's screen-reader text. */
    .company-chip {
      padding: 0;
      background: transparent;
    }
    .company-chip + .company-chip {
      margin-left: -0.75rem;
    }
    .company-chip .ink-dot {
      width: 1.25rem;
      height: 1.25rem;
      box-shadow: 0 0 0 2px var(--color-base-100);
    }
    .company-name {
      display: none;
    }
    .company-chip.company-more {
      margin-left: 0.25rem;
      font-size: 0.8125rem;
    }
  }
  .company-chip.company-more {
    background-color: color-mix(in oklab, var(--color-base-content) 10%, transparent);
    padding: 0.125rem 0.5rem;
  }
  :global(.stage[data-column]) .fold-toggle {
    width: 2.75rem;
    height: 2.75rem;
  }
  :global(.stage[data-column]) .title-flow {
    min-height: 2.75rem;
  }

  /* A landscape phone is too short to stack: the card collapses to its title line. */
  @media (max-width: 47.99rem) and (max-height: 500px) {
    .title-line {
      flex-wrap: nowrap;
      align-items: center;
    }
    .title-group {
      flex: 1 1 6rem;
      min-height: 0;
    }
    .step-title {
      overflow: hidden;
      font-size: 1.125rem;
      line-height: 1.2;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
    .head-right,
    .step-meta,
    .next-up,
    .step-question,
    .step-prompt,
    .skipped,
    .step-foot {
      display: none;
    }
    .prompt-card-step :global(.pictogram-strip) {
      flex: none;
      flex-wrap: nowrap;
      gap: 0.125rem 0.5rem;
    }
    .prompt-card-step :global(.pictogram-caption) {
      font-size: 0.75rem;
    }
  }

  /* Someone who only watches has no composer to keep in view: they read the whole prompt. */
  :global(.stage) .step-prompt[data-whole][data-whole] {
    -webkit-line-clamp: none;
    line-clamp: none;
  }
</style>
