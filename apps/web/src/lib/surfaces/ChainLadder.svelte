<script lang="ts">
  // The chain ladder (ADR 0035 §4): a self-attaching notes board drawn as a chain or tree in the
  // direction its `chain` layout declares. Each card can carry a "why?" card under it; the
  // declaration's `depth` caps how deep the chain may go, and the surface refuses the control
  // past that cap instead of letting the engine turn the gesture back.
  import { Plus } from '@lucide/svelte';

  import { colorIndexOf, NOTE_COLORS, tiltOf, type BoardCard } from './board';
  import {
    buildChainTree,
    canAddWhy,
    canAttachAt,
    chainDirection,
    lastCardIds,
    ownChainIds,
    type ChainNode,
  } from './chain';
  import { asPlacedCard, type SurfaceProps } from './props';
  import { briefly } from './template';

  let { view, ownPeerId, onSaveNote }: SurfaceProps = $props();

  /** The self-attaching notes declaration this step draws. */
  const declaration = $derived(
    view.artifacts.find(
      (artifact) => artifact.kind === 'notes' && artifact.attachTo === artifact.artifactId,
    ),
  );
  const artifactId = $derived(declaration?.artifactId);
  const maxDepth = $derived(declaration?.depth);
  const direction = $derived(chainDirection(view.surface?.layout));

  /** The live cards of the self-attaching artifact, in write order. */
  const cards = $derived(
    artifactId === undefined
      ? []
      : view.artifacts
          .filter((artifact) => artifact.artifactId === artifactId && artifact.kind === 'notes')
          .map(asPlacedCard)
          .filter((card): card is BoardCard => card !== null),
  );
  const tree = $derived(buildChainTree(cards, maxDepth));
  const readOnly = $derived(view.surface?.readOnly === true);
  const ownedIds = $derived(ownChainIds(tree, ownPeerId));
  const lastIds = $derived(lastCardIds(tree));
  const hasOwnRoot = $derived(tree.roots.some((root) => root.card.owner === ownPeerId));

  /** The card a why is being written for, and the draft text. */
  let whyFor = $state<string | null>(null);
  let whyDraft = $state('');
  let rootDraft = $state('');

  function startWhy(card: BoardCard): void {
    whyFor = card.noteId;
    whyDraft = '';
  }

  function cancelWhy(): void {
    whyFor = null;
    whyDraft = '';
  }

  function saveWhy(event: SubmitEvent, depth: number): void {
    event.preventDefault();
    const text = whyDraft.trim();
    if (text === '' || artifactId === undefined || whyFor === null) return;
    if (!canAttachAt(depth, maxDepth)) return;
    onSaveNote(artifactId, text, whyFor);
    whyFor = null;
    whyDraft = '';
  }

  function whyKey(event: KeyboardEvent): void {
    event.stopPropagation();
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      const form = (event.currentTarget as HTMLTextAreaElement).form;
      form?.requestSubmit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelWhy();
    }
  }

  function saveRoot(event: SubmitEvent): void {
    event.preventDefault();
    const text = rootDraft.trim();
    if (text === '' || artifactId === undefined) return;
    onSaveNote(artifactId, text);
    rootDraft = '';
  }

  function rootKey(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      (event.currentTarget as HTMLTextAreaElement).form?.requestSubmit();
    }
  }
</script>

{#snippet nodeCard(node: ChainNode)}
  {@const card = node.card}
  {@const owned = ownedIds.has(card.noteId)}
  {@const last = lastIds.has(card.noteId)}
  {@const canAdd = canAddWhy(node, {
    owned,
    readOnly,
    ...(maxDepth !== undefined ? { maxDepth } : {}),
  })}
  <article
    class="chain-card"
    class:chain-last={readOnly && last}
    data-testid="chain-card"
    data-note={card.noteId}
    data-owner={card.owner}
    data-depth={node.depth}
    data-last={readOnly && last ? 'true' : undefined}
    style:background={NOTE_COLORS[colorIndexOf(card.owner, view.roster)]}
    style:--tilt="{tiltOf(card.noteId)}deg"
  >
    <p class="chain-text" data-testid="chain-card-text">{card.text}</p>
    <footer class="chain-foot">
      <span class="chain-author">{card.ownerName}</span>
      <span class="chain-depth-tag" data-testid="chain-node-depth">{node.depth}</span>
    </footer>
    {#if canAdd}
      <div class="chain-actions">
        {#if whyFor === card.noteId}
          <form
            class="chain-form"
            onsubmit={(event) => saveWhy(event, node.depth)}
            data-testid="chain-why-form"
          >
            <label class="sr-only" for={`why-${card.noteId}`}>Why does this matter?</label>
            <textarea
              id={`why-${card.noteId}`}
              class="textarea textarea-sm w-full text-base"
              data-testid="chain-why-input"
              data-note={card.noteId}
              rows="1"
              maxlength="2000"
              placeholder="Why? Add the reason this matters…"
              bind:value={whyDraft}
              onkeydown={(event) => whyKey(event)}></textarea>
            <div class="chain-form-row">
              <button type="submit" class="btn btn-primary btn-xs" data-testid="chain-why-save">
                <Plus size={14} aria-hidden="true" /> Add why
              </button>
              <button type="button" class="btn btn-ghost btn-xs" onclick={cancelWhy}>
                Cancel
              </button>
            </div>
          </form>
        {:else}
          <button
            type="button"
            class="chain-why-btn"
            data-testid="chain-why"
            data-note={card.noteId}
            aria-label={`Why? Add a card under “${briefly(card.text)}”`}
            onclick={() => startWhy(card)}
          >
            Why?
          </button>
        {/if}
      </div>
    {:else if owned && last && !readOnly && maxDepth !== undefined && node.depth >= maxDepth}
      <p class="chain-limit" data-testid="chain-max">Deepest why · {maxDepth} of {maxDepth}</p>
    {/if}
    {#if readOnly && last}
      <p class="chain-read" data-testid="chain-read">Read this card to your partner</p>
    {/if}
  </article>
{/snippet}

{#snippet branch(node: ChainNode)}
  <li class="chain-node" data-layout-id={node.card.noteId}>
    {@render nodeCard(node)}
    {#if node.children.length > 0}
      <ul class="chain-children">
        {#each node.children as child (child.card.noteId)}
          {@render branch(child)}
        {/each}
      </ul>
    {/if}
  </li>
{/snippet}

{#if artifactId === undefined}
  <p class="chain-empty" data-testid="chain-empty">There is no chain to draw in this step.</p>
{:else}
  <section
    class="chain-ladder"
    data-testid="chain-ladder"
    data-direction={direction}
    aria-label="Why chain"
  >
    <header class="chain-head">
      <h2 class="chain-title">{declaration?.label ?? 'Why chain'}</h2>
      <p class="chain-depth" data-testid="chain-depth">
        {maxDepth === undefined ? `Depth ${tree.deepest}` : `Depth ${tree.deepest} of ${maxDepth}`}
      </p>
    </header>

    {#if readOnly}
      {#if tree.roots.length === 0}
        <p class="chain-empty" data-testid="chain-readonly-empty">No chains to read yet.</p>
      {/if}
    {:else if !hasOwnRoot}
      <form class="chain-root-form" onsubmit={saveRoot} data-testid="chain-root-form">
        <label class="sr-only" for="chain-root-input">Start the chain</label>
        <textarea
          id="chain-root-input"
          class="textarea w-full text-base"
          data-testid="chain-root-input"
          rows="2"
          maxlength="2000"
          placeholder="What are you here for? Enter to add your card…"
          bind:value={rootDraft}
          onkeydown={rootKey}></textarea>
        <button type="submit" class="btn btn-primary btn-sm" data-testid="chain-root-save">
          Add card
        </button>
      </form>
    {/if}
    {#if tree.roots.length > 0}
      <ul class="chain-tree">
        {#each tree.roots as root (root.card.noteId)}
          {@render branch(root)}
        {/each}
      </ul>
    {/if}
    {#if !readOnly && tree.roots.length > 0 && cards.length > 0}
      <p class="chain-hint" data-testid="chain-hint">
        Add a why under the last card of your chain.
      </p>
    {/if}
  </section>
{/if}

<style>
  .chain-ladder {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    height: 100%;
    min-height: 0;
    overflow: auto;
    padding: 0.5rem;
  }
  .chain-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 1rem;
    flex-wrap: wrap;
  }
  .chain-title {
    margin: 0;
    font-family: var(--font-display);
    font-size: clamp(1.4rem, 2.4vw, 2rem);
  }
  .chain-depth {
    margin: 0;
    font-size: 0.875rem;
    opacity: 0.75;
  }
  .chain-root-form {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.5rem;
    width: min(100%, 34rem);
  }
  .chain-tree,
  .chain-children {
    display: flex;
    flex-direction: row;
    align-items: flex-start;
    gap: 0.75rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .chain-tree {
    flex-direction: column;
    align-items: center;
  }
  .chain-node {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
  }
  /* Children below the parent when growing down, above when growing up, to the left otherwise. */
  .chain-ladder[data-direction='up'] .chain-node {
    flex-direction: column-reverse;
  }
  .chain-ladder[data-direction='left'] .chain-node {
    flex-direction: row-reverse;
    align-items: center;
  }
  .chain-ladder[data-direction='left'] .chain-children {
    flex-direction: column;
  }
  .chain-ladder[data-direction='left'] .chain-tree {
    flex-direction: row;
    align-items: center;
  }
  .chain-children {
    position: relative;
    padding-top: 0.4rem;
  }
  .chain-ladder[data-direction='up'] .chain-children {
    padding-top: 0;
    padding-bottom: 0.4rem;
  }
  .chain-card {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    width: clamp(11rem, 18vw, 15rem);
    max-width: 100%;
    padding: 0.8rem 0.9rem 0.55rem;
    border-radius: 0.9rem;
    color: var(--color-ink-text);
    rotate: var(--tilt, 0deg);
    box-shadow: var(--shadow-paper);
    overflow-wrap: anywhere;
  }
  .chain-text {
    margin: 0;
    font-size: 1rem;
    line-height: 1.35;
    font-weight: 600;
  }
  .chain-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    font-size: 0.75rem;
    opacity: 0.8;
  }
  .chain-depth-tag {
    font-variant-numeric: tabular-nums;
    border: 1px solid currentColor;
    border-radius: 999px;
    padding: 0 0.4rem;
    opacity: 0.8;
  }
  .chain-actions {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }
  .chain-why-btn {
    align-self: flex-start;
    padding: 0.15rem 0.55rem;
    border: 1px solid color-mix(in oklab, var(--color-ink-text) 45%, transparent);
    border-radius: 999px;
    background: color-mix(in oklab, white 30%, transparent);
    color: var(--color-ink-text);
    font-size: 0.78rem;
    font-weight: 700;
    cursor: pointer;
  }
  .chain-why-btn:hover,
  .chain-why-btn:focus-visible {
    background: color-mix(in oklab, white 55%, transparent);
  }
  .chain-form {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }
  .chain-form .textarea {
    background: color-mix(in oklab, white 80%, transparent);
    color: var(--color-ink-text);
  }
  .chain-form-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }
  .chain-limit {
    margin: 0;
    font-size: 0.72rem;
    font-weight: 600;
    opacity: 0.75;
  }
  .chain-card.chain-last {
    outline: 2px solid var(--color-primary, var(--color-accent));
    outline-offset: 2px;
  }
  .chain-read {
    margin: 0;
    font-size: 0.78rem;
    font-weight: 700;
  }
  .chain-hint,
  .chain-empty {
    margin: 0;
    font-size: 0.875rem;
    opacity: 0.72;
  }
  @media (max-width: 40rem) {
    .chain-tree,
    .chain-children {
      flex-wrap: wrap;
      justify-content: center;
    }
  }
</style>
