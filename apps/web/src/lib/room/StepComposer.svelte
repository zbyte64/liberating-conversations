<script lang="ts">
  import { Plus } from '@lucide/svelte';
  import type { ArtifactView, FlowView } from '@libcon/agent-peer';
  import type { StepVisibility } from '@libcon/structures';

  /**
   * The writing a running step asks for, set in the anchor under the prompt: one composer per
   * declared artifact that takes words (`notes`, `commitment`, `list`). A person has one answer
   * per `notes` or `commitment` artifact: saving again edits that answer in place, it never adds
   * a second one. A slotted notes artifact picks its column with a slot picker, shows the
   * declaration's prefix before the cursor (ADR 0035 §8), and a commitment that asks for a date
   * offers an optional by-when input (ADR 0035 §11). In a build route the card handed to the
   * writer this round sits above the build composer and the new card hangs on it (ADR 0035 §9).
   * The board shows what everybody wrote (`ArtifactPanels`).
   */
  interface Props {
    readonly artifacts: readonly ArtifactView[];
    readonly ownPeerId: string;
    readonly visibility: StepVisibility;
    /** The step's routing, when it routes cards (`build` hangs new cards on the routed card). */
    readonly routing?: FlowView['routing'];
    /** The card dealt to this person in a routing round, or null when there were fewer cards. */
    readonly myCard?: FlowView['myCard'];
    readonly onSaveNote: (
      artifactId: string,
      text: string,
      attachedTo?: string,
      options?: { readonly slot?: string; readonly due?: string },
    ) => void;
    readonly onEditNote: (
      artifactId: string,
      noteId: string,
      text: string,
      attachedTo?: string,
    ) => void;
  }

  let { artifacts, ownPeerId, visibility, routing, myCard, onSaveNote, onEditNote }: Props =
    $props();

  const WRITABLE = new Set(['notes', 'commitment', 'list']);

  /** Each declared artifact that takes words, once, in declaration order. */
  const declared = $derived(
    artifacts.filter(
      (artifact, index) =>
        WRITABLE.has(artifact.kind) &&
        // In a build round the routed board is read-only: the handed card sits above the
        // build composer and the new card hangs on it.
        !(routing?.action === 'build' && artifact.artifactId === routing.of) &&
        artifacts.findIndex((candidate) => candidate.artifactId === artifact.artifactId) === index,
    ),
  );

  /** What the person is typing, keyed by artifact and (for slotted notes) slot. */
  let drafts = $state<Record<string, string>>({});
  /** The optional by-when date a commitment composer carries, keyed by artifact id. */
  let dueDrafts = $state<Record<string, string>>({});
  /** The slot selected in each slotted notes composer, keyed by artifact id. */
  let chosenSlots = $state<Record<string, string>>({});
  /** The artifact whose last submit was empty: say why nothing was saved. */
  let emptyFor = $state<string | null>(null);

  const AUDIENCE: Record<StepVisibility, string> = {
    all: 'Shared with the whole room.',
    group: 'Shared with your group.',
    'agents-excluded': 'Shared with the room. Agents do not see it.',
  };

  /** The selected slot of a slotted notes artifact, or undefined for any other artifact. */
  function slotIdOf(artifact: ArtifactView): string | undefined {
    if (artifact.kind !== 'notes' || artifact.slots === undefined || artifact.slots.length === 0) {
      return undefined;
    }
    return chosenSlots[artifact.artifactId] ?? artifact.slots[0]?.id;
  }

  /** The draft key: one draft per artifact, or per slot when the artifact is slotted. */
  function draftKey(artifact: ArtifactView, slotId: string | undefined): string {
    return `${artifact.artifactId}\u0000${slotId ?? ''}`;
  }

  /** The starter text shown before the cursor and stored at the front of the full sentence. */
  function prefixOf(artifact: ArtifactView, slotId: string | undefined): string {
    if (artifact.prefix === undefined && (artifact.slots === undefined || slotId === undefined)) {
      return '';
    }
    const slot = artifact.slots?.find((candidate) => candidate.id === slotId);
    return `${artifact.prefix ?? ''}${slot?.prefix ?? ''}`;
  }

  /** What the field holds when an existing saved sentence already starts with the prefix. */
  function tailOf(text: string, prefix: string): string {
    return prefix !== '' && text.startsWith(prefix) ? text.slice(prefix.length) : text;
  }

  /** The full sentence stored for what is currently typed, prefix included once. */
  function fullText(artifact: ArtifactView, tail: string): string {
    const slotId = slotIdOf(artifact);
    const prefix = prefixOf(artifact, slotId);
    const trimmed = tail.trim();
    if (prefix === '' || trimmed.startsWith(prefix)) return trimmed;
    return `${prefix}${trimmed}`;
  }

  /** This person's own answer to a participant-scoped `notes` artifact (not slotted), if any. */
  function mineOf(artifact: ArtifactView): ArtifactView | undefined {
    if (artifact.scope !== 'participant') return undefined;
    return artifacts.findLast(
      (candidate) =>
        candidate.artifactId === artifact.artifactId &&
        candidate.owner === ownPeerId &&
        candidate.text !== '' &&
        candidate.slot === undefined,
    );
  }

  /** This person's own card in one slot of a slotted notes artifact, if they wrote one. */
  function mineInSlot(artifact: ArtifactView, slotId: string): ArtifactView | undefined {
    if (artifact.scope !== 'participant') return undefined;
    return artifacts.findLast(
      (candidate) =>
        candidate.artifactId === artifact.artifactId &&
        candidate.owner === ownPeerId &&
        candidate.text !== '' &&
        candidate.slot === slotId,
    );
  }

  /** This person's own answer to a participant-scoped commitment, if any. */
  function myCommitmentOf(artifact: ArtifactView): ArtifactView | undefined {
    if (artifact.scope !== 'participant') return undefined;
    return artifacts.findLast(
      (candidate) =>
        candidate.artifactId === artifact.artifactId &&
        candidate.owner === ownPeerId &&
        candidate.text !== '',
    );
  }

  /**
   * The routed card a build artifact's composer hangs on: undefined for an ordinary artifact,
   * null when this person was handed no card (fewer cards than writers this round).
   */
  function buildCardOf(
    artifact: ArtifactView,
  ): { readonly noteId: string; readonly text: string } | null | undefined {
    if (
      routing?.action !== 'build' ||
      artifact.kind !== 'notes' ||
      artifact.attachTo !== routing.of
    ) {
      return undefined;
    }
    return myCard ?? null;
  }

  /**
   * The build this person wrote in this round, hanging on the card handed to them. A build
   * carried in from an earlier round keeps that round's card and is never edited here.
   */
  function roundBuildOf(
    artifact: ArtifactView,
    buildCard: { readonly noteId: string; readonly text: string } | null,
  ): ArtifactView | undefined {
    if (buildCard === null) return undefined;
    return artifacts.findLast(
      (candidate) =>
        candidate.artifactId === artifact.artifactId &&
        candidate.owner === ownPeerId &&
        candidate.kind === 'notes' &&
        candidate.text !== '' &&
        candidate.attachedTo === buildCard.noteId &&
        (candidate.bornStepId ?? candidate.stepId) === candidate.stepId,
    );
  }

  /** The card this composer edits for a notes artifact, following the selected slot. */
  function mineFor(artifact: ArtifactView, slotId: string | undefined): ArtifactView | undefined {
    const buildCard = buildCardOf(artifact);
    if (buildCard !== undefined) return roundBuildOf(artifact, buildCard);
    return slotId === undefined ? mineOf(artifact) : mineInSlot(artifact, slotId);
  }

  /** Enter posts, Shift+Enter makes a new line: the same composer gesture as every board. */
  function submitOnEnter(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    (event.currentTarget as HTMLTextAreaElement).form?.requestSubmit();
  }

  /** Switching slots loads this person's card for that slot into its own draft. */
  function changeSlot(artifact: ArtifactView, event: Event): void {
    const slotId = (event.currentTarget as HTMLSelectElement).value;
    chosenSlots[artifact.artifactId] = slotId;
    const key = draftKey(artifact, slotId);
    if (drafts[key] !== undefined) return;
    const mine = mineInSlot(artifact, slotId);
    drafts[key] = mine === undefined ? '' : tailOf(mine.text, prefixOf(artifact, slotId));
  }

  /** An answer is edited where it is written: its field holds the saved text until it changes. */
  $effect(() => {
    for (const artifact of declared) {
      const slotId = slotIdOf(artifact);
      const key = draftKey(artifact, slotId);
      if (artifact.kind === 'notes') {
        if (drafts[key] !== undefined) continue;
        const mine = mineFor(artifact, slotId);
        if (mine) drafts[key] = tailOf(mine.text, prefixOf(artifact, slotId));
      } else if (artifact.kind === 'commitment') {
        if (dueDrafts[artifact.artifactId] !== undefined) continue;
        const mine = myCommitmentOf(artifact);
        if (mine?.dueDate !== undefined) dueDrafts[artifact.artifactId] = mine.dueDate;
      }
    }
  });

  function save(event: SubmitEvent, artifact: ArtifactView): void {
    event.preventDefault();
    const buildCard = buildCardOf(artifact);
    if (buildCard === null) return;
    const slotId = slotIdOf(artifact);
    const key = draftKey(artifact, slotId);
    const typed = (drafts[key] ?? '').trim();
    if (typed === '') {
      emptyFor = artifact.artifactId;
      return;
    }
    emptyFor = null;
    const prefix = prefixOf(artifact, slotId);
    const text = prefix !== '' && !typed.startsWith(prefix) ? `${prefix}${typed}` : typed;
    if (artifact.kind === 'list') {
      onSaveNote(artifact.artifactId, typed);
      drafts[key] = '';
      return;
    }
    if (artifact.kind === 'commitment') {
      const due = (dueDrafts[artifact.artifactId] ?? '').trim();
      onSaveNote(artifact.artifactId, text, undefined, due !== '' ? { due } : undefined);
      drafts[key] = '';
      return;
    }
    // A note answer stays in its field: the field is the answer, and saving again changes it.
    drafts[key] = typed;
    const mine = mineFor(artifact, slotId);
    if (mine?.text === text) return;
    if (mine?.noteId !== undefined) {
      onEditNote(artifact.artifactId, mine.noteId, text, buildCard?.noteId);
    } else {
      onSaveNote(
        artifact.artifactId,
        text,
        buildCard?.noteId,
        slotId !== undefined ? { slot: slotId } : undefined,
      );
    }
  }
</script>

{#each declared as artifact (artifact.artifactId)}
  {@const slotId = slotIdOf(artifact)}
  {@const key = draftKey(artifact, slotId)}
  {@const prefix = prefixOf(artifact, slotId)}
  {@const mine = artifact.kind === 'notes' ? mineFor(artifact, slotId) : undefined}
  {@const isNote = artifact.kind === 'notes'}
  {@const buildCard = buildCardOf(artifact)}
  <section class="flex min-w-0 flex-col gap-2" data-testid="step-composer">
    <h3 class="label-caps opacity-80">{artifact.label}</h3>

    {#if artifact.kind === 'notes' && artifact.slots !== undefined && artifact.slots.length > 0}
      <label class="flex min-w-0 flex-col gap-1">
        <span class="label-caps opacity-70">Slot</span>
        <select
          class="select select-sm max-w-full"
          data-testid="note-slot"
          data-artifact={artifact.artifactId}
          value={slotId}
          onchange={(event) => changeSlot(artifact, event)}
        >
          {#each artifact.slots as slot (slot.id)}
            <option value={slot.id}>{slot.label}</option>
          {/each}
        </select>
      </label>
    {/if}

    {#if artifact.kind === 'commitment' && artifact.due === true}
      <label class="flex flex-col gap-1">
        <span class="label-caps opacity-70">By when (optional)</span>
        <input
          type="date"
          class="input input-sm w-auto self-start"
          data-testid="commitment-due-input"
          data-artifact={artifact.artifactId}
          bind:value={dueDrafts[artifact.artifactId]}
        />
      </label>
    {/if}

    {#if buildCard !== undefined}
      <section class="rounded-box bg-base-200 p-3" data-testid="build-card">
        <p class="label-caps opacity-80">The card handed to you this round</p>
        {#if buildCard === null}
          <p class="text-sm opacity-80" data-testid="build-card-empty">
            No card was handed to you this round; there were fewer cards than writers.
          </p>
        {:else}
          <p class="text-lg leading-snug font-semibold" data-testid="build-card-text">
            {buildCard.text}
          </p>
        {/if}
      </section>
    {/if}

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
            bind:value={drafts[key]}
            maxlength="280"
          />
        {:else}
          <span class="flex items-start gap-0">
            {#if prefix !== ''}
              <span
                class="self-start pt-3 pl-3 text-base leading-snug opacity-75 select-none"
                data-testid="composer-prefix"
              >
                {prefix}
              </span>
            {/if}
            <textarea
              class="textarea max-h-40 min-h-12 w-full grow [field-sizing:content] text-base"
              class:pl-1={prefix !== ''}
              data-testid={isNote ? 'note-input' : 'artifact-input'}
              data-artifact={artifact.artifactId}
              placeholder={buildCard !== undefined
                ? 'Build on the card above… Enter to save'
                : artifact.kind === 'commitment'
                  ? 'My next step… Enter to save'
                  : 'Write it… Enter to save'}
              disabled={buildCard === null}
              bind:value={drafts[key]}
              onkeydown={(event) => submitOnEnter(event)}
              maxlength="2000"
              rows="1"></textarea>
          </span>
        {/if}
      </label>
      <button
        type="submit"
        class="btn btn-primary btn-circle"
        aria-label={artifact.kind === 'list' ? 'Add' : 'Save'}
        data-testid={isNote ? 'save-note' : 'artifact-save'}
        disabled={buildCard === null}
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
      {#if mine && fullText(artifact, drafts[key] ?? '') === mine.text}
        <span data-testid="answer-saved">Saved.</span>
      {:else if mine}
        <span>Enter saves the change.</span>
      {/if}
      {mine?.held ? 'Only you see this until a facilitator releases it.' : AUDIENCE[visibility]}
    </p>
  </section>
{/each}
