<script lang="ts">
  // One proposal in a consent round: its face and metadata, the held verdict options, the
  // tally once open, the proposer's amendment form and confirmation, and the rework notes with
  // their strategy choice and composer. The card owns its edit and amendment drafts.
  import type { ArtifactView, ChoiceView, FlowView } from '@libcon/agent-peer';
  import {
    consentOptionLabel,
    consentOptions,
    reworkArtifactOf,
    reworkNotesFor,
  } from '@libcon/agent-peer';
  import { untrack } from 'svelte';

  import { Check, Clock, X } from '@lucide/svelte';
  import RelayedBy from '#lib/RelayedBy.svelte';
  import { iconClass } from '#lib/icon-roles';
  import CardSource from '#lib/notes/CardSource.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { inkOfCard, tiltOf } from './board';
  import type { VerdictCardModel } from './verdict-view';
  import DriverLine from './DriverLine.svelte';
  import HeardBefore from './HeardBefore.svelte';
  import FollowUpLine from './FollowUpLine.svelte';
  import FoldedLines from '#lib/notes/FoldedLines.svelte';
  import WholeDates from '#lib/notes/WholeDates.svelte';
  import { build } from '@libcon/engine';
  import { isWatching } from '#lib/room/watching';
  import { useRoomActions } from '#lib/room-actions';

  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly choice: ChoiceView;
    readonly card: VerdictCardModel;
    readonly strategyChoice: ChoiceView | undefined;
  }

  let { view, ownPeerId, choice, card, strategyChoice }: Props = $props();

  /** Someone watching reads the answers once they open; the engine takes none of theirs. */
  const watching = $derived(isWatching(view));

  const actions = useRoomActions();
  const proposalArtifact = $derived(
    view.artifacts.find(
      (artifact) =>
        artifact.artifactId === choice.of &&
        artifact.kind === 'notes' &&
        artifact.versioned === true,
    ),
  );
  const rework = $derived(reworkArtifactOf(view.artifacts, choice.of));
  const reworkNotes = $derived<readonly ArtifactView[]>(
    rework === undefined
      ? []
      : reworkNotesFor(view.artifacts, rework.artifactId, card.noteId).filter(
          (note): note is ArtifactView => note.noteId !== undefined,
        ),
  );

  let editDraft = $state<string | null>(null);
  let reworkDraft = $state('');
  let reasonDraft = $state('');
  const editValue = $derived(editDraft ?? card.text);
  let driverDraft = $state<string | null>(null);
  const driverValue = $derived(driverDraft ?? card.driver ?? '');
  const takesDriver = $derived(proposalArtifact?.driverLine === true);
  let previousStep = untrack(() => view.stepId);
  $effect(() => {
    if (view.stepId === previousStep) return;
    previousStep = view.stepId;
    editDraft = null;
    driverDraft = null;
    reworkDraft = '';
  });

  /** One glyph per fixed consent option, so a pill reads at a glance like the dot. */
  function optionGlyph(id: string): typeof Check {
    if (id === 'agree') return Check;
    if (id === 'not-yet') return Clock;
    if (id === 'object') return X;
    return Check;
  }

  function strategyOf(choiceView: ChoiceView, noteId: string): string | null {
    return choiceView.cards.find((entry) => entry.noteId === noteId)?.mine ?? null;
  }

  function addRework(event: SubmitEvent, reworkArtifact: { artifactId: string }): void {
    event.preventDefault();
    const text = reworkDraft.trim();
    if (text === '') return;
    actions.saveNote(reworkArtifact.artifactId, text, card.noteId);
    reworkDraft = '';
  }
</script>

<li class="verdict-card" data-testid="verdict-card" data-note={card.noteId}>
  <article
    class="proposal-sheet note-face panel-note"
    data-note-id={card.noteId}
    style:background={card.withheld?.placeholder === true
      ? 'var(--color-base-200)'
      : inkOfCard(card, view.roster)}
    style:--tilt="{tiltOf(card.noteId)}deg"
  >
    {#if card.withheld?.placeholder === true}
      <p class="proposal-text note-text" data-testid="withheld-placeholder">
        Withheld for the group
      </p>
    {:else}
      {#if card.withheld !== undefined && card.withheld.reason !== undefined}
        <p class="text-sm" data-testid="withheld-author-notice">
          Withheld for the group: {card.withheld.reason}
        </p>
      {/if}
      <p class="proposal-text note-text" data-testid="verdict-card-text">
        {#if symbolsOf(card.text)}
          <span class="note-symbol" aria-hidden="true">{symbolsOf(card.text)?.join(' ')}</span>
          <span class="sr-only">{card.text}</span>
        {:else}
          <WholeDates text={card.text} />
        {/if}
      </p>
      {#if card.source !== undefined}
        <CardSource source={card.source} />
      {/if}
      <footer class="note-foot">
        <span class="note-author">{card.ownerName}</span>
      </footer>
    {/if}
    <div class="note-strip">
      {#if card.topicMeta !== undefined}
        <p class="proposal-meta" data-testid="proposal-topic-meta">{card.topicMeta}</p>
      {/if}
      {#if card.driver !== undefined}
        <DriverLine driver={card.driver} />
      {/if}
      {#if card.followUp !== undefined}
        <FollowUpLine followUp={card.followUp} />
      {/if}
      {#if card.showVersion || card.review !== undefined || card.rule === 'lazy-consent' || card.confirmed}
        <p class="flex basis-full flex-wrap gap-x-2 text-xs opacity-80">
          {#if card.showVersion}
            <span class="note-meta" data-testid="proposal-version">version {card.version}</span>
          {/if}
          {#if card.review !== undefined}
            <span class="note-meta whitespace-nowrap" data-testid="proposal-review-line">
              review {card.review}
            </span>
          {/if}
          {#if card.rule === 'lazy-consent'}
            <span class="note-meta" data-testid="proposal-rule-line">lazy-consent rule</span>
          {/if}
          {#if card.showVersion && card.confirmed}
            <span class="note-meta" data-testid="proposal-confirmed">confirmed</span>
          {/if}
        </p>
      {/if}
      <FoldedLines folded={card.folded} />
      {#if card.heard !== undefined}<HeardBefore heard={card.heard} />{/if}

      {#if proposalArtifact !== undefined && card.owner === ownPeerId && choice.revealed}
        <form
          class="flex flex-col gap-2"
          data-testid="proposal-edit-form"
          data-note={card.noteId}
          onsubmit={(event) => {
            event.preventDefault();
            const text = editValue.trim();
            const driver = driverValue.trim();
            const reworded = text !== card.text;
            const reasoned = takesDriver && driver !== (card.driver ?? '');
            if (text === '' || (!reworded && !reasoned)) return;
            actions.dispatch(
              build.editNote(
                proposalArtifact.artifactId,
                card.noteId,
                text,
                undefined,
                reasoned ? { driver: driver === '' ? null : driver } : {},
              ),
            );
            editDraft = text;
            driverDraft = null;
          }}
        >
          <label class="min-w-0">
            <span class="sr-only">Amend proposal text for {card.text}</span>
            <textarea
              class="textarea textarea-sm w-full"
              rows="2"
              maxlength="2000"
              data-testid="proposal-edit-input"
              data-note={card.noteId}
              data-note-edit
              value={editValue}
              oninput={(event) => {
                editDraft = event.currentTarget.value;
              }}></textarea>
          </label>
          {#if takesDriver && editValue.trim() !== card.text}
            <!-- The reason goes on the record with the decision, so new words ask after it. -->
            <label class="flex min-w-0 flex-col gap-1 text-sm">
              {card.driver === undefined
                ? 'Why (optional)'
                : 'You changed the words. Does this reason still fit?'}
              <input
                type="text"
                class="input input-sm w-full"
                maxlength="280"
                data-testid="proposal-edit-driver"
                data-note={card.noteId}
                value={driverValue}
                oninput={(event) => {
                  driverDraft = event.currentTarget.value;
                }}
              />
            </label>
          {/if}
          <button
            type="submit"
            class="btn btn-sm btn-outline"
            data-testid="proposal-edit-save"
            data-note={card.noteId}
          >
            Save amended text
          </button>
        </form>
      {/if}

      {#if !watching}
        <div
          class="flex flex-wrap gap-2"
          role="group"
          aria-label="Verdict for {card.text}"
          data-participate={choice.readOnly === true ? undefined : ''}
        >
          {#each consentOptions(choice) as option (option.id)}
            {@const Glyph = optionGlyph(option.id)}
            <button
              type="button"
              class="note-choice verdict-option"
              aria-pressed={card.mine === option.id}
              disabled={choice.readOnly === true}
              data-testid="verdict-option"
              data-option={option.id}
              data-note={card.noteId}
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
                size={15}
                class={iconClass(option.id === 'agree' ? 'action' : 'negate')}
                aria-hidden="true"
              />
              {option.label}
            </button>
          {/each}
        </div>
      {/if}

      {#if choice.readOnly !== true && (card.mine === 'not-yet' || card.mine === 'object')}
        <form
          class="flex flex-wrap items-center gap-2"
          data-testid="verdict-reason-form"
          onsubmit={(event) => {
            event.preventDefault();
            const reason = reasonDraft.trim();
            if (reason === '' || card.mine === null) return;
            actions.dispatch(
              build.choose(choice.artifactId, card.noteId, card.mine, undefined, reason),
            );
            reasonDraft = '';
          }}
        >
          <label class="flex grow flex-col gap-1 text-sm">
            What would let you agree?
            <input
              class="input input-sm w-full"
              maxlength="500"
              data-testid="verdict-reason-input"
              bind:value={reasonDraft}
            />
          </label>
          <button type="submit" class="btn btn-sm btn-outline" data-testid="verdict-reason-save">
            Add reason
          </button>
        </form>
      {/if}

      <p class="verdict-outcome" data-testid="verdict-outcome" data-outcome={card.outcome}>
        <strong>{card.label}</strong>
        <span class="opacity-75"> · {card.detail}</span>
      </p>

      {#if choice.revealed && choice.hidden !== true}
        <ul class="flex flex-wrap gap-x-4 gap-y-1 text-sm" data-testid="verdict-tallies">
          {#each card.tallies as tally (tally.option)}
            <li data-testid="verdict-tally" data-option={tally.option}>
              {consentOptionLabel(tally.option, tally.label)}:
              <strong>{tally.count}</strong>
            </li>
          {/each}
        </ul>
        {#if card.lazyConsentNames.length > 0}
          <p class="text-sm" data-testid="verdict-lazy-consented">
            Counted as consent by the lazy-consent rule: {card.lazyConsentNames.join(', ')}.
          </p>
        {/if}
        {#if card.reasons.length > 0}
          <ul class="flex flex-col gap-0.5 text-sm" data-testid="verdict-reasons">
            {#each card.reasons as given (given.name)}
              <li data-testid="verdict-reason" data-option={given.option}>
                <strong>{given.name}</strong>
                ({consentOptionLabel(
                  given.option,
                  given.option === 'object' ? 'Object' : 'Not yet',
                )}): {given.reason}
              </li>
            {/each}
          </ul>
        {/if}
        {#if card.noAnswerNames.length > 0}
          <p class="text-sm opacity-80" data-testid="verdict-no-answer">
            No answer yet: {card.noAnswerNames.join(', ')}.
          </p>
        {/if}
        {#if card.superseded.length > 0}
          <ul class="flex flex-col gap-0.5 text-sm opacity-75" data-testid="verdict-superseded">
            {#each card.superseded as old (old.version)}
              <li>Version {old.version} tally (superseded): {old.summary || 'no verdicts'}</li>
            {/each}
          </ul>
        {/if}
      {/if}

      {#if card.outcome === 'awaiting' && card.owner === ownPeerId && !card.confirmed}
        <button
          type="button"
          class="btn btn-sm btn-outline"
          data-testid="confirm-proposal"
          data-note={card.noteId}
          onclick={() => actions.dispatch(build.confirmProposal(choice.of, card.noteId))}
        >
          Confirm amended text
        </button>
      {/if}

      {#if card.rework}
        <div class="verdict-rework" data-testid="verdict-rework" data-note={card.noteId}>
          {#if rework === undefined}
            <p class="text-sm opacity-75">
              {card.outcome === 'clarify'
                ? 'This proposal goes back to clarifying questions.'
                : 'Resolve it together: someone names what would meet the objection.'}
            </p>
          {:else}
            <p class="text-sm opacity-75">
              {card.outcome === 'clarify'
                ? 'This proposal goes back to clarifying questions; an amendment can also change it.'
                : 'Rework this card: attach an amendment note and choose a strategy.'}
            </p>
            {#if reworkNotes.length > 0}
              <ul class="flex flex-col gap-1" data-testid="rework-notes">
                {#each reworkNotes as note (note.noteId)}
                  {@const reworkSymbols = symbolsOf(note.text)}
                  <li class="note-unit">
                    <article
                      class="rework-note note-face panel-note"
                      data-testid="rework-note"
                      data-note={note.noteId}
                      data-note-id={note.noteId}
                      style:background={inkOfCard(note, view.roster)}
                      style:--tilt="{tiltOf(note.noteId ?? '')}deg"
                    >
                      <p class="note-text">
                        {#if reworkSymbols}
                          <span class="note-symbol" aria-hidden="true">
                            {reworkSymbols.join(' ')}
                          </span>
                          <span class="sr-only">{note.text}</span>
                        {:else}
                          {note.text}
                        {/if}
                      </p>
                      <footer class="note-foot">
                        <span class="note-author">
                          {note.ownerName}{#if note.relayedBy}
                            <RelayedBy name={note.relayedBy} />{/if}
                        </span>
                      </footer>
                      {#if strategyChoice !== undefined && !watching}
                        <div
                          class="note-strip"
                          role="group"
                          aria-label="Strategy for {note.text}"
                          data-testid="strategy-options"
                          data-note={note.noteId}
                        >
                          {#each strategyChoice.options as option (option.id)}
                            <button
                              type="button"
                              class="note-choice"
                              aria-pressed={strategyOf(strategyChoice, note.noteId ?? '') ===
                                option.id}
                              data-testid="strategy-option"
                              data-option={option.id}
                              data-note={note.noteId}
                              onclick={() =>
                                actions.dispatch(
                                  build.choose(
                                    strategyChoice.artifactId,
                                    note.noteId ?? '',
                                    strategyOf(strategyChoice, note.noteId ?? '') === option.id
                                      ? null
                                      : option.id,
                                  ),
                                )}
                            >
                              <Check size={14} aria-hidden="true" />
                              {option.label}
                            </button>
                          {/each}
                        </div>
                      {/if}
                    </article>
                  </li>
                {/each}
              </ul>
            {/if}
            {#if !watching}
              <form
                class="flex items-end gap-2"
                data-testid="rework-form"
                data-note={card.noteId}
                onsubmit={(event) => addRework(event, rework)}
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
                    data-note-composer={rework.artifactId}
                    bind:value={reworkDraft}></textarea>
                </label>
                <button
                  type="submit"
                  class="btn btn-primary btn-sm"
                  data-testid="rework-save"
                  disabled={reworkDraft.trim() === ''}
                >
                  Add amendment note
                </button>
              </form>
            {/if}
          {/if}
        </div>
      {/if}
    </div>
  </article>
</li>

<style>
  .verdict-card {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
  }
  .rework-note {
    min-width: 0;
  }
  .proposal-meta {
    margin: 0;
    font-size: 0.875rem;
    opacity: 0.8;
  }
  .note-meta {
    font-size: 0.75rem;
  }
  .verdict-outcome {
    margin: 0;
    font-size: 0.875rem;
  }
  .verdict-rework {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding-top: 0.5rem;
    border-top: 1px solid color-mix(in oklab, var(--color-ink-text) 18%, transparent);
  }
</style>
