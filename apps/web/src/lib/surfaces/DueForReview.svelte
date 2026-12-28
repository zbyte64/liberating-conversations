<script lang="ts">
  // Kept side-board entries whose review date has come (ADR 0051). They sit in the side
  // boards drawer beside the open commitments, so a group sees what is due without the
  // facilitator or an agent deciding it for them. Setting the next review date or retiring an
  // entry are group acts: anyone admitted may do either, and the event log names who did.
  import type { DueReviewView } from '@libcon/agent-peer';
  import {
    boardControlKey,
    commitReviewDraft,
    requestRetire,
    reviewInputValue,
  } from './board-controls';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  interface Props {
    readonly reviews: readonly DueReviewView[];
  }

  let { reviews }: Props = $props();

  /** The new review date each due entry's form is set to, keyed by board id and note id. */
  let drafts = $state<Record<string, string>>({});
  /** The due entry whose Retire button has been armed and needs a second click. */
  let pendingRetire = $state<string | null>(null);

  function saveReview(boardId: string, noteId: string): void {
    commitReviewDraft(
      drafts,
      boardControlKey(boardId, noteId),
      boardId,
      noteId,
      (board, note, review) => actions.dispatch(build.setBoardReview(board, note, review)),
    );
  }

  function clickRetire(boardId: string, noteId: string): void {
    const result = requestRetire(pendingRetire, boardControlKey(boardId, noteId));
    pendingRetire = result.pending;
    if (result.confirmed) actions.dispatch(build.markBoardNote(boardId, noteId, 'retired'));
  }
</script>

{#if reviews.length > 0}
  <section
    class="flex flex-col gap-2 rounded-box bg-base-200 p-4"
    aria-labelledby="due-for-review-heading"
    data-testid="due-for-review"
  >
    <h3 id="due-for-review-heading" class="label-caps opacity-80">Due for review</h3>
    <p class="text-xs text-base-content/70">
      Kept entries whose review date has come. The group decides whether to keep the policy, set a
      new review date or retire it.
    </p>
    <ul class="flex flex-col gap-3">
      {#each reviews as review (review.removal !== undefined ? `removal:${review.removal.member}:${review.review}` : `${review.boardId}:${review.noteId}`)}
        {@const key = boardControlKey(review.boardId, review.noteId)}
        <li
          class="flex flex-col gap-1.5"
          data-testid="due-review"
          data-board={review.boardId}
          data-note={review.noteId}
          data-removal={review.removal !== undefined ? review.removal.member : undefined}
        >
          {#if review.removal !== undefined}
            <p class="note-text">{review.removal.name} is removed until {review.review}.</p>
            <p class="text-xs opacity-75">
              {review.removal.name} · removal review {review.review} (UTC)
            </p>
          {:else}
            <p class="note-text">{review.text}</p>
            <p class="text-xs opacity-75">
              {review.ownerName} · {review.boardLabel} · review {review.review} (UTC){#if review.reviewByName}
                · review set by {review.reviewByName}{/if}
            </p>
            <div class="flex flex-wrap items-end gap-2">
              <label class="flex flex-col gap-1">
                <span class="text-xs opacity-75">New review date (UTC)</span>
                <input
                  type="date"
                  class="input input-xs"
                  data-testid="due-review-date"
                  data-note={review.noteId}
                  title="New review date (UTC)"
                  value={reviewInputValue(drafts[key], review.review)}
                  oninput={(event) => (drafts[key] = event.currentTarget.value)}
                />
              </label>
              <button
                type="button"
                class="btn btn-xs"
                data-testid="due-review-save"
                disabled={drafts[key] === undefined}
                onclick={() => saveReview(review.boardId, review.noteId)}
              >
                Set review date (UTC)
              </button>
              {#if pendingRetire === key}
                <button
                  type="button"
                  class="btn btn-xs"
                  data-testid="due-review-retire-confirm"
                  onclick={() => clickRetire(review.boardId, review.noteId)}
                >
                  Confirm retire
                </button>
                <button
                  type="button"
                  class="btn btn-xs btn-ghost"
                  data-testid="due-review-retire-cancel"
                  onclick={() => (pendingRetire = null)}
                >
                  Cancel
                </button>
              {:else}
                <button
                  type="button"
                  class="btn btn-xs btn-ghost"
                  data-testid="due-review-retire"
                  onclick={() => clickRetire(review.boardId, review.noteId)}
                >
                  Retire
                </button>
              {/if}
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  </section>
{/if}
