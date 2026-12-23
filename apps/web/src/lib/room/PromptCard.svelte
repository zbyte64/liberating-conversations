<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
  import { isCustomStructureId } from '@libcon/structures';
  import { ChevronDown, ChevronUp } from '@lucide/svelte';

  import CategoryGlyph from '#lib/CategoryGlyph.svelte';
  import PictogramStrip from '#lib/PictogramStrip.svelte';
  import PromptAnswers from '#lib/PromptAnswers.svelte';
  import { categoryOf } from '#lib/categories';
  import { pictogramsOf, pictogramsOfPlanStep, type PictogramPlanStep } from '#lib/pictograms';
  import { STEP_TARGET } from '#lib/prompt-answers';
  import { skipNotice } from '#lib/room/skip-notice';
  import StructureGlyph from '#lib/StructureGlyph.svelte';
  import { colorIndexOf, NOTE_COLORS } from '#lib/surfaces/board';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';

  /** The next step or structure the room moves to, with the facts its pictograms read. */
  interface NextUp {
    readonly kind: 'step' | 'structure';
    readonly title: string;
    readonly structureId: string;
    readonly planStep?: PictogramPlanStep | undefined;
  }

  /**
   * The words of a running step on the board: the prompt card. One card carries the structure's
   * category and glyph, the step title, the round and asker, the step's pictograms, the question
   * and prompt, the target with its progress pips, who I am with, the one-tap answers, and what
   * comes next. A fold control keeps it to its head, title and pictograms, remembered per device.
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
  }

  let { view, ownPeerId, onMore, planStep, next }: Props = $props();

  const FOLD_KEY = 'libcon.promptFolded';

  function loadFolded(): boolean {
    try {
      return globalThis.localStorage?.getItem(FOLD_KEY) === '1';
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
      if (folded) globalThis.localStorage?.setItem(FOLD_KEY, '1');
      else globalThis.localStorage?.removeItem(FOLD_KEY);
    } catch {
      // Storage can be unavailable: the fold still holds for this visit.
    }
  }

  const category = $derived(categoryOf(view.structureId));
  const pictograms = $derived(pictogramsOf(view, planStep));
  const nextPictograms = $derived(
    next?.planStep !== undefined ? pictogramsOfPlanStep(next.planStep) : [],
  );

  /** The people this person is with, themselves excluded, each with their ink. */
  const company = $derived(
    view.myGroup
      ? view.myGroup.members
          .map((peer, index) => ({ peer, name: view.myGroup?.names[index] ?? '' }))
          .filter((member) => member.peer !== ownPeerId)
      : [],
  );

  /** "Ben", "Ben and Ana", "Ben, Ana and Kim": plain words for the screen reader. */
  const companyLabel = $derived.by(() => {
    const names = company.map((member) => member.name.trim()).filter((name) => name !== '');
    if (names.length === 0) return '';
    if (names.length === 1) return names[0] ?? '';
    if (names.length === 2) return `${names[0]} and ${names[1]}`;
    return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  });

  const inkOf = (peer: string): string =>
    NOTE_COLORS[colorIndexOf(peer, view.roster)] ?? NOTE_COLORS[0];

  /** The steps the room went past to land on this one. */
  const skippedHere = $derived(view.skippedSteps.filter((skip) => skip.landedOn === view.stepId));

  /** "Ada asks this time", when askers rotate (ADR 0048). */
  const askerName = $derived.by(() => {
    const peer = view.cadence?.asker ?? null;
    if (peer === null) return '';
    return view.roster.find((member) => member.peer === peer)?.name ?? '';
  });

  interface TargetProgress {
    readonly done: number;
    readonly total: number;
    readonly noun: string;
    readonly verb: string;
  }

  /** The target the step asks for: dots to place, or a notes cap, when one is declared. */
  const targetProgress = $derived.by<TargetProgress | undefined>(() => {
    const vote = view.artifacts.find((artifact) => artifact.kind === 'votes');
    if (vote?.jar !== undefined && vote.jar > 0) {
      const budget = vote.jar;
      return {
        done: Math.min(budget, view.myDots.length),
        total: budget,
        noun: budget === 1 ? 'dot' : 'dots',
        verb: 'placed',
      };
    }
    const notes = view.artifacts.find(
      (artifact) =>
        artifact.kind === 'notes' &&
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
        return {
          done: Math.min(total, done),
          total,
          noun: total === 1 ? 'note' : 'notes',
          verb: 'placed',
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
        return {
          done: Math.min(slots.length, filled),
          total: slots.length,
          noun: slots.length === 1 ? 'note' : 'notes',
          verb: 'placed',
        };
      }
    }
    return undefined;
  });

  /** Pips stay legible when a cap is large: at most 20 circles, always showing the numeral. */
  const pips = $derived.by(() => {
    const progress = targetProgress;
    if (progress === undefined) return { count: 0, filled: 0 };
    const count = Math.min(progress.total, 20);
    const filled =
      progress.total <= count
        ? progress.done
        : Math.round((progress.done / progress.total) * count);
    return { count, filled };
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
    <span data-testid="structure-count">{view.structureCount}</span>, step
    <span data-testid="step-index">{view.stepIndex + 1}</span> of
    <span data-testid="step-count">{view.stepCount}</span>
  </p>

  <div class="prompt-card-head step-head">
    <span class="category-label">
      <CategoryGlyph id={category.id} size={14} />
      {category.name}
    </span>
    <span class="head-right">
      <span class="structure-name label-caps" data-testid="structure-name">
        <StructureGlyph structureId={view.structureId} size={14} />
        <span>{view.structureTitle}</span>
      </span>
      <button
        type="button"
        class="fold-toggle"
        aria-expanded={!folded}
        aria-label={folded ? 'Show the whole prompt' : 'Fold the prompt'}
        data-testid="prompt-fold"
        onclick={toggleFold}
      >
        {#if folded}
          <ChevronDown size={18} strokeWidth={1.75} aria-hidden="true" />
        {:else}
          <ChevronUp size={18} strokeWidth={1.75} aria-hidden="true" />
        {/if}
      </button>
    </span>
  </div>

  <!-- On a wide board the card is a banner: the lead (title, pictograms, what comes next) at the
       left, the words and answers at the right, so the card costs width rather than the board's
       height. Narrow, the two stack. -->
  <div class="step-grid">
    <div class="step-lead">
      <h1 class="step-title font-display" data-testid="step-title" tabindex="-1">
        {view.stepTitle}
      </h1>

      {#if !folded}
        <div class="step-meta">
          {#if view.rounds > 1}
            <p class="round label-caps" data-testid="round">round {view.round} of {view.rounds}</p>
          {/if}
          {#if askerName !== ''}
            <p class="asker label-caps" data-testid="asker">{askerName} asks this time</p>
          {/if}
          {#if isCustomStructureId(view.structureId)}
            <span class="badge badge-outline badge-sm" data-testid="room-custom-structure">
              Custom
            </span>
          {/if}
        </div>
      {/if}

      <PictogramStrip {pictograms} label="What this step asks" />

      {#if !folded && next !== undefined}
        <div class="next-up" data-testid="next-up">
          <span class="next-label label-caps">Next:</span>
          <span class="next-title">
            {#if next.kind === 'structure'}
              <StructureGlyph structureId={next.structureId} size={14} />
            {/if}
            <span>{next.title}</span>
          </span>
          {#if nextPictograms.length > 0}
            <PictogramStrip pictograms={nextPictograms} size="sm" label="Next step" />
          {/if}
        </div>
      {/if}
    </div>

    {#if !folded}
      <div class="step-body">
        <div class="prompt-block">
          {#if view.question}
            <p class="step-question" data-testid="step-question">{view.question}</p>
          {/if}
          {#if view.prompt}
            <p class="step-prompt" data-testid="step-prompt">{view.prompt}</p>
          {/if}
          <button type="button" class="read-more link text-sm font-semibold" onclick={onMore}>
            Read all of it
          </button>
          {#if skippedHere.length > 0}
            <p class="skipped" data-testid="skipped-note">{skipNotice('Skipped', skippedHere)}</p>
          {/if}
        </div>

        {#if targetProgress !== undefined}
          <p class="target-pips" data-testid="target-pips">
            <span class="pips" aria-hidden="true">
              {#each Array.from({ length: pips.count }, (_, index) => index) as slot (slot)}
                <span class="pip" class:filled={slot < pips.filled}></span>
              {/each}
            </span>
            <span class="target-caption">
              {targetProgress.done} of {targetProgress.total}
              {targetProgress.noun}
              {targetProgress.verb}
            </span>
          </p>
        {/if}

        {#if company.length > 0}
          <p class="company" data-testid="my-group">
            <span class="sr-only">With {companyLabel}</span>
            {#each company as member (member.peer)}
              <span
                class="company-chip"
                style:background-color="color-mix(in oklab, {inkOf(member.peer)} 28%, transparent)"
                aria-hidden="true"
              >
                <span
                  class="ink-dot"
                  style:background-color={inkOf(member.peer)}
                  data-ink-owner={member.peer}
                  aria-hidden="true"
                ></span>
                {member.name}
              </span>
            {/each}
          </p>
        {/if}

        <PromptAnswers target={STEP_TARGET} about={view.stepTitle} />
      </div>
    {/if}
  </div>
</div>

<style>
  .prompt-card-step {
    gap: 0.625rem;
    min-width: 0;
    padding: 1rem 1.25rem 1.1rem;
    border-width: 3px;
  }
  .step-head {
    align-items: center;
    justify-content: flex-start;
    gap: 0.5rem;
  }
  .category-label {
    flex: none;
  }
  .head-right {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    margin-left: auto;
    min-width: 0;
  }
  .structure-name {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    min-width: 0;
    margin: 0;
    opacity: 0.8;
  }
  .structure-name span {
    overflow: hidden;
    min-width: 0;
    text-overflow: ellipsis;
    white-space: nowrap;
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
  .step-title {
    margin: 0;
    font-size: clamp(1.75rem, 3vw, 2.5rem);
    line-height: 0.95;
    text-wrap: balance;
  }
  /* Programmatic focus after a step change, for someone moving by keyboard (the browser's
     focus-visible heuristic): a ring in the stage's ink. A pointer user sees no box. */
  .step-title:focus {
    outline: none;
  }
  .step-title:focus-visible {
    outline: 2px solid var(--color-base-content);
    outline-offset: 2px;
    border-radius: 0.25rem;
  }
  .step-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.75rem;
    min-width: 0;
  }
  .round,
  .asker {
    margin: 0;
    opacity: 0.75;
  }
  .step-grid {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
  }
  /* Narrow, the lead dissolves into the card's one column so the reading order is title,
     pictograms, the words and answers, and only then what comes next. */
  .step-lead {
    display: contents;
  }
  .step-lead .next-up {
    order: 2;
  }
  .step-body {
    order: 1;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
  }
  /* A wide board (the stage's prompt strip is the container): lead left, words right. The prompt
     is clamped to four lines here; "Read all of it" opens the rest. */
  @container prompt (min-width: 50rem) {
    .step-grid {
      display: grid;
      grid-template-columns: minmax(15rem, 21rem) minmax(0, 1fr);
      column-gap: 2rem;
      align-items: start;
    }
    .step-lead {
      display: flex;
      flex-direction: column;
      gap: 0.625rem;
      min-width: 0;
    }
    .step-lead .next-up {
      order: 0;
      margin-top: 0.25rem;
    }
    .step-body {
      order: 0;
    }
    .step-prompt {
      display: -webkit-box;
      overflow: hidden;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 4;
      line-clamp: 4;
    }
    .read-more {
      display: inline-flex;
    }
  }
  .prompt-block {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.35rem;
    min-width: 0;
  }
  .step-question {
    margin: 0;
    max-width: 58ch;
    font-size: clamp(1.125rem, 1.6vw, 1.35rem);
    font-weight: 700;
    line-height: 1.3;
    text-wrap: pretty;
  }
  .step-prompt {
    margin: 0;
    max-width: 58ch;
    font-size: clamp(1rem, 1.15vw, 1.125rem);
    line-height: 1.45;
    opacity: 0.88;
    text-wrap: pretty;
  }
  .read-more {
    display: none;
    align-items: center;
    min-height: 2rem;
    padding: 0;
    cursor: pointer;
  }
  .skipped {
    margin: 0;
    font-size: 0.875rem;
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
  .company {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.375rem;
    margin: 0;
  }
  .company-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    padding: 0.125rem 0.625rem 0.125rem 0.25rem;
    border-radius: 9999px;
    font-size: 0.875rem;
    font-weight: 600;
  }
  .ink-dot {
    flex: none;
    width: 1rem;
    height: 1rem;
    border-radius: 9999px;
  }
  .next-up {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.75rem;
    min-width: 0;
    padding-top: 0.625rem;
    border-top: 1px solid color-mix(in oklab, var(--color-base-content) 14%, transparent);
    font-size: 0.875rem;
  }
  .next-label {
    opacity: 0.75;
  }
  .next-title {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    min-width: 0;
    font-weight: 600;
  }

  /* Phone and column view: the card is the compact first item at the top of the step, in a
     tighter rhythm, so the board's own composer under the card stays in view. */
  @media (max-width: 47.99rem) {
    .prompt-card-step {
      gap: 0.4rem;
      padding: 0.7rem 0.9rem 0.75rem;
    }
    .step-grid,
    .step-body {
      gap: 0.5rem;
    }
    .next-up {
      padding-top: 0.45rem;
    }
    .step-title {
      font-size: 1.55rem;
    }
    .fold-toggle {
      width: 2.75rem;
      height: 2.75rem;
    }
    .step-question {
      display: -webkit-box;
      overflow: hidden;
      font-size: 1rem;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      line-clamp: 2;
    }
    .step-prompt {
      display: -webkit-box;
      overflow: hidden;
      font-size: 0.9rem;
      line-height: 1.38;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 3;
      line-clamp: 3;
    }
    .read-more {
      display: inline-flex;
      min-height: 1.75rem;
    }
  }

  :global(.stage[data-column]) .prompt-card-step {
    gap: 0.45rem;
    padding: 0.75rem 0.9rem 0.85rem;
  }
  :global(.stage[data-column]) .fold-toggle {
    width: 2.75rem;
    height: 2.75rem;
  }
  :global(.stage[data-column]) .step-question {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  :global(.stage[data-column]) .step-prompt {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }
  :global(.stage[data-column]) .read-more {
    display: inline-flex;
  }

  /* A landscape phone is too short to stack: the card collapses to its one-row folded form. */
  @media (max-width: 47.99rem) and (max-height: 500px) {
    .prompt-card-step {
      flex-direction: row;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 0.75rem;
      overflow: hidden;
      padding: 0.35rem 0.75rem;
      border-width: 2px;
    }
    .step-head {
      flex: 0 1 auto;
      gap: 0.5rem;
    }
    .head-right,
    .structure-name,
    .fold-toggle,
    .step-body {
      display: none;
    }
    .step-title {
      flex: 1 1 6rem;
      min-width: 0;
      margin: 0;
      overflow: hidden;
      font-size: 1.125rem;
      line-height: 1.2;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
    .prompt-card-step :global(.pictogram-strip) {
      flex: none;
      gap: 0.125rem 0.5rem;
    }
    .prompt-card-step :global(.pictogram) {
      flex-direction: row;
      gap: 0.25rem;
      max-width: none;
    }
    .prompt-card-step :global(.pictogram-icon) {
      width: 1rem;
      height: 1rem;
    }
    .prompt-card-step :global(.pictogram-caption) {
      font-size: 0.5625rem;
    }
  }
</style>
