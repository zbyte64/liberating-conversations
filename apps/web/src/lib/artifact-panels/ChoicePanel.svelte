<script lang="ts">
  import {
    ArrowRight,
    Check,
    CircleQuestionMark,
    Clock,
    Hand,
    Hourglass,
    Pencil,
    Ruler,
    Scissors,
  } from '@lucide/svelte';
  import type { LucideProps } from '@lucide/svelte';
  import type { Component } from 'svelte';

  import type { ChoiceView, SealedView } from '@libcon/agent-peer';

  import { build } from '@libcon/engine';

  import { iconClass, type IconRole } from '#lib/icon-roles';
  import CardSource from '#lib/notes/CardSource.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { inkOfCard, tiltOf, type InkMember } from '#lib/surfaces/board';
  import { sealedOf, sealedSentence } from '#lib/surfaces/sealed';
  import { useRoomActions } from '#lib/room-actions';

  import { choiceWriterLabel, optionLabel, type ChoiceRoleLookup } from './helpers';
  import NoteText from './NoteText.svelte';
  import type { NoteExpansion } from './note-expansion';

  /** One choice artifact: its cards and the consent options each card may take. */
  interface Props {
    readonly choice: ChoiceView;
    /** The running structure, so the prompt card carries its category. */
    readonly structureId: string;
    readonly label: string;
    readonly roleHolders: readonly string[];
    /** The room's replicated roster, for the author inks and role-holder names. */
    readonly roster?: readonly (InkMember & { readonly name?: string })[];
    /** Resolves a peer id to a display name. */
    readonly nameOf: (owner: string) => string;
    readonly sealed: readonly SealedView[];
    readonly expansion: NoteExpansion;
    /**
     * Cards an earlier choice panel on the page already draws. A page renders a note once, so
     * this panel names such a card in one line over its own strip instead of drawing it again.
     */
    readonly shownAbove?: ReadonlySet<string>;
  }

  let {
    choice,
    structureId,
    label,
    roleHolders,
    roster,
    nameOf,
    sealed,
    expansion,
    shownAbove,
  }: Props = $props();

  const actions = useRoomActions();

  const roles: ChoiceRoleLookup = $derived({ roleHolders, roster, nameOf });
  const writer = $derived(choiceWriterLabel(choice, roles));

  /** The line glyph and Fitzgerald colour class of each consent option, so an answer reads as
   * its meaning and never relies on the word alone. */
  const OPTION_GLYPHS: readonly (readonly [RegExp, Component<LucideProps>, IconRole])[] = [
    [/^(agree|accept|yes|keep(-going)?)$/i, Check, 'action'],
    [/^(not-yet|wait|pending)$/i, Hourglass, 'question'],
    [/^(object|no|block|veto)$/i, Hand, 'negate'],
    [/^(move-on|next|advance)$/i, ArrowRight, 'action'],
    [/^(modify|amend|change|edit)$/i, Pencil, 'action'],
    [/^(shorter-term|shorten|reduce)$/i, Scissors, 'action'],
    [/^(measure|assess)$/i, Ruler, 'describe'],
    [/^(defer|later|postpone)$/i, Clock, 'question'],
  ];

  function optionGlyph(id: string): {
    readonly Glyph: Component<LucideProps>;
    readonly role: IconRole;
  } {
    const match = OPTION_GLYPHS.find(([pattern]) => pattern.test(id));
    return match !== undefined
      ? { Glyph: match[1], role: match[2] }
      : { Glyph: CircleQuestionMark, role: 'question' };
  }
</script>

<section
  class="artifact flex min-w-0 flex-col gap-4"
  aria-labelledby={`zone-prompt-${choice.artifactId}:choice`}
  data-testid="choice-panel"
  data-artifact={choice.artifactId}
>
  <ZonePrompt
    {structureId}
    groupId={`${choice.artifactId}:choice`}
    {label}
    count={choice.cards.length}
  />
  {#if writer !== undefined}
    <p class="text-sm opacity-75" role="status" data-testid="choice-writer-only">
      {writer}
    </p>
  {/if}
  {#if !choice.revealed}
    {@const heldChoice = sealedOf(sealed, choice.artifactId)}
    <p class="text-sm opacity-75" role="status" data-testid="choice-sealed">
      {sealedSentence(heldChoice ?? { cast: 0, reveal: 'step-end' })}
    </p>
  {/if}
  {#if choice.cards.length === 0}
    <p class="text-base-content/70" data-testid="choice-empty">Nothing to choose yet.</p>
  {:else}
    <div class="note-grid choice-cards" data-testid="choice-cards">
      {#each choice.cards as card (card.noteId)}
        {@const referred = shownAbove?.has(card.noteId) === true}
        <div class="note-unit" data-testid="choice-card" data-note={card.noteId}>
          <article
            class="note-face panel-note min-w-0"
            class:choice-ref-face={referred}
            data-note-id={card.noteId}
            style:background={card.withheld?.placeholder === true
              ? 'var(--color-base-200)'
              : inkOfCard(card, roster)}
            style:--tilt="{tiltOf(card.noteId)}deg"
          >
            {#if card.withheld?.placeholder === true}
              <p class="note-text" data-testid="withheld-placeholder">Withheld for the group</p>
            {:else if referred}
              <p class="choice-ref" data-testid="choice-card-ref">
                <span class="choice-ref-lead">About:</span>
                {card.text}
              </p>
            {:else}
              <NoteText
                text={card.text}
                expandKey={`choice:${card.noteId}`}
                {expansion}
                testId="choice-card-text"
              />
              {#if card.source !== undefined}
                <CardSource source={card.source} />
              {/if}
              <footer class="note-foot">
                <span class="note-author">{card.ownerName}</span>
              </footer>
            {/if}
            <div class="note-strip">
              {#if card.withheld?.placeholder === true}
                <p class="text-xs opacity-75">Waiting for its author to revise it.</p>
              {:else}
                <div class="choice-options" role="group" aria-label={`Choose for ${card.text}`}>
                  {#each choice.options as option (option.id)}
                    {@const glyph = optionGlyph(option.id)}
                    {@const Glyph = glyph.Glyph}
                    <button
                      type="button"
                      class="note-choice choice-option"
                      aria-pressed={card.mine === option.id}
                      disabled={choice.readOnly === true ||
                        choice.hidden === true ||
                        !actions.canContribute}
                      data-testid="choice-option"
                      data-option={option.id}
                      onclick={() =>
                        actions.dispatch(
                          build.choose(
                            choice.artifactId,
                            card.noteId,
                            card.mine === option.id ? null : option.id,
                          ),
                        )}
                    >
                      <Glyph
                        size={16}
                        strokeWidth={1.75}
                        class={iconClass(glyph.role)}
                        aria-hidden="true"
                      />
                      {optionLabel(choice, option)}
                    </button>
                  {/each}
                </div>
                {#if choice.consent && card.outcome !== undefined}
                  <p class="choice-outcome" data-testid="consent-outcome">
                    {card.outcome === 'agreed'
                      ? card.agreedLabel !== undefined
                        ? card.agreedLabel.charAt(0).toUpperCase() + card.agreedLabel.slice(1)
                        : 'Agreed'
                      : card.outcome === 'objected'
                        ? 'Objected'
                        : card.outcome === 'unanswered'
                          ? 'No one responded'
                          : 'Waiting for the reveal'}
                  </p>
                {/if}
                {#if choice.revealed}
                  <ul class="choice-tallies" data-testid="choice-tallies">
                    {#each card.tallies as tally (tally.option)}
                      <li data-testid="choice-tally" data-option={tally.option}>
                        {optionLabel(choice, { id: tally.option, label: tally.label })}:
                        <strong>{tally.count}</strong>
                      </li>
                    {/each}
                  </ul>
                {/if}
              {/if}
            </div>
          </article>
        </div>
      {/each}
    </div>
  {/if}
</section>

<style>
  /* Cards sit several to a row on a wide board (Columns Rule); the column view swaps the track
     width for the one column card through `.note-grid`. */
  .choice-cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, min(100%, var(--note-w)));
    grid-auto-rows: max-content;
    align-items: start;
    gap: 0.75rem;
    min-width: 0;
  }
  /* The core `.note-grid` rule sits in a layer, so the column view's track width is repeated
     here: a component style (unlayered) would otherwise keep the wide view's `--note-w`. */
  :global(.stage[data-column]) .choice-cards {
    grid-template-columns: repeat(auto-fill, min(100%, var(--note-col-w)));
  }
  /* One line that names a card an earlier panel draws, inside the card's own paper, so the
     answer row still belongs to a card. */
  .choice-ref {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    margin: 0;
    font-size: 0.875rem;
    color: color-mix(in oklab, var(--color-ink-text) 78%, transparent);
  }
  .choice-ref-lead {
    font-weight: 600;
    color: var(--color-ink-text);
  }
  .choice-ref-face {
    gap: 0.35rem;
    padding-block: 0.7rem 0.55rem;
    min-height: 0;
  }
  .choice-options {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem;
    min-width: 0;
  }
  /* A pill keeps its width when it toggles: its glyph and word never swap. */
  .choice-option {
    min-width: 4.5rem;
  }
  .choice-outcome {
    margin: 0;
    font-weight: 700;
  }
  .choice-tallies {
    display: flex;
    flex-wrap: wrap;
    gap: 0.15rem 0.75rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
