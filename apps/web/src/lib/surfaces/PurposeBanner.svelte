<script lang="ts">
  // The one card the facilitator writes, pinned above a step's board: the purpose (Min Specs),
  // the worst result (Creative Destruction) or the challenge (25/10). Shown only when the step
  // declares it. The facilitator can set it, and can edit or clear a value that arrived
  // carried from an earlier structure; everyone else waits or reads it.
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';
  import { inkOfCard, tiltOf } from './board';
  import type { SurfaceProps } from './props';

  const actions = useRoomActions();

  type Props = Pick<SurfaceProps, 'view'> & {
    /** The artifact id of the pinned card (`purpose`, `worst`, `challenge`, `role`). */
    artifactId: string;
    /** True when the artifact is pinned above the board outside a surface declaration. */
    pinnedArtifact?: boolean;
    /** True when the card is carried read-only: show it, but never offer edits or clearing. */
    readOnly?: boolean;
    /** Test-id prefix: `<prefix>-banner`, `-form`, `-input`, `-save`, `-waiting`. */
    prefix: string;
    /** The label before the pinned text, e.g. "Purpose:". */
    label: string;
    /** The form's label, asked of the facilitator. */
    prompt: string;
    /** What everyone else reads while the facilitator has not written it yet. */
    waiting: string;
    saveLabel: string;
    /** Offer the Clear control for carried cards (off where a card is not this person's to clear). */
    clearable?: boolean;
  };

  let {
    view,
    artifactId,
    pinnedArtifact = false,
    readOnly = false,
    prefix,
    label,
    prompt,
    waiting,
    saveLabel,
    clearable = true,
  }: Props = $props();

  const declared = $derived(pinnedArtifact || (view.surface?.artifacts ?? []).includes(artifactId));
  const canEdit = $derived(view.canFacilitate && !readOnly);
  const candidates = $derived(
    view.artifacts.filter((a) => a.artifactId === artifactId && a.text !== ''),
  );
  // Several cards can arrive carried (one per author of an earlier structure's notes); the
  // facilitator's newest value is the one pinned.
  const pinned = $derived(candidates.at(-1));
  let draft = $state('');
  let editing = $state(false);

  function save(event: SubmitEvent): void {
    event.preventDefault();
    const text = draft.trim();
    if (text === '') return;
    if (pinned?.noteId !== undefined) {
      actions.dispatch(build.editNote(artifactId, pinned.noteId, text));
    } else {
      actions.saveNote(artifactId, text);
    }
    draft = '';
    editing = false;
  }

  function startEdit(): void {
    draft = pinned?.text ?? '';
    editing = true;
  }

  function cancel(): void {
    draft = '';
    editing = false;
  }

  function clear(): void {
    for (const value of candidates) {
      if (value.noteId !== undefined) actions.dispatch(build.deleteNote(artifactId, value.noteId));
    }
    draft = '';
    editing = false;
  }
</script>

{#if declared}
  {#if pinned !== undefined}
    {#if editing && canEdit}
      <form class="purpose-form" data-testid="{prefix}-form" onsubmit={save}>
        <label for="{prefix}-input">{prompt}</label>
        <textarea
          id="{prefix}-input"
          class="textarea"
          data-testid="{prefix}-input"
          data-note-edit
          rows="2"
          maxlength="2000"
          bind:value={draft}></textarea>
        <div class="purpose-actions">
          <button
            type="submit"
            class="btn btn-primary"
            data-testid="{prefix}-save"
            disabled={draft.trim() === ''}
          >
            {saveLabel}
          </button>
          <button
            type="button"
            class="btn btn-ghost"
            data-testid="{prefix}-cancel"
            onclick={cancel}
          >
            Cancel
          </button>
        </div>
      </form>
    {:else}
      <div class="purpose-pinned">
        <article
          class="purpose-banner note-face"
          style:background={inkOfCard(pinned, view.roster)}
          style:--tilt="{tiltOf(pinned.noteId ?? artifactId)}deg"
        >
          <p class="purpose-text note-text" data-testid="{prefix}-banner">
            <span class="purpose-label">{label}</span>
            {pinned.text}
          </p>
          <footer class="note-foot">
            <span class="note-author">{pinned.ownerName}</span>
          </footer>
        </article>
        {#if canEdit}
          <div class="purpose-actions">
            {#if pinned.noteId !== undefined}
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                data-testid="{prefix}-edit"
                onclick={startEdit}
              >
                Edit
              </button>
            {/if}
            {#if clearable && candidates.length > 0}
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                data-testid="{prefix}-clear"
                onclick={clear}
              >
                Clear
              </button>
            {/if}
          </div>
        {/if}
      </div>
    {/if}
  {:else if canEdit}
    <form class="purpose-form" data-testid="{prefix}-form" onsubmit={save}>
      <label for="{prefix}-input">{prompt}</label>
      <textarea
        id="{prefix}-input"
        class="textarea"
        data-testid="{prefix}-input"
        data-note-composer={artifactId}
        rows="2"
        maxlength="2000"
        bind:value={draft}></textarea>
      <button
        type="submit"
        class="btn btn-primary"
        data-testid="{prefix}-save"
        disabled={draft.trim() === ''}
      >
        {saveLabel}
      </button>
    </form>
  {:else}
    <p class="purpose-waiting" data-testid="{prefix}-waiting">{waiting}</p>
  {/if}
{/if}

<style>
  .purpose-pinned {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .purpose-pinned .purpose-banner {
    flex: 1 1 18rem;
  }
  .purpose-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }
</style>
