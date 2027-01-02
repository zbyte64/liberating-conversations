<script lang="ts">
  // One proposal in the clarifying-questions or quick-reactions step: the proposal face, the
  // questions or reactions hanging on it, the replies under each question, and the composer
  // that adds another (from 48rem up; on a phone the list's one docked composer adds it).
  // Drafts live per card so a board of many proposals never shares one.
  import type { ArtifactView, FlowView } from '@libcon/agent-peer';
  import { untrack } from 'svelte';

  import AudienceTag from '#lib/surfaces/AudienceTag.svelte';
  import CardSource from '#lib/notes/CardSource.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { inkOfCard, tiltOf } from './board';
  import ConsentReasons from './ConsentReasons.svelte';
  import { effectiveTopicMeta } from './topics';
  import { attachedNotesOf } from './verdict-view';
  import DriverLine from './DriverLine.svelte';
  import HeardBefore from './HeardBefore.svelte';
  import FollowUpLine from './FollowUpLine.svelte';
  import FoldedLines from '#lib/notes/FoldedLines.svelte';
  import { isWatching } from '#lib/room/watching';
  import { useRoomActions } from '#lib/room-actions';

  interface Props {
    readonly view: FlowView;
    readonly card: ArtifactView;
    readonly attachedId: string;
    readonly isReactions: boolean;
    /** Whether this card shows its own composer for another question or reaction. */
    readonly canPost: boolean;
  }

  let { view, card, attachedId, isReactions, canPost }: Props = $props();

  const actions = useRoomActions();
  const notes = $derived(attachedNotesOf(view.artifacts, attachedId, card.noteId ?? ''));
  const topicMeta = $derived(
    card.topic === true
      ? effectiveTopicMeta(
          { outcome: card.outcome, timeBoxMinutes: card.timeBoxMinutes },
          view.topicDefaults,
        )
      : undefined,
  );
  /** In the column view this person's field comes before the notes already hung. */
  const column = $derived(viewPrefs.column);

  let attachDraft = $state('');
  let replyDrafts = $state<Record<string, string>>({});
  let previousStep = untrack(() => view.stepId);
  $effect(() => {
    if (view.stepId === previousStep) return;
    previousStep = view.stepId;
    attachDraft = '';
    replyDrafts = {};
  });

  function addAttached(event: SubmitEvent): void {
    event.preventDefault();
    const text = attachDraft.trim();
    if (text === '') return;
    actions.saveNote(attachedId, text, card.noteId ?? '');
    attachDraft = '';
  }

  function addReply(event: SubmitEvent, questionId: string): void {
    event.preventDefault();
    const text = (replyDrafts[questionId] ?? '').trim();
    if (text === '') return;
    actions.saveNote(attachedId, text, undefined, undefined, { replyTo: questionId });
    replyDrafts[questionId] = '';
  }
</script>

<!-- The Reply Rule: what hangs on the proposal (a question, a reaction) and the answers under a
  question are stickies in a stack under their note, never cards inside its face. -->
<li class="verdict-card" data-testid="attached-card" data-note={card.noteId}>
  <div class="note-stack">
    <article
      class="proposal-sheet note-face panel-note"
      data-note-id={card.noteId}
      style:background={inkOfCard(card, view.roster)}
      style:--tilt="{tiltOf(card.noteId ?? '')}deg"
    >
      <p class="proposal-text note-text" data-testid="verdict-card-text">
        {#if symbolsOf(card.text)}
          <span class="note-symbol" aria-hidden="true">{symbolsOf(card.text)?.join(' ')}</span>
          <span class="sr-only">{card.text}</span>
        {:else}
          {card.text}
        {/if}
      </p>
      {#if card.source !== undefined}
        <CardSource source={card.source} />
      {/if}
      <footer class="note-foot">
        <span class="note-author">{card.ownerName}</span>
      </footer>
      <div class="note-strip">
        {#if topicMeta !== undefined}
          <p class="proposal-meta" data-testid="proposal-topic-meta">{topicMeta}</p>
        {/if}
        {#if card.driver !== undefined}
          <DriverLine driver={card.driver} />
        {/if}
        {#if card.followUp !== undefined}
          <FollowUpLine followUp={card.followUp} />
        {/if}
        {#if card.review !== undefined || card.rule === 'lazy-consent'}
          <p class="flex basis-full flex-wrap gap-x-2 text-xs opacity-80">
            {#if card.review !== undefined}
              <span class="note-meta" data-testid="proposal-review-line">review {card.review}</span>
            {/if}
            {#if card.rule === 'lazy-consent'}
              <span class="note-meta" data-testid="proposal-rule-line">lazy-consent rule</span>
            {/if}
          </p>
        {/if}
        <FoldedLines folded={card.folded} />
        {#if card.heard !== undefined}<HeardBefore heard={card.heard} />{/if}
        {#if card.consentReasons !== undefined}
          <ConsentReasons reasons={card.consentReasons} />
        {/if}

        {#if canPost && column}
          {@render attachForm()}
        {/if}
      </div>
    </article>

    {#if notes.length > 0}
      <ul class="attached-stack" data-testid="attached-notes">
        {#each notes as entry (entry.note.noteId)}
          {@const noteSymbols = symbolsOf(entry.note.text)}
          <li class="note-stack">
            <article
              class="attached-note note-face"
              data-testid="attached-note"
              data-note={entry.note.noteId}
              data-note-id={entry.note.noteId}
              style:background={inkOfCard(entry.note, view.roster)}
              style:--tilt="{tiltOf(entry.note.noteId ?? '')}deg"
            >
              <p class="note-text">
                {#if noteSymbols}
                  <span class="note-symbol" aria-hidden="true">{noteSymbols.join(' ')}</span>
                  <span class="sr-only">{entry.note.text}</span>
                {:else}
                  {entry.note.text}
                {/if}
              </p>
              {#if entry.note.source !== undefined}
                <CardSource source={entry.note.source} />
              {/if}
              <footer class="note-foot">
                <span class="note-author">{entry.note.ownerName}</span>
                {#if entry.note.held}
                  <AudienceTag audience="you" />
                {/if}
              </footer>
            </article>
            {#if !isReactions}
              {#each entry.replies as reply (reply.noteId)}
                {@const replySymbols = symbolsOf(reply.text)}
                <article
                  class="attached-reply note-face"
                  data-testid="question-reply"
                  data-note={reply.noteId}
                  data-note-id={reply.noteId}
                  style:background={inkOfCard(reply, view.roster)}
                >
                  <p class="note-text">
                    {#if replySymbols}
                      <span class="note-symbol" aria-hidden="true">
                        {replySymbols.join(' ')}
                      </span>
                      <span class="sr-only">{reply.text}</span>
                    {:else}
                      {reply.text}
                    {/if}
                  </p>
                  {#if reply.source !== undefined}
                    <CardSource source={reply.source} />
                  {/if}
                  <footer class="note-foot">
                    <span class="note-author">{reply.ownerName}</span>
                  </footer>
                </article>
              {/each}
              {#if !isWatching(view)}
                <form
                  class="reply-form"
                  data-testid="reply-form"
                  data-note={entry.note.noteId}
                  onsubmit={(event) => addReply(event, entry.note.noteId ?? '')}
                >
                  <label class="min-w-0 flex-1">
                    <span class="sr-only">Answer {entry.note.text}</span>
                    <input
                      type="text"
                      class="input input-sm w-full"
                      placeholder="Answer the question…"
                      maxlength="2000"
                      data-testid="reply-input"
                      data-note-composer={attachedId}
                      bind:value={replyDrafts[entry.note.noteId ?? '']}
                    />
                  </label>
                  <button type="submit" class="btn btn-primary btn-sm" data-testid="reply-save">
                    Reply
                  </button>
                </form>
              {/if}
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </div>

  {#if canPost && !column}
    {@render attachForm()}
  {/if}
</li>

{#snippet attachForm()}
  <form
    class="flex items-end gap-2"
    data-testid="attached-form"
    data-note={card.noteId}
    onsubmit={addAttached}
  >
    <label class="min-w-0 flex-1">
      <span class="sr-only">
        {isReactions ? 'Reaction' : 'Question'} for {card.text}
      </span>
      <textarea
        class="textarea textarea-sm w-full"
        rows="2"
        maxlength="2000"
        placeholder={isReactions ? 'A few sentences on how it lands…' : 'What do you need to know?'}
        data-testid="attached-input"
        data-participate
        data-note={card.noteId}
        data-note-composer={attachedId}
        bind:value={attachDraft}></textarea>
    </label>
    <button
      type="submit"
      class="btn btn-primary btn-sm"
      data-testid="attached-save"
      disabled={attachDraft.trim() === ''}
    >
      {isReactions ? 'Add reaction' : 'Add question'}
    </button>
  </form>
{/snippet}

<style>
  .verdict-card {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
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
  .attached-stack {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0;
    list-style: none;
  }
  /* The answer field follows the stack's indent but not its overlap: it sits clear of the card. */
  .reply-form {
    display: flex;
    align-items: flex-end;
    gap: 0.5rem;
    margin-top: 0.25rem;
  }
</style>
