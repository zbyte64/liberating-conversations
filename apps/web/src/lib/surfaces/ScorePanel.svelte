<script lang="ts">
  // One score or survey artifact (ADR 0042): score cards on named criteria, or answer fixed
  // questions. Before the reveal, each person sets their own levels; after it, the board shows
  // the spread per criterion first and the derived total only as a sort key. An anonymous
  // survey shows names never, only totals, and is not a secret ballot: every device in the
  // room receives the raw answers.
  import type { ScoreView, SealedView } from '@libcon/agent-peer';
  import {
    anonymousSurveyHiddenLine,
    formatSpread,
    scoreLevels,
    scoreValueLabel,
    type ScoreValue,
  } from '@libcon/engine';

  import { sealedSentence } from '#lib/surfaces/sealed';
  import type { SurfaceProps } from './props';

  interface Props {
    readonly score: ScoreView;
    readonly sealed?: SealedView;
    readonly ownPeerId: string;
    readonly onScore: SurfaceProps['onScore'];
    /** A read-only surface (a review step) shows the spread without answer controls. */
    readonly readOnly?: boolean;
  }

  let { score, sealed, ownPeerId, onScore, readOnly = false }: Props = $props();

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
</script>

<section
  class="score-panel flex min-w-0 flex-col gap-3"
  aria-labelledby={`score-${score.artifactId}-heading`}
  data-testid="score-panel"
  data-artifact={score.artifactId}
  data-form={score.form}
>
  <header class="flex flex-col gap-1">
    <h3 id={`score-${score.artifactId}-heading`} class="label-caps opacity-80">
      {score.label}
    </h3>
    {#if anonymous}
      <p class="text-xs leading-snug opacity-80" data-testid="score-anonymous">
        Anonymous — names are never shown, only totals. It is not a secret ballot: every device in
        the room receives the raw answers.
      </p>
    {/if}
    {#if score.scale === 'rag'}
      <p class="text-xs opacity-70" data-testid="score-rag-legend">
        Outcomes use three named levels: ▼ Red, ◆ Amber, ▲ Green.
      </p>
    {/if}
  </header>

  {#if !score.revealed && sealed !== undefined}
    <p class="text-sm opacity-75" role="status" data-testid="score-sealed">
      {sealedSentence(sealed)}
    </p>
  {/if}

  {#if showInputs}
    {#if score.form === 'cards'}
      <ul class="flex min-w-0 flex-col gap-3" data-testid="score-cards">
        {#each score.items as item (item.key)}
          <li
            class="note-face flex min-w-0 flex-col gap-2"
            data-testid="score-card"
            data-note={item.key}
          >
            <p class="note-text" data-testid="score-card-text">{item.text}</p>
            <footer class="note-foot">
              <span class="note-author">
                {item.owner === ownPeerId ? 'You' : (item.ownerName ?? '')}
              </span>
            </footer>
            {#each score.criteria as criterion (criterion.id)}
              <div
                class="flex min-w-0 flex-col gap-1"
                role="group"
                aria-label={`${item.text}: ${criterion.label}`}
                data-testid="score-criterion"
                data-criterion={criterion.id}
              >
                <span class="text-sm font-semibold">
                  {criterion.label}
                  {#if criterion.low !== undefined || criterion.high !== undefined}
                    <span class="font-normal opacity-70">
                      ({criterion.low ?? ''}–{criterion.high ?? ''})
                    </span>
                  {/if}
                </span>
                <div class="flex flex-wrap gap-1.5">
                  {#each levels as level (String(level))}
                    <button
                      type="button"
                      class="score-level"
                      class:btn-primary={item.mine[criterion.id] === level}
                      class:active={item.mine[criterion.id] === level}
                      aria-pressed={item.mine[criterion.id] === level}
                      aria-label={`${criterion.label}: ${levelText(level)}`}
                      data-testid="score-level"
                      data-level={String(level)}
                      onclick={() =>
                        onScore(score.artifactId, {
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
            <p class="text-base font-semibold" data-testid="score-question-text">
              <span class="opacity-60">{index + 1}.</span>
              {item.text}
            </p>
            <div class="flex flex-wrap gap-1.5" role="group" aria-label={item.text}>
              {#each levels as level (String(level))}
                <button
                  type="button"
                  class="score-level"
                  class:btn-primary={item.mine[item.key] === level}
                  class:active={item.mine[item.key] === level}
                  aria-pressed={item.mine[item.key] === level}
                  aria-label={levelText(level)}
                  data-testid="score-level"
                  data-level={String(level)}
                  onclick={() => onScore(score.artifactId, { question: item.key, value: level })}
                >
                  {levelText(level)}
                </button>
              {/each}
            </div>
          </li>
        {/each}
      </ol>
    {/if}
  {/if}

  {#if showSpreads}
    {#if score.form === 'cards'}
      <ol class="flex min-w-0 flex-col gap-3" data-testid="score-spreads">
        {#each score.items as item (item.key)}
          <li
            class="note-face flex min-w-0 flex-col gap-2"
            data-testid="score-spread-card"
            data-note={item.key}
            data-rank={item.rank}
          >
            <p class="note-text" data-testid="score-card-text">{item.text}</p>
            <footer class="note-foot">
              <span class="note-author">
                {item.owner === ownPeerId ? 'You' : (item.ownerName ?? '')}
              </span>
            </footer>
            <ul class="flex min-w-0 flex-col gap-1 text-sm" data-testid="score-spread-criteria">
              {#each item.spreads as spread (spread.id)}
                <li
                  class="flex min-w-0 flex-wrap items-baseline gap-x-2"
                  data-testid="score-spread"
                >
                  <span class="font-semibold">{spread.label}:</span>
                  <span class="tabular opacity-85">
                    {spread.count === 0 ? 'No scores yet' : formatSpread(score.scale, spread)}
                  </span>
                </li>
              {/each}
            </ul>
            {#if item.total !== undefined}
              <p class="text-xs opacity-70" data-testid="score-total">
                Total (sort key only): <strong class="tabular">{item.total}</strong>
              </p>
            {/if}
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
              <span class="opacity-60">{index + 1}.</span>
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
  .score-level {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.3rem;
    min-width: 2.75rem;
    min-height: 2.75rem;
    padding: 0 0.65rem;
    border: 1.5px solid var(--color-base-content);
    border-radius: 0.625rem;
    background: var(--color-base-100);
    color: var(--color-base-content);
    font-size: 0.9rem;
    font-weight: 600;
    cursor: pointer;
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
