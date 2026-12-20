<script lang="ts">
  // The verdict board (per-card consent; ADR 0035 §7). Each proposal takes one of three fixed
  // answers from every person: agree, not yet, or object. While the choice is held, the board
  // shows only how many people have answered and each person's own answer; after the reveal it
  // shows the tally and the outcome per card (agreed when nobody objects, objected when someone
  // does). Objected cards open for rework notes attached to the proposal.
  import type { ChoiceView, SealedView } from '@libcon/agent-peer';

  import RelayedBy from '#lib/RelayedBy.svelte';
  import { tiltOf } from './board';
  import type { SurfaceProps } from './props';
  import { revealOpenPhrase } from './sealed';
  import { inkOf } from './template';
  import StepComposer from '../room/StepComposer.svelte';
  import {
    consentOptionLabel,
    consentOptions,
    reworkArtifactOf,
    reworkNotesFor,
    verdictOf,
    type ReworkArtifact,
  } from '@libcon/agent-peer';

  let { view, onChoose, onSaveNote, onEditNote, onDeleteNote, ownPeerId }: SurfaceProps = $props();

  const consentChoices = $derived(view.choices.filter((choice) => choice.consent));

  /** The proposal cards written before the consent round starts. */
  const writeArtifacts = $derived(
    view.artifacts.filter(
      (artifact) =>
        artifact.kind === 'notes' &&
        artifact.attachTo === undefined &&
        (view.surface?.artifacts === undefined ||
          view.surface.artifacts.includes(artifact.artifactId)),
    ),
  );

  /** What a held consent ballot says before the reveal: how many answered, never what. */
  function sealedText(cast: number, reveal: SealedView['reveal'] | undefined): string {
    const who =
      cast === 0
        ? 'No one has responded yet.'
        : `${cast} ${cast === 1 ? 'person has' : 'people have'} responded.`;
    return `${who} The tallies open ${revealOpenPhrase(reveal, 'them')}.`;
  }

  /** The live rework notes hanging on one proposal. */
  function reworkNotesOf(rework: ReworkArtifact, cardId: string) {
    return reworkNotesFor(view.artifacts, rework.artifactId, cardId).flatMap((note) =>
      note.noteId === undefined
        ? []
        : [
            {
              noteId: note.noteId,
              ownerName: note.ownerName,
              text: note.text,
              ...(note.relayedBy ? { relayedBy: note.relayedBy } : {}),
            },
          ],
    );
  }

  /** What each proposal's rework composer holds, keyed by card note id. */
  let drafts = $state<Record<string, string>>({});

  $effect(() => {
    void view.stepId;
    drafts = {};
  });

  function addRework(event: SubmitEvent, rework: ReworkArtifact, cardId: string): void {
    event.preventDefault();
    const text = (drafts[cardId] ?? '').trim();
    if (text === '') return;
    onSaveNote(rework.artifactId, text, cardId);
    drafts[cardId] = '';
  }

  function labelOf(choice: ChoiceView): string {
    return (
      view.artifacts.find(
        (artifact) => artifact.artifactId === choice.artifactId && artifact.kind === 'choice',
      )?.label ?? 'Consent'
    );
  }
</script>

<section
  class="spec-sieve verdict-board"
  data-testid="verdict-board"
  aria-labelledby="verdict-heading"
>
  <h2 id="verdict-heading" class="sr-only">Verdicts</h2>

  {#if consentChoices.length === 0}
    {#if writeArtifacts.length > 0}
      <div class="verdict-write">
        <StepComposer
          artifacts={writeArtifacts}
          {ownPeerId}
          visibility={view.visibility}
          stepKey={`${view.structureIndex}:${view.stepId}:${view.round}`}
          routing={view.routing}
          myCard={view.myCard}
          onSaveNote={(artifactId, text, attachedTo, options) =>
            onSaveNote(artifactId, text, attachedTo, undefined, options)}
          {onEditNote}
          {onDeleteNote}
        />
      </div>
    {:else}
      <p class="text-base-content/70" data-testid="verdict-empty">
        Nothing to decide yet. Proposals appear here when someone writes one.
      </p>
    {/if}
  {/if}

  {#each consentChoices as choice (choice.artifactId)}
    {@const sealed = view.sealed.find((entry) => entry.artifactId === choice.artifactId)}
    {@const options = consentOptions(choice)}
    {@const rework = reworkArtifactOf(view.artifacts, choice.of)}
    <section
      class="flex min-w-0 flex-col gap-3"
      aria-labelledby="verdict-{choice.artifactId}-heading"
      data-testid="verdict-panel"
      data-artifact={choice.artifactId}
    >
      <header class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id="verdict-{choice.artifactId}-heading" class="label-caps opacity-80">
          {labelOf(choice)}
        </h3>
        {#if choice.revealed}
          <p class="text-sm opacity-75" role="status" data-testid="verdict-open">
            The tallies are open.
          </p>
        {:else}
          <p class="text-sm opacity-75" role="status" data-testid="verdict-sealed">
            {sealedText(sealed?.cast ?? 0, sealed?.reveal)}
          </p>
        {/if}
      </header>

      {#if choice.cards.length === 0}
        <p class="opacity-70" data-testid="verdict-empty-cards">No proposals to decide yet.</p>
      {:else}
        <ul class="verdict-list">
          {#each choice.cards as card (card.noteId)}
            {@const verdict = verdictOf(card, choice.revealed, sealed?.reveal ?? 'step-end')}
            {@const reworkNotes = rework === undefined ? [] : reworkNotesOf(rework, card.noteId)}
            <li class="verdict-card" data-testid="verdict-card" data-note={card.noteId}>
              <div
                class="proposal-sheet"
                style:background={inkOf(card.owner, view.roster)}
                style:--tilt="{tiltOf(card.noteId)}deg"
              >
                <p class="proposal-text" data-testid="verdict-card-text">{card.text}</p>
                <p class="proposal-by">{card.ownerName}</p>
              </div>

              <div class="flex flex-wrap gap-2" role="group" aria-label="Verdict for {card.text}">
                {#each options as option (option.id)}
                  <button
                    type="button"
                    class="btn btn-sm"
                    class:btn-primary={card.mine === option.id}
                    aria-pressed={card.mine === option.id}
                    data-testid="verdict-option"
                    data-option={option.id}
                    data-note={card.noteId}
                    onclick={() =>
                      onChoose(
                        choice.artifactId,
                        card.noteId,
                        card.mine === option.id ? null : option.id,
                      )}
                  >
                    {option.label}
                  </button>
                {/each}
              </div>

              <p
                class="verdict-outcome"
                data-testid="verdict-outcome"
                data-outcome={verdict.outcome}
              >
                <strong>{verdict.label}</strong>
                <span class="opacity-75"> · {verdict.detail}</span>
              </p>

              {#if choice.revealed}
                <ul class="flex flex-wrap gap-x-4 gap-y-1 text-sm" data-testid="verdict-tallies">
                  {#each card.tallies as tally (tally.option)}
                    <li data-testid="verdict-tally" data-option={tally.option}>
                      {consentOptionLabel(tally.option, tally.label)}:
                      <strong>{tally.count}</strong>
                    </li>
                  {/each}
                </ul>
              {/if}

              {#if verdict.rework}
                <div class="verdict-rework" data-testid="verdict-rework" data-note={card.noteId}>
                  {#if rework === undefined}
                    <p class="text-sm opacity-75">
                      Rework it together: someone names what would meet the objection.
                    </p>
                  {:else}
                    <p class="text-sm opacity-75">
                      Rework this card: attach a note saying what would change it.
                    </p>
                    {#if reworkNotes.length > 0}
                      <ul class="flex flex-col gap-1" data-testid="rework-notes">
                        {#each reworkNotes as note (note.noteId)}
                          <li
                            class="rounded-field bg-base-100 px-3 py-2 text-sm"
                            data-testid="rework-note"
                            data-note={note.noteId}
                          >
                            <p class="font-semibold">{note.text}</p>
                            <p class="text-xs opacity-75">
                              {note.ownerName}{#if note.relayedBy}
                                <RelayedBy name={note.relayedBy} />{/if}
                            </p>
                          </li>
                        {/each}
                      </ul>
                    {/if}
                    <form
                      class="flex items-end gap-2"
                      data-testid="rework-form"
                      data-note={card.noteId}
                      onsubmit={(event) => addRework(event, rework, card.noteId)}
                    >
                      <label class="min-w-0 flex-1">
                        <span class="sr-only">{rework.label} for {card.text}</span>
                        <textarea
                          class="textarea textarea-sm w-full"
                          rows="2"
                          maxlength="2000"
                          placeholder="What would change it?"
                          data-testid="rework-input"
                          data-note={card.noteId}
                          bind:value={drafts[card.noteId]}></textarea>
                      </label>
                      <button
                        type="submit"
                        class="btn btn-primary btn-sm"
                        data-testid="rework-save"
                        disabled={(drafts[card.noteId] ?? '').trim() === ''}
                      >
                        Add rework note
                      </button>
                    </form>
                  {/if}
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {/each}
</section>

<style>
  .verdict-write {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    width: min(100%, 40rem);
  }
  .verdict-list {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr));
    align-items: start;
    gap: 1rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .verdict-card {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
    padding: 1rem;
    border-radius: var(--radius-box);
    background: var(--color-base-200);
  }
  .proposal-sheet {
    padding: 0.75rem 0.9rem;
    border-radius: 0.25rem;
    color: var(--color-ink-text);
    box-shadow: var(--shadow-paper);
    transform: rotate(var(--tilt, 0deg));
  }
  .proposal-text {
    margin: 0;
    font-size: 1.05rem;
    font-weight: 600;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  .proposal-by {
    margin: 0.35rem 0 0;
    font-size: 0.8rem;
    opacity: 0.75;
  }
  .verdict-outcome {
    margin: 0;
    font-size: 0.9rem;
  }
  .verdict-rework {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding-top: 0.5rem;
    border-top: 1px solid color-mix(in oklab, var(--color-base-content) 18%, transparent);
  }
</style>
