<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
  import { isCustomStructureId } from '@libcon/structures';

  import StructureGlyph from '#lib/StructureGlyph.svelte';
  import { colorIndexOf, NOTE_COLORS } from '#lib/surfaces/board';
  import { skipNotice } from '#lib/room/skip-notice';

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
   * The words of a running step, anchored low beside the board on a wide screen and as a
   * compact strip at the top of a phone: who I am with, the step's name, the round, the
   * prompt, and "Read all of it". The facilitator's collapsed controls and the step's own
   * composer are docked by the stage, tied to the step they serve. A facilitator also sees
   * the line to say, the step's advice, and what comes next here.
   *
   * Where the step sits in the string is the top line's job; the same facts are kept here as
   * text for screen readers only, so the screen never says them twice.
   */
  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    /** Opens the Instructions sheet (the full prompt, the structure, the attribution). */
    readonly onMore: () => void;
    /** Present only for a facilitator: the words to say, the note, and what comes next. */
    readonly guide?: FacilitatorGuide;
  }

  let { view, ownPeerId, onMore, guide }: Props = $props();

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
</script>

<div class="step-anchor-body">
  <p class="sr-only" data-testid="flow-step">
    <span data-testid="flow-structure">{view.structureTitle}</span>, structure
    <span data-testid="structure-index">{view.structureIndex + 1}</span> of
    <span data-testid="structure-count">{view.structureCount}</span>, step
    <span data-testid="step-index">{view.stepIndex + 1}</span> of
    <span data-testid="step-count">{view.stepCount}</span>
  </p>

  {#if company.length > 0}
    <p class="company flex flex-wrap items-center gap-1.5" data-testid="my-group">
      <span class="sr-only">With {companyLabel}</span>
      {#each company as member (member.peer)}
        <span
          class="inline-flex items-center gap-1.5 rounded-full py-0.5 pr-2.5 pl-1 text-sm font-semibold"
          style:background-color="color-mix(in oklab, {inkOf(member.peer)} 28%, transparent)"
          aria-hidden="true"
        >
          <span
            class="size-4 rounded-full"
            style:background-color={inkOf(member.peer)}
            data-ink-owner={member.peer}
            aria-hidden="true"
          ></span>
          {member.name}
        </span>
      {/each}
    </p>
  {/if}

  <div class="step-words">
    <div class="title-block">
      <h1 class="step-title font-display" data-testid="step-title" tabindex="-1">
        {view.stepTitle}
      </h1>
      {#if askerName !== ''}
        <p class="asker label-caps opacity-75" data-testid="asker">{askerName} asks this time</p>
      {/if}
      {#if isCustomStructureId(view.structureId)}
        <span class="badge badge-outline badge-sm self-start" data-testid="room-custom-structure">
          Custom
        </span>
      {/if}
      {#if view.rounds > 1}
        <p class="round label-caps opacity-75" data-testid="round">
          round {view.round} of {view.rounds}
        </p>
      {/if}
    </div>

    <p class="structure-name label-caps" aria-hidden="true">
      <StructureGlyph structureId={view.structureId} size={14} />
      <span>{view.structureTitle}</span>
    </p>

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
  </div>

  {#if guide && view.canFacilitate}
    <div class="facilitator-guide" data-testid="facilitator-guide">
      {#if guide.say || guide.note}
        <div class="guide-now" data-testid="facilitator-now">
          <p class="label-caps guide-label">For the facilitator</p>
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
    </div>
  {/if}
</div>

<style>
  .step-anchor-body {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
    padding: 0.5rem 1rem 0.625rem;
  }
  .step-words {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
  }
  .title-block {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
    min-width: 0;
  }
  .step-title {
    margin: 0;
    font-size: 1.5rem;
    line-height: 0.92;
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
  .round {
    margin: 0;
  }
  .structure-name {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    min-width: 0;
    margin: 0;
    opacity: 0.75;
  }
  .structure-name span {
    overflow: hidden;
    min-width: 0;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .prompt-block {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.25rem;
    min-width: 0;
  }
  .step-question {
    display: -webkit-box;
    margin: 0;
    max-width: 44ch;
    overflow: hidden;
    font-size: 1.0625rem;
    font-weight: 600;
    line-height: 1.3;
    text-wrap: pretty;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }
  .step-prompt {
    display: -webkit-box;
    margin: 0;
    max-width: 44ch;
    overflow: hidden;
    font-size: 0.9375rem;
    line-height: 1.35;
    opacity: 0.86;
    text-wrap: pretty;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  .read-more {
    padding: 0;
  }
  .skipped {
    margin: 0;
    font-size: 0.875rem;
  }
  .facilitator-guide {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
    min-width: 0;
    font-size: 0.875rem;
    line-height: 1.4;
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
    max-width: 44ch;
    font-weight: 700;
    font-style: italic;
    text-wrap: pretty;
  }
  .guide-note,
  .guide-next-promise {
    margin: 0;
    max-width: 44ch;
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

  @media (min-width: 48rem) {
    .step-anchor-body {
      gap: 1.25rem;
      padding: 1.5rem 1.75rem 1.75rem;
    }
    .step-words {
      gap: 1.25rem;
    }
    .title-block {
      gap: 0.75rem;
    }
    .step-title {
      font-size: clamp(2.5rem, 4.2vw, 4rem);
    }
    .prompt-block {
      gap: 0.35rem;
    }
    .step-question {
      display: block;
      max-width: 44ch;
      overflow: visible;
      font-size: clamp(1.2rem, 1.55vw, 1.65rem);
      line-height: 1.3;
      -webkit-line-clamp: unset;
      line-clamp: unset;
    }
    .step-prompt {
      display: block;
      max-width: 44ch;
      overflow: visible;
      font-size: clamp(0.95rem, 1.05vw, 1.125rem);
      line-height: 1.4;
      -webkit-line-clamp: unset;
      line-clamp: unset;
    }
    .read-more {
      display: none;
    }
  }

  /* A short narrow screen (including a landscape phone) collapses the compact anchor to one
   * line so the board stays usable. */
  @media (max-width: 47.99rem) and (max-height: 500px) {
    .step-anchor-body {
      flex-direction: row;
      align-items: center;
      gap: 0.25rem;
      padding: 0.35rem 1rem;
    }
    .company {
      display: none;
    }
    .step-words {
      flex: 1 1 auto;
      flex-direction: row;
      align-items: baseline;
      gap: 0.5rem;
      overflow: hidden;
    }
    .title-block {
      flex: 0 0 auto;
      max-width: 32%;
      min-width: 0;
    }
    .step-title {
      overflow: hidden;
      font-size: 1.125rem;
      line-height: 1.2;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
    .structure-name,
    .round,
    .read-more,
    .skipped,
    .facilitator-guide {
      display: none;
    }
    .prompt-block {
      flex: 1 1 0;
      flex-direction: row;
      align-items: baseline;
      gap: 0.35rem;
      min-width: 0;
    }
    .step-question {
      display: block;
      flex: 0 1 auto;
      max-width: 45%;
      overflow: hidden;
      font-size: 0.875rem;
      line-height: 1.2;
      font-weight: 600;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
    .step-prompt {
      display: block;
      flex: 1 1 0;
      font-size: 0.8125rem;
      line-height: 1.2;
      min-width: 0;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
  }
</style>
