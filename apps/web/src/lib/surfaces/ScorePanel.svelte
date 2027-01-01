<script lang="ts">
  // One score or survey artifact (ADR 0042): score cards on named criteria, or answer fixed
  // questions. Before the reveal, each person sets their own levels; after it, the board shows
  // the spread per criterion first and the derived total only as a sort key. An anonymous
  // survey shows names never, only totals; only the host's device and its standby hold the
  // raw answers.
  import type { ArtifactView, ScoreSpreadView, ScoreView, SealedView } from '@libcon/agent-peer';
  import {
    anonymousSurveyHiddenLine,
    build,
    answersText,
    formatSpread,
    scoreLevels,
    scoreValueLabel,
    type ScoreValue,
  } from '@libcon/engine';
  import { iconClass } from '#lib/icon-roles';
  import { getRoomActions } from '#lib/room-actions';

  import { sealedSentence } from '#lib/surfaces/sealed';
  import { longPressTip } from '#lib/ui/tip';
  import CardSource from '#lib/notes/CardSource.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { inkOfCard, tiltOf, type InkMember } from './board';
  import {
    criterionAnchors,
    criterionGlyph,
    CRITERION_ROLE,
    NAMED_LEVEL_COLORS,
    namedLevelColor,
  } from './score-criteria';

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

  const levels = $derived(scoreLevels(score.scale));
  const anonymous = $derived(score.anonymous);
  // An anonymous survey reads as totals only once revealed; a read-only review shows none.
  const canScore = $derived(onScore !== undefined || actions?.canContribute !== false);
  const showInputs = $derived(!readOnly && canScore && (!score.revealed || !anonymous));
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

<!-- A read-only spread: on a named-level scale each tally carries its level's colour and glyph
     ("◆ Amber×2, ▲ Green×4 (6 answers)") so the counts read at a glance and never by hue alone. -->
{#snippet spreadCounts(spread: ScoreSpreadView)}
  {#if score.scale === 'rag'}
    <span class="score-spread-counts">
      {#each spread.distribution as entry, entryIndex (entry.value)}
        {@const tone = namedLevelColor(entry.value) ?? namedLevelColor(entry.label)}
        <span class="score-spread-entry" data-tone={tone?.tone}>
          {#if tone !== undefined}
            <span class="score-spread-glyph" aria-hidden="true">{tone.glyph}</span>
          {/if}
          {entry.label}×<strong>
            {entry.count}
          </strong>{#if entryIndex < spread.distribution.length - 1},{/if}
        </span>
      {/each}
      <span class="score-spread-n">({answersText(spread.count)})</span>
    </span>
  {:else}
    <span class="tabular">{formatSpread(score.scale, spread)}</span>
  {/if}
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
    <p class="score-rag-legend" data-testid="score-rag-legend">
      <span>Outcomes use three named levels: </span>
      <span class="score-rag-levels">
        {#each NAMED_LEVEL_COLORS as level, index (level.tone)}
          {#if index > 0},
          {/if}
          <span class="score-rag-level" data-tone={level.tone}>
            <span aria-hidden="true">{level.glyph}</span>
            {level.word}
          </span>
        {/each}<span aria-hidden="true">.</span>
      </span>
    </p>
  {/if}

  {#if !score.revealed && sealed !== undefined}
    <p class="text-sm opacity-75" role="status" data-testid="score-sealed">
      {sealedSentence(sealed, 'answered')}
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
      <ul class="score-cards note-grid" data-testid="score-cards">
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
              {#if item.source !== undefined}
                <CardSource source={item.source} />
              {/if}
              <footer class="note-foot">
                <span class="note-author">
                  {item.ownerName ?? ''}
                </span>
              </footer>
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
                        {@const tone = namedLevelColor(level)}
                        <button
                          type="button"
                          class="note-choice score-level"
                          class:score-level-num={typeof level === 'number'}
                          aria-pressed={item.mine[criterion.id] === level}
                          aria-label={`${criterion.label}: ${scoreValueLabel(level)}`}
                          data-testid="score-level"
                          data-level={String(level)}
                          data-tone={tone?.tone}
                          onclick={() =>
                            submitScore(score.artifactId, {
                              noteId: item.key,
                              criterion: criterion.id,
                              value: level,
                            })}
                        >
                          {#if tone !== undefined}
                            <span class="score-level-glyph" aria-hidden="true">{tone.glyph}</span>
                          {/if}
                          {scoreValueLabel(level)}
                        </button>
                      {/each}
                    </div>
                  </div>
                {/each}
              </div>
            </article>
          </li>
        {/each}
      </ul>
    {:else}
      <ol class="score-questions note-grid" data-testid="score-questions">
        {#each score.items as item, index (item.key)}
          <li class="score-question" data-testid="score-question" data-question={item.key}>
            <div class="prompt-stack score-question-card" role="group" aria-label={item.text}>
              <ZonePrompt
                {structureId}
                groupId={`${score.artifactId}:${item.key}`}
                label={`Question ${index + 1}`}
                prompt={item.text}
                level={3}
              />
              <div class="score-levels" data-participate>
                {#each levels as level (String(level))}
                  {@const tone = namedLevelColor(level)}
                  <button
                    type="button"
                    class="note-choice score-level"
                    class:score-level-num={typeof level === 'number'}
                    aria-pressed={item.mine[item.key] === level}
                    aria-label={scoreValueLabel(level)}
                    data-testid="score-level"
                    data-level={String(level)}
                    data-tone={tone?.tone}
                    onclick={() =>
                      submitScore(score.artifactId, { question: item.key, value: level })}
                  >
                    {#if tone !== undefined}
                      <span class="score-level-glyph" aria-hidden="true">{tone.glyph}</span>
                    {/if}
                    {scoreValueLabel(level)}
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
      <ol class="score-cards note-grid" data-testid="score-spreads">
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
              {#if item.source !== undefined}
                <CardSource source={item.source} />
              {/if}
              <footer class="note-foot">
                <span class="note-author">
                  {item.ownerName ?? ''}
                </span>
              </footer>
              <div class="note-strip">
                <ul class="score-spread-criteria" data-testid="score-spread-criteria">
                  {#each item.spreads as spread (spread.id)}
                    <li class="score-spread" data-testid="score-spread" data-criterion={spread.id}>
                      {@render criterionMark(spread)}
                      {#if spread.count === 0}
                        <span class="tabular">No scores yet</span>
                      {:else}
                        {@render spreadCounts(spread)}
                      {/if}
                    </li>
                  {/each}
                </ul>
                {#if item.total !== undefined}
                  <p class="score-total" data-testid="score-total">
                    Total (sort key only): <strong class="tabular">{item.total}</strong>
                  </p>
                {/if}
              </div>
            </article>
          </li>
        {/each}
      </ol>
    {:else}
      <ol class="score-questions note-grid" data-testid="score-spreads">
        {#each score.items as item, index (item.key)}
          <li
            class="prompt-stack score-question-spread"
            data-testid="score-question-spread"
            data-question={item.key}
          >
            <p class="score-question-title">
              <span class="score-question-number">{index + 1}.</span>
              {item.text}
            </p>
            {#each item.spreads as spread (spread.id)}
              <p
                class="score-question-spread-line"
                data-testid="score-spread"
                data-suppressed={spread.suppressed === true}
              >
                {#if spread.suppressed === true}
                  {anonymousSurveyHiddenLine()}
                {:else if spread.count === 0}
                  No answers yet
                {:else}
                  {@render spreadCounts(spread)}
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
  /* Status tones for a named colour level: its wash, its fill and its readable text. A hue's
     word on its own wash leans a little toward the ground's ink (`--tone-text`): the day amber
     alone read 4.2:1 on its wash. */
  [data-tone] {
    --tone-text: color-mix(in oklab, var(--tone) 80%, var(--color-base-content));
  }
  :global(.note-face) [data-tone] {
    --tone-text: color-mix(in oklab, var(--tone) 80%, var(--color-ink-text));
  }
  [data-tone='error'] {
    --tone: var(--color-error);
    --tone-content: var(--color-error-content);
  }
  [data-tone='warning'] {
    --tone: var(--color-warning);
    --tone-content: var(--color-warning-content);
  }
  [data-tone='success'] {
    --tone: var(--color-success);
    --tone-content: var(--color-success-content);
  }
  /* A card's ink is the same pastel in both themes, so a level on a card keeps the day status hues. */
  :global(.note-face) [data-tone='error'] {
    --tone: #b4232a;
    --tone-content: #ffffff;
  }
  :global(.note-face) [data-tone='warning'] {
    --tone: #9a5b00;
    --tone-content: #ffffff;
  }
  :global(.note-face) [data-tone='success'] {
    --tone: #127254;
    --tone-content: #ffffff;
  }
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
  /* The named-level legend shows each level's glyph and word on its own status wash. */
  .score-rag-legend {
    margin: 0;
    font-size: 0.75rem;
    line-height: 1.6;
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
  .score-rag-levels {
    display: inline;
  }
  .score-rag-level {
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
    padding: 0.05rem 0.45rem;
    border-radius: 999px;
    background: color-mix(in oklab, var(--tone) 14%, transparent);
    color: var(--tone-text);
    font-weight: 600;
    white-space: nowrap;
  }
  /* Score cards and survey questions sit several to a row on a wide board; the column view
     swaps the track width for the one column card through `.note-grid`. */
  .score-cards,
  .score-questions {
    display: grid;
    grid-template-columns: repeat(auto-fill, min(100%, var(--note-w)));
    grid-auto-rows: max-content;
    align-items: start;
    gap: clamp(0.75rem, 1.6cqi, 1.25rem);
    min-width: 0;
  }
  /* The core `.note-grid` rule sits in a layer, so the column view's track width is repeated
     here: a component style (unlayered) would otherwise keep the wide view's `--note-w`. */
  :global(.stage[data-column]) .score-cards,
  :global(.stage[data-column]) .score-questions {
    grid-template-columns: repeat(auto-fill, min(100%, var(--note-col-w)));
    gap: 0.75rem;
  }
  .score-question-card {
    min-width: 0;
  }
  .score-question-title {
    margin: 0;
    font-size: 1rem;
    font-weight: 600;
  }
  /* Softened, never below AA: 55% read 4.0:1 on the light theme's raised ground. */
  .score-question-number {
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
  .score-question-spread-line {
    margin: 0;
    font-size: 0.875rem;
    line-height: 1.45;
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
    align-items: center;
    gap: 0.3rem;
    min-width: 0;
  }
  /* A question's levels sit on the page's ground, not on a card: the answer pills there take
     the page's ink (`.note-choice` is a card's dark ink otherwise, unreadable in the night
     theme). */
  .score-question-card .score-levels {
    --color-ink-text: var(--color-base-content);
    --color-ink-1: var(--color-base-100);
  }
  /* A level is a pill in the `.note-choice` family; its glyph and word never swap, so its width
     stays the same chosen or not. */
  .score-level {
    gap: 0.25rem;
  }
  /* A numeric scale shares one row: the pills share the answer row's width evenly (never below
     32px wide), so 1–5 fills the row at every viewport. */
  .score-level-num {
    flex: 1 1 0;
    min-width: 2rem;
    padding-inline: 0.35rem;
  }
  .score-level-glyph,
  .score-spread-glyph {
    font-size: 0.95em;
    line-height: 1;
  }
  /* A named colour level rests as a wash of its status hue, and fills with the hue and a ring
     when chosen, with its word in the theme's content colour (AA contrast). */
  .score-level[data-tone] {
    border-color: color-mix(in oklab, var(--tone) 65%, transparent);
    background: color-mix(in oklab, var(--tone) 14%, transparent);
    color: var(--tone-text);
  }
  /* Hover firms the ring and keeps the resting wash: a deeper wash under the hue's own text
     drops below AA (and a tap leaves a touch screen's hover behind). */
  .score-level[data-tone]:hover {
    border-color: var(--tone);
  }
  .score-level[data-tone]:is([aria-pressed='true'], [aria-pressed='true']:hover) {
    background: var(--tone);
    border-color: var(--tone);
    color: var(--tone-content);
    box-shadow: 0 0 0 2px var(--tone);
  }
  .score-level:focus-visible {
    outline: 2px solid var(--color-base-content);
    outline-offset: 2px;
  }
  /* Read-only tallies: each level's tally is a chip on its status wash with its glyph. */
  .score-spread-counts {
    display: inline;
    min-width: 0;
  }
  .score-spread-entry {
    display: inline-flex;
    align-items: center;
    gap: 0.15rem;
    padding: 0.02rem 0.4rem;
    border-radius: 999px;
    background: color-mix(in oklab, var(--tone, var(--color-base-content)) 12%, transparent);
    color: var(--tone-text, inherit);
    font-weight: 600;
    white-space: nowrap;
  }
  .score-spread-entry + .score-spread-entry {
    margin-left: 0.35rem;
  }
  .score-spread-n {
    margin-left: 0.25rem;
    color: color-mix(in oklab, currentColor 62%, transparent);
  }
  .score-total {
    margin: 0;
  }
</style>
