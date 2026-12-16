<script lang="ts">
  import { Plus } from '@lucide/svelte';
  import type { ArtifactView } from '@libcon/agent-peer';
  import type { StepVisibility } from '@libcon/structures';

  /**
   * The writing a running step asks for, set in the anchor under the prompt: one composer per
   * declared artifact that takes words (`notes`, `commitment`, `list`). A person has one answer
   * per `notes` or `commitment` artifact: saving again edits that answer in place, it never adds
   * a second one. The board shows what everybody wrote (`ArtifactPanels`).
   */
  interface Props {
    readonly artifacts: readonly ArtifactView[];
    readonly ownPeerId: string;
    readonly visibility: StepVisibility;
    readonly onSaveNote: (artifactId: string, text: string) => void;
    readonly onEditNote: (artifactId: string, noteId: string, text: string) => void;
  }

  let { artifacts, ownPeerId, visibility, onSaveNote, onEditNote }: Props = $props();

  const WRITABLE = new Set(['notes', 'commitment', 'list']);

  /** Each declared artifact that takes words, once, in declaration order. */
  const declared = $derived(
    artifacts.filter(
      (artifact, index) =>
        WRITABLE.has(artifact.kind) &&
        artifacts.findIndex((candidate) => candidate.artifactId === artifact.artifactId) === index,
    ),
  );

  /** What the person is typing, keyed by artifact id. */
  let drafts = $state<Record<string, string>>({});
  /** The artifact whose last submit was empty: say why nothing was saved. */
  let emptyFor = $state<string | null>(null);

  const AUDIENCE: Record<StepVisibility, string> = {
    all: 'Shared with the whole room.',
    group: 'Shared with your group.',
    'agents-excluded': 'Shared with the room. Agents do not see it.',
  };

  /** This person's own answer to a participant-scoped `notes` or `commitment` artifact, if any. */
  function mineOf(artifact: ArtifactView): ArtifactView | undefined {
    if (artifact.scope !== 'participant') return undefined;
    return artifacts.findLast(
      (candidate) =>
        candidate.artifactId === artifact.artifactId &&
        candidate.owner === ownPeerId &&
        candidate.text !== '',
    );
  }

  /** Enter posts, Shift+Enter makes a new line: the same composer gesture as every board. */
  function submitOnEnter(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    (event.currentTarget as HTMLTextAreaElement).form?.requestSubmit();
  }

  /** An answer is edited where it is written: its field holds the saved text until it changes. */
  $effect(() => {
    for (const artifact of declared) {
      const mine = artifact.kind === 'notes' ? mineOf(artifact) : undefined;
      if (mine && drafts[artifact.artifactId] === undefined)
        drafts[artifact.artifactId] = mine.text;
    }
  });

  function save(event: SubmitEvent, artifact: ArtifactView): void {
    event.preventDefault();
    const text = (drafts[artifact.artifactId] ?? '').trim();
    if (text === '') {
      emptyFor = artifact.artifactId;
      return;
    }
    emptyFor = null;
    if (artifact.kind !== 'notes') {
      onSaveNote(artifact.artifactId, text);
      drafts[artifact.artifactId] = '';
      return;
    }
    // A note answer stays in its field: the field is the answer, and saving again changes it.
    drafts[artifact.artifactId] = text;
    const mine = mineOf(artifact);
    if (mine?.text === text) return;
    if (mine?.noteId !== undefined) onEditNote(artifact.artifactId, mine.noteId, text);
    else onSaveNote(artifact.artifactId, text);
  }
</script>

{#each declared as artifact (artifact.artifactId)}
  {@const mine = artifact.kind === 'notes' ? mineOf(artifact) : undefined}
  {@const isNote = artifact.kind === 'notes'}
  <section class="flex min-w-0 flex-col gap-2" data-testid="step-composer">
    <h3 class="label-caps opacity-80">{artifact.label}</h3>

    <form onsubmit={(event) => save(event, artifact)} class="flex items-end gap-2">
      <label class="min-w-0 flex-1">
        <span class="sr-only">{artifact.label}</span>
        {#if artifact.kind === 'list'}
          <input
            class="input w-full text-base"
            type="text"
            placeholder="Add to the list… Enter to add"
            data-testid="artifact-input"
            data-artifact={artifact.artifactId}
            bind:value={drafts[artifact.artifactId]}
            maxlength="280"
          />
        {:else}
          <textarea
            class="textarea max-h-40 min-h-12 w-full [field-sizing:content] text-base"
            data-testid={isNote ? 'note-input' : 'artifact-input'}
            data-artifact={artifact.artifactId}
            placeholder={artifact.kind === 'commitment'
              ? 'My next step… Enter to save'
              : 'Write it… Enter to save'}
            bind:value={drafts[artifact.artifactId]}
            onkeydown={(event) => submitOnEnter(event)}
            maxlength="2000"
            rows="1"></textarea>
        {/if}
      </label>
      <button
        type="submit"
        class="btn btn-primary btn-circle"
        aria-label={artifact.kind === 'list' ? 'Add' : 'Save'}
        data-testid={isNote ? 'save-note' : 'artifact-save'}
      >
        <Plus size={20} aria-hidden="true" />
      </button>
    </form>
    {#if emptyFor === artifact.artifactId}
      <p class="text-sm text-error" role="alert" data-testid="composer-empty">
        Type something first. Enter saves it.
      </p>
    {/if}

    <p class="text-sm opacity-70" data-testid="step-audience">
      {#if mine && (drafts[artifact.artifactId] ?? '').trim() === mine.text}
        <span data-testid="answer-saved">Saved.</span>
      {:else if mine}
        <span>Enter saves the change.</span>
      {/if}
      {mine?.held ? 'Only you see this until a facilitator releases it.' : AUDIENCE[visibility]}
    </p>
  </section>
{/each}
