<script lang="ts">
  // The one card the facilitator writes, pinned above a step's board: the purpose (Min Specs),
  // the worst result (Creative Destruction) or the challenge (25/10). Shown only when the step
  // declares it. The facilitator sets it, and edits it by clicking the card's text (it turns
  // into the edit field on the card) or clears it with the × in the card's corner, a value that
  // arrived carried from an earlier structure too; everyone else waits or reads it.
  import { build } from '@libcon/engine';
  import { untrack } from 'svelte';

  import CardSource from '#lib/notes/CardSource.svelte';
  import FaceText from '#lib/notes/FaceText.svelte';
  import NoteReactions from '#lib/notes/NoteReactions.svelte';
  import NoteTear from '#lib/notes/NoteTear.svelte';
  import { noteTarget } from '#lib/prompt-answers';
  import { useRoomActions } from '#lib/room-actions';
  import PhoneFold from '#lib/ui/PhoneFold.svelte';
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
    /**
     * Test-id prefix: `<prefix>-banner` (the text), `-edit` (the face button), `-input` (the
     * field), `-form` and `-save` (the first write), `-clear` (the ×), `-waiting`.
     */
    prefix: string;
    /** The label before the pinned text, e.g. "Purpose:". */
    label: string;
    /** The form's label, asked of the facilitator. */
    prompt: string;
    /** What everyone else reads while the facilitator has not written it yet. */
    waiting: string;
    saveLabel: string;
    /** Offer the × clear glyph (off where a card is not this person's to clear). */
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
  // An unsent first value belongs to its sitting (`structureIndex:stepId:round`, like the step
  // composer's drafts): the banner stays mounted across the steps that show it, so a new
  // sitting clears the field rather than offering last step's words.
  const sitting = $derived(`${view.structureIndex}:${view.stepId}:${view.round}`);
  let draftSitting = untrack(() => sitting);
  $effect.pre(() => {
    if (sitting === draftSitting) return;
    draftSitting = sitting;
    draft = '';
  });
  /** What the card is, for its edit and clear names ("challenge"). */
  const subject = $derived(label.replace(/:$/, '').toLowerCase());

  /** The first value, from the form shown while nothing is pinned. */
  function save(event: SubmitEvent): void {
    event.preventDefault();
    const text = draft.trim();
    if (text === '') return;
    actions.saveNote(artifactId, text);
    draft = '';
  }

  function edit(text: string): void {
    if (pinned?.noteId !== undefined)
      actions.dispatch(build.editNote(artifactId, pinned.noteId, text));
  }

  function clear(): void {
    for (const value of candidates) {
      if (value.noteId !== undefined) actions.dispatch(build.deleteNote(artifactId, value.noteId));
    }
    draft = '';
  }
</script>

{#snippet pinnedLine(card: NonNullable<typeof pinned>)}
  <!-- Folded on a phone: the card as one tinted line, its label and its first words. -->
  <p
    class="purpose-line"
    data-testid="{prefix}-banner"
    style:background={inkOfCard(card, view.roster)}
  >
    <span class="purpose-line-lead">{label}</span>
    {card.text}
  </p>
{/snippet}

{#if declared}
  {#if pinned !== undefined}
    <PhoneFold label={`the ${subject}`} testId="{prefix}-fold">
      {#snippet summary()}
        {@render pinnedLine(pinned)}
      {/snippet}
      <article
        class="purpose-banner note-face"
        data-note-id={pinned.noteId}
        style:background={inkOfCard(pinned, view.roster)}
        style:--tilt="{tiltOf(pinned.noteId ?? artifactId)}deg"
      >
        <FaceText
          text={pinned.text}
          editable={canEdit && pinned.noteId !== undefined}
          label={subject}
          lead={label}
          textClass="purpose-text"
          textTestId="{prefix}-banner"
          editTestId="{prefix}-edit"
          inputTestId="{prefix}-input"
          onSave={edit}
          {...canEdit && clearable ? { onDelete: clear } : {}}
        />
        {#if pinned.source !== undefined}
          <CardSource source={pinned.source} />
        {/if}
        <footer class="note-foot">
          <span class="note-author">{pinned.ownerName}</span>
          {#if pinned.noteId !== undefined}
            <NoteReactions
              target={noteTarget(pinned.noteId)}
              about={`${pinned.ownerName}'s note`}
            />
          {/if}
        </footer>
        {#if canEdit && clearable}
          <NoteTear
            note={pinned.noteId}
            onTear={clear}
            testId="{prefix}-clear"
            label={`Clear the ${subject}`}
            tip="Clear"
          />
        {/if}
      </article>
    </PhoneFold>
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
  .purpose-banner {
    width: 100%;
  }
  .purpose-line {
    padding: 0.5rem 0.75rem;
    border-radius: var(--radius-field, 0.625rem);
    color: var(--color-ink-text);
    font-weight: 600;
  }
  .purpose-line-lead {
    margin-right: 0.4rem;
    font-size: 0.75rem;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
</style>
