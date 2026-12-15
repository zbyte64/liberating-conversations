<script lang="ts">
  // The one card the facilitator writes, pinned above a step's board: the purpose (Min Specs) or
  // the worst result (Creative Destruction). Shown only when the step declares it. The facilitator
  // gets the form until it is written; everyone else waits, then reads it.
  import type { SurfaceProps } from './props';

  type Props = Pick<SurfaceProps, 'view'> & {
    /** The artifact id of the pinned card (`purpose`, `worst`). */
    artifactId: string;
    /** Test-id prefix: `<prefix>-banner`, `-form`, `-input`, `-save`, `-waiting`. */
    prefix: string;
    /** The label before the pinned text, e.g. "Purpose:". */
    label: string;
    /** The form's label, asked of the facilitator. */
    prompt: string;
    /** What everyone else reads while the facilitator has not written it yet. */
    waiting: string;
    saveLabel: string;
    onSave: (text: string) => void;
  };

  let { view, artifactId, prefix, label, prompt, waiting, saveLabel, onSave }: Props = $props();

  const declared = $derived((view.surface?.artifacts ?? []).includes(artifactId));
  const pinned = $derived(view.artifacts.find((a) => a.artifactId === artifactId && a.text !== ''));
  let draft = $state('');

  function save(event: SubmitEvent): void {
    event.preventDefault();
    const text = draft.trim();
    if (text === '') return;
    onSave(text);
    draft = '';
  }
</script>

{#if declared}
  {#if pinned !== undefined}
    <p class="purpose-banner" data-testid="{prefix}-banner">
      <span class="purpose-label">{label}</span>
      {pinned.text}
    </p>
  {:else if view.canFacilitate}
    <form class="purpose-form" data-testid="{prefix}-form" onsubmit={save}>
      <label for="{prefix}-input">{prompt}</label>
      <textarea
        id="{prefix}-input"
        class="textarea"
        data-testid="{prefix}-input"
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
