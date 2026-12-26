<script lang="ts">
  // One score or survey artifact (ADR 0042): score cards on named criteria, or answer fixed
  // questions. Before the reveal, each person sets their own levels; after it, the board shows
  // the spread per criterion first and the derived total only as a sort key. An anonymous
  // survey shows names never, only totals; only the host's device and its standby hold the
  // raw answers.
  import type { ArtifactView, ScoreView, SealedView } from '@libcon/agent-peer';
  import {
    anonymousSurveyHiddenLine,
    build,
    formatSpread,
    scoreLevels,
    scoreValueLabel,
    type ScoreValue,
  } from '@libcon/engine';
  import { iconClass } from '#lib/icon-roles';
  import { getRoomActions } from '#lib/room-actions';

  import { sealedSentence } from '#lib/surfaces/sealed';
  import { longPressTip } from '#lib/ui/tip';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { inkOfCard, tiltOf, type InkMember } from './board';
  import { criterionAnchors, criterionGlyph, CRITERION_ROLE } from './score-criteria';

  interface Props {
    readonly score: ScoreView;
    readonly sealed?: SealedView;
    /** The structure whose category colours the panel's prompt card. */
    readonly structureId?: string;
    /** Explicit score handler (the guest page); the room's components use the context. */
    readonly onScore?: (
      artifactId: string,
      target: {
        readonly noteId?: string;
        readonly criterion?: string;
        readonly question?: string;
        readonly value: ScoreValue;
      },
    ) => void;
    /** A read-only surface (a review step) shows the spread without answer controls. */
    readonly readOnly?: boolean;
    /** The room's replicated roster, so each option carries its author's ink. */
    readonly roster?: readonly InkMember[];
    /** The step's artifacts, for a card's chosen ink when it has one. */
    readonly artifacts?: readonly ArtifactView[];
  }

  let {
    score,
    sealed,
    structureId = 'score-board',
    onScore,
    readOnly = false,
    roster = [],
    artifacts = [],
  }: Props = $props();

  const actions = getRoomActions();

  function submitScore(
    artifactId: string,
    target: {
      readonly noteId?: string;
      readonly criterion?: string;
      readonly question?: string;
      readonly value: ScoreValue;
    },
  ): void {
    if (onScore !== undefined) {
      onScore(artifactId, target);
      return;
    }
    actions?.dispatch(build.score({ artifactId, ...target }));
  }

  /** The ink of one scoring card: its author's (or chosen) ink, like the note it came from. */
  function inkFor(item: ScoreView['items'][number]): string {
    const card = artifacts.find(
      (artifact) =>
        artifact.kind === 'notes' &&
        artifact.noteId === item.key &&
        (item.owner === undefined || artifact.owner === item.owner),
    );
    return inkOfCard(card ?? { owner: item.owner ?? '' }, roster);
  }

  /** A glyph paired with every RAG word, so the level never relies on colour alone. */
  function levelGlyph(value: ScoreValue): string {
    if (typeof value === 'number') return '';
    return value === 'red' ? '▼' : value === 'amber' ? '◆' : '▲';
  }

  function levelText(value: ScoreValue): string {
    const word = scoreValueLabel(value);
    const glyph = levelGlyph(value);
    return glyph === '' ? word : `${glyph} ${word}`;
  }

  const levels = $derived(scoreLevels(score.scale));
  const anonymous = $derived(score.anonymous);
  // An anonymous survey reads as totals only once revealed; a read-only review shows none.
  const showInputs = $derived(!readOnly && (!score.revealed || !anonymous));
  const showSpreads = $derived(score.revealed);
  /** The id of a criterion's legend entry, which every row scoring it is described by. */
  const legendId = (criterionId: string): string =>
    `score-legend-${score.artifactId}-${criterionId}`;
</script>

<!-- A criterion's glyph on a card row: the legend wrote its name once, so here the glyph stands
     alone with the name as its tip. -->
{#snippet criterionMark(criterion: { readonly id: string; readonly label: string })}
  {@const Glyph = criterionGlyph(criterion)}
  <span
    class="score-criterion-glyph tip {iconClass(CRITERION_ROLE)}"
    data-tip={criterion.label}
    aria-label={criterion.label}
    role="img"
    {@attach longPressTip}
  >
    <Glyph size={18} strokeWidth={1.75} aria-hidden="true" />
  </span>
{/snippet}

<section
  class="score-panel prompt-stack flex min-w-0 flex-col gap-3"
  aria-labelledby={`zone-prompt-${score.artifactId}`}
  data-testid="score-panel"
  data-artifact={score.artifactId}
  data-form={score.form}
>
  <ZonePrompt
    {structureId}
    groupId={score.artifactId}
    label={score.label}
    count={score.items.length}
    noun={score.form === 'questions' ? 'question' : 'option'}
  />
  {#if anonymous}
    <p class="text-xs leading-snug opacity-80" data-testid="score-anonymous">
      Anonymous — names are never shown, only totals. Only the host's device and its standby hold
      the raw answers.
    </p>
  {/if}
  {#if score.scale === 'rag'}
    <p class="text-xs text-base-content/70" data-testid="score-rag-legend">
      Outcomes use three named levels: ▼ Red, ◆ Amber, ▲ Green.
    </p>
  {/if}

  {#if !score.revealed && sealed !== undefined}
    <p class="text-sm opacity-75" role="status" data-testid="score-sealed">
      {sealedSentence(sealed)}
    </p>
  {/if}

  {#if score.form === 'cards' && score.criteria.length > 0 && (showInputs || showSpreads)}
    <!-- Each criterion's name and anchors, written once for every card below. -->
    <ul class="score-legend" data-testid="score-legend">
      {#each score.criteria as criterion (criterion.id)}
        {@const Glyph = criterionGlyph(criterion)}
        {@const anchors = criterionAnchors(criterion)}
        <li class="score-legend-item" id={legendId(criterion.id)} data-criterion={criterion.id}>
          <Glyph
            size={18}
            strokeWidth={1.75}
            class="score-legend-glyph {iconClass(CRITERION_ROLE)}"
            aria-hidden="true"
          />
          <span class="font-semibold">{criterion.label}</span>
          {#if anchors !== ''}
            <span class="score-anchors">{anchors}</span>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#if showInputs}
    {#if score.form === 'cards'}
      <ul class="score-cards" data-testid="score-cards">
        {#each score.items as item (item.key)}
          {@const symbols = symbolsOf(item.text)}
          <li class="note-unit" data-testid="score-card" data-note={item.key}>
            <article
              class="note-face panel-note"
              data-note-id={item.key}
              style:background={inkFor(item)}
              style:--tilt="{tiltOf(item.key)}deg"
            >
              <p class="note-text" data-testid="score-card-text">
                {#if symbols}
                  <span class="note-symbol" aria-hidden="true">{symbols.join(' ')}</span>
                  <span class="sr-only">{item.text}</span>
                {:else}
                  {item.text}
                {/if}
              </p>
              <footer class="note-foot">
                <span class="note-author">
                  {item.ownerName ?? ''}
                </span>
              </footer>
            </article>
            <div class="note-strip">
              {#each score.criteria as criterion (criterion.id)}
                <div
                  class="score-criterion"
                  role="group"
                  aria-label={`${item.text}: ${criterion.label}`}
                  aria-describedby={legendId(criterion.id)}
                  data-testid="score-criterion"
                  data-criterion={criterion.id}
                >
                  {@render criterionMark(criterion)}
                  <div class="score-levels" data-participate>
                    {#each levels as level (String(level))}
                      <button
                        type="button"
                        class="score-level"
                        class:score-level-num={typeof level === 'number'}
                        class:btn-primary={item.mine[criterion.id] === level}
                        class:active={item.mine[criterion.id] === level}
                        aria-pressed={item.mine[criterion.id] === level}
                        aria-label={`${criterion.label}: ${levelText(level)}`}
                        data-testid="score-level"
                        data-level={String(level)}
                        onclick={() =>
                          submitScore(score.artifactId, {
                            noteId: item.key,
                            criterion: criterion.id,
                            value: level,
                          })}
                      >
                        {levelText(level)}
                      </button>
                    {/each}
                  </div>
                </div>
              {/each}
            </div>
          </li>
        {/each}
      </ul>
    {:else}
      <ol class="flex min-w-0 flex-col gap-3" data-testid="score-questions">
        {#each score.items as item, index (item.key)}
          <li
            class="flex min-w-0 flex-col gap-1.5"
            data-testid="score-question"
            data-question={item.key}
          >
            <div class="prompt-stack score-criterion" role="group" aria-label={item.text}>
              <ZonePrompt
                {structureId}
                groupId={`${score.artifactId}:${item.key}`}
                label={`Question ${index + 1}`}
                prompt={item.text}
                level={3}
              />
              <div class="score-levels" data-participate>
                {#each levels as level (String(level))}
                  <button
                    type="button"
                    class="score-level"
                    class:score-level-num={typeof level === 'number'}
                    class:btn-primary={item.mine[item.key] === level}
                    class:active={item.mine[item.key] === level}
                    aria-pressed={item.mine[item.key] === level}
                    aria-label={levelText(level)}
                    data-testid="score-level"
                    data-level={String(level)}
                    onclick={() =>
                      submitScore(score.artifactId, { question: item.key, value: level })}
                  >
                    {levelText(level)}
                  </button>
                {/each}
              </div>
            </div>
          </li>
        {/each}
      </ol>
    {/if}
  {/if}

  {#if showSpreads}
    {#if score.form === 'cards'}
      <ol class="score-cards" data-testid="score-spreads">
        {#each score.items as item (item.key)}
          {@const spreadSymbols = symbolsOf(item.text)}
          <li
            class="note-unit"
            data-testid="score-spread-card"
            data-note={item.key}
            data-rank={item.rank}
          >
            <article
              class="note-face panel-note"
              data-note-id={item.key}
              style:background={inkFor(item)}
              style:--tilt="{tiltOf(item.key)}deg"
            >
              <p class="note-text" data-testid="score-card-text">
                {#if spreadSymbols}
                  <span class="note-symbol" aria-hidden="true">{spreadSymbols.join(' ')}</span>
                  <span class="sr-only">{item.text}</span>
                {:else}
                  {item.text}
                {/if}
              </p>
              <footer class="note-foot">
                <span class="note-author">
                  {item.ownerName ?? ''}
                </span>
              </footer>
            </article>
            <div class="note-strip">
              <ul class="score-spread-criteria" data-testid="score-spread-criteria">
                {#each item.spreads as spread (spread.id)}
                  <li class="score-spread" data-testid="score-spread" data-criterion={spread.id}>
                    {@render criterionMark(spread)}
                    <span class="tabular">
                      {spread.count === 0 ? 'No scores yet' : formatSpread(score.scale, spread)}
                    </span>
                  </li>
                {/each}
              </ul>
              {#if item.total !== undefined}
                <p class="text-xs text-base-content/70" data-testid="score-total">
                  Total (sort key only): <strong class="tabular">{item.total}</strong>
                </p>
              {/if}
            </div>
          </li>
        {/each}
      </ol>
    {:else}
      <ol class="flex min-w-0 flex-col gap-3" data-testid="score-spreads">
        {#each score.items as item, index (item.key)}
          <li
            class="flex min-w-0 flex-col gap-1"
            data-testid="score-question-spread"
            data-question={item.key}
          >
            <p class="text-base font-semibold">
              <span class="text-base-content/70">{index + 1}.</span>
              {item.text}
            </p>
            {#each item.spreads as spread (spread.id)}
              <p
                class="text-sm opacity-85"
                data-testid="score-spread"
                data-suppressed={spread.suppressed === true}
              >
                {#if spread.suppressed === true}
                  {anonymousSurveyHiddenLine()}
                {:else if spread.count === 0}
                  No answers yet
                {:else}
                  {formatSpread(score.scale, spread)}
                {/if}
              </p>
            {/each}
          </li>
        {/each}
      </ol>
    {/if}
  {/if}
</section>

<style>
  /* The criteria legend: each criterion's glyph, name and anchors on one line where it fits. */
  .score-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1.25rem;
    min-width: 0;
    font-size: 0.875rem;
    line-height: 1.3;
  }
  .score-legend-item {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.4rem;
    min-width: 0;
  }
  .score-legend-item :global(.score-legend-glyph) {
    flex: none;
  }
  .score-anchors {
    color: color-mix(in oklab, var(--color-base-content) 72%, transparent);
  }
  /* Score cards share the note grid (NoteBoard): one post-it width per track, as many tracks
     as the width holds, rows as tall as their tallest card. */
  .score-cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, min(100%, var(--note-w)));
    grid-auto-rows: max-content;
    align-items: start;
    gap: clamp(0.75rem, 1.6cqi, 1.25rem);
    min-width: 0;
  }
  /* The column view: one centred column of column-width cards and trays. */
  :global([data-column]) .score-cards {
    grid-template-columns: min(100%, var(--note-col-w));
    justify-content: center;
  }
  :global([data-column]) .score-cards :is(.note-unit, .panel-note, .note-strip) {
    width: min(100%, var(--note-col-w));
  }
  /* One criterion per row: its glyph, then its levels. */
  .score-criterion {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    min-width: 0;
  }
  .score-criterion-glyph {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
  }
  .score-spread-criteria {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    width: 100%;
    min-width: 0;
    font-size: 0.875rem;
  }
  .score-spread {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }
  .score-levels {
    display: flex;
    flex: 1 1 auto;
    flex-wrap: wrap;
    gap: 0.375rem;
    min-width: 0;
  }
  .score-level {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    gap: 0.3rem;
    min-width: 2.75rem;
    min-height: 2.75rem;
    padding: 0 0.4rem;
    border: 1.5px solid var(--color-base-content);
    border-radius: 0.625rem;
    background: var(--color-base-100);
    color: var(--color-base-content);
    font-size: 0.875rem;
    font-weight: 600;
    cursor: pointer;
  }
  /* A numeric scale shares one row: the buttons share the tray's width evenly (never below
     32px wide; always 44px tall), so 1–5 fills the note's tray at every viewport. */
  .score-level-num {
    flex: 1 1 0;
    min-width: 2rem;
    padding-inline: 0.35rem;
  }
  .score-level.active {
    background: var(--color-base-content);
    color: var(--color-base-100);
  }
  .score-level:focus-visible {
    outline: 2px solid var(--color-base-content);
    outline-offset: 2px;
  }
</style>
