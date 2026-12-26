<script lang="ts">
  import type { ChoiceView, SealedView } from '@libcon/agent-peer';

  import { build } from '@libcon/engine';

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
    {#each choice.cards as card (card.noteId)}
      <div class="note-unit" data-testid="choice-card" data-note={card.noteId}>
        {#if shownAbove?.has(card.noteId) === true}
          <p class="choice-ref" data-testid="choice-card-ref">
            <span class="choice-ref-lead">About:</span>
            {card.text}
          </p>
        {:else}
          <article
            class="note-face panel-note min-w-0"
            data-note-id={card.noteId}
            style:background={inkOfCard(card, roster)}
            style:--tilt="{tiltOf(card.noteId)}deg"
          >
            <NoteText
              text={card.text}
              expandKey={`choice:${card.noteId}`}
              {expansion}
              testId="choice-card-text"
            />
            <footer class="note-foot">
              <span class="note-author">{card.ownerName}</span>
            </footer>
          </article>
        {/if}
        <div class="note-strip">
          <div class="flex flex-wrap gap-2" role="group" aria-label={`Choose for ${card.text}`}>
            {#each choice.options as option (option.id)}
              <button
                type="button"
                class="btn btn-sm choice-option"
                aria-pressed={card.mine === option.id}
                disabled={choice.readOnly === true || choice.hidden === true}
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
                {optionLabel(choice, option)}
              </button>
            {/each}
          </div>
          {#if choice.consent && card.outcome !== undefined}
            <p class="text-sm font-semibold" data-testid="consent-outcome">
              {card.outcome === 'agreed'
                ? 'Agreed'
                : card.outcome === 'objected'
                  ? 'Objected'
                  : card.outcome === 'unanswered'
                    ? 'No one responded'
                    : 'Waiting for the reveal'}
            </p>
          {/if}
          {#if choice.revealed}
            <ul class="flex flex-wrap gap-x-4 gap-y-1 text-sm" data-testid="choice-tallies">
              {#each card.tallies as tally (tally.option)}
                <li data-testid="choice-tally" data-option={tally.option}>
                  {optionLabel(choice, { id: tally.option, label: tally.label })}:
                  <strong>{tally.count}</strong>
                </li>
              {/each}
            </ul>
          {/if}
        </div>
      </div>
    {/each}
  {/if}
</section>

<style>
  /* One line that names a card an earlier panel draws, so the strip still says what it is for. */
  .choice-ref {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 1;
    line-clamp: 1;
    max-width: var(--note-w);
    margin: 0;
    font-size: 0.875rem;
    color: color-mix(in oklab, var(--color-base-content) 75%, var(--color-base-100));
  }
  .choice-ref-lead {
    font-weight: 600;
    color: var(--color-base-content);
  }
  .choice-option {
    color: var(--color-base-content);
    background: transparent;
    border: 1px solid color-mix(in oklab, var(--color-base-content) 45%, transparent);
    border-radius: var(--radius-field, 0.625rem);
  }
  .choice-option:hover {
    background: color-mix(in oklab, var(--color-base-content) 8%, transparent);
  }
  .choice-option[aria-pressed='true'],
  .choice-option[aria-pressed='true']:hover {
    color: var(--color-base-100);
    background: var(--color-base-content);
    border-color: var(--color-base-content);
  }
</style>
