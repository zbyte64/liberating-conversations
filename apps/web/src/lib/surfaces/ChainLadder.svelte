<script lang="ts">
  // The chain ladder (ADR 0035 §4): a self-attaching notes board drawn as a chain or tree in the
  // direction its surface option declares. Each card can carry a "why?" card under it; the
  // declaration's `depth` caps how deep the chain may go, and the surface refuses the control
  // past that cap instead of letting the engine turn the gesture back.
  import { Plus } from '@lucide/svelte';

  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { inkOfCard, tiltOf, type BoardCard } from './board';
  import { submitOnEnter } from './interaction/keyboard';
  import {
    buildChainTree,
    canAddWhy,
    canAttachAt,
    chainDirection,
    lastCardIds,
    ownChainIds,
    type ChainNode,
  } from './chain';
  import RelayedBy from '#lib/RelayedBy.svelte';
  import CardSource from '#lib/notes/CardSource.svelte';
  import { asPlacedCard, type SurfaceProps } from './props';
  import { briefly } from './template';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  let { view, ownPeerId }: SurfaceProps = $props();

  /** The self-attaching notes declaration this step draws. */
  const column = $derived(viewPrefs.column);
  const declaration = $derived(
    view.artifacts.find(
      (artifact) => artifact.kind === 'notes' && artifact.attachTo === artifact.artifactId,
    ),
  );
  const artifactId = $derived(declaration?.artifactId);
  const maxDepth = $derived(declaration?.depth);
  const direction = $derived(chainDirection(view.surface));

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
    actions.saveNote(artifactId, text, whyFor);
    whyFor = null;
    whyDraft = '';
  }

  function whyKey(event: KeyboardEvent): void {
    event.stopPropagation();
    if (submitOnEnter(event)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      cancelWhy();
    }
  }

  function saveRoot(event: SubmitEvent): void {
    event.preventDefault();
    const text = rootDraft.trim();
    if (text === '' || artifactId === undefined) return;
    actions.saveNote(artifactId, text);
    rootDraft = '';
  }
</script>

{#snippet nodeCard(node: ChainNode)}
  {@const card = node.card}
  {@const symbols = symbolsOf(card.text)}
  {@const owned = ownedIds.has(card.noteId)}
  {@const last = lastIds.has(card.noteId)}
  {@const canAdd = canAddWhy(node, {
    owned,
    readOnly,
    ...(maxDepth !== undefined ? { maxDepth } : {}),
  })}
  <div
    class="chain-unit note-unit"
    data-testid="chain-card"
    data-note={card.noteId}
    data-owner={card.owner}
    data-depth={node.depth}
  >
    <article
      class="chain-card note-face"
      class:chain-last={readOnly && owned && last}
      data-note-id={card.noteId}
      data-last={readOnly && owned && last ? 'true' : undefined}
      style:background={inkOfCard(card, view.roster)}
      style:--tilt="{tiltOf(card.noteId)}deg"
    >
      <p class="chain-text note-text" data-testid="chain-card-text">
        {#if symbols}
          <span class="note-symbol" aria-hidden="true">{symbols.join(' ')}</span>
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
        <RelayedBy name={card.relayedBy} />
        <span class="note-tag" data-testid="chain-node-depth">{node.depth}</span>
      </footer>
      {#if canAdd || (owned && last && !readOnly && maxDepth !== undefined && node.depth >= maxDepth) || (readOnly && owned && last)}
        <div class="note-strip chain-strip">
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
                    data-note-composer={artifactId}
                    rows="1"
                    maxlength="2000"
                    placeholder="Why? Add the reason this matters…"
                    bind:value={whyDraft}
                    onkeydown={(event) => whyKey(event)}></textarea>
                  <div class="chain-form-row">
                    <button
                      type="submit"
                      class="btn btn-primary btn-sm"
                      data-testid="chain-why-save"
                    >
                      <Plus size={14} aria-hidden="true" /> Add why
                    </button>
                    <button type="button" class="btn btn-sm" onclick={cancelWhy}>Cancel</button>
                  </div>
                </form>
              {:else}
                <button
                  type="button"
                  class="note-choice"
                  data-testid="chain-why"
                  data-note={card.noteId}
                  data-participate
                  aria-label={`Why? Add a card under “${briefly(card.text)}”`}
                  onclick={() => startWhy(card)}
                >
                  <Plus size={14} aria-hidden="true" />
                  Why?
                </button>
              {/if}
            </div>
          {/if}
          {#if owned && last && !readOnly && maxDepth !== undefined && node.depth >= maxDepth}
            <p class="chain-limit" data-testid="chain-max">
              Deepest why · {maxDepth} of {maxDepth}
            </p>
          {/if}
          {#if readOnly && owned && last}
            <p class="chain-read" data-testid="chain-read">Read this card to your partner</p>
          {/if}
        </div>
      {/if}
    </article>
  </div>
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
    class:column-view={column}
    data-testid="chain-ladder"
    data-direction={direction}
    aria-label="Why chain"
  >
    <div class="prompt-stack">
      <ZonePrompt
        structureId={view.structureId}
        groupId={artifactId ?? 'whys'}
        label={declaration?.label ?? 'Why chain'}
        count={cards.length}
      />
      <p class="chain-depth" data-testid="chain-depth">
        {maxDepth === undefined ? `Depth ${tree.deepest}` : `Depth ${tree.deepest} of ${maxDepth}`}
      </p>
    </div>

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
          data-note-composer={artifactId}
          rows="2"
          maxlength="2000"
          placeholder={column
            ? 'What are you here for?'
            : 'What are you here for? Enter to add your card…'}
          bind:value={rootDraft}
          onkeydown={submitOnEnter}></textarea>
        <button type="submit" class="btn btn-primary btn-sm" data-testid="chain-root-save">
          Add card
        </button>
      </form>
    {/if}
    {#if tree.roots.length > 0}
      <ul class="chain-tree zone-columns">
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
  .chain-children {
    display: flex;
    flex-direction: row;
    align-items: flex-start;
    gap: 0.75rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  /* Each root heads its own vertical why chain; on a wide board the chains sit side by side as
     columns, and in the column view `.zone-columns` gives each root the column note width. */
  .chain-tree {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, calc(var(--note-w) + 1.5rem)), 1fr));
    align-items: start;
    gap: 1rem;
    margin: 0;
    padding: 0;
    list-style: none;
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
  .chain-children {
    position: relative;
    padding-top: 0.4rem;
  }
  .chain-ladder[data-direction='up'] .chain-children {
    padding-top: 0;
    padding-bottom: 0.4rem;
  }
  .chain-unit {
    width: var(--note-w);
    max-width: 100%;
    min-width: 0;
  }
  .chain-strip {
    width: 100%;
    margin-inline: 0;
  }
  .chain-card {
    width: 100%;
    max-width: 100%;
    min-height: var(--note-min-h);
  }
  .chain-text {
    min-width: 0;
  }
  .chain-actions {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    align-items: flex-start;
  }
  .chain-form {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }
  .chain-form-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }
  .chain-limit {
    margin: 0;
    font-size: 0.75rem;
    font-weight: 600;
    color: color-mix(in oklab, var(--color-base-content) 78%, transparent);
  }
  .chain-card.chain-last {
    outline: 2px solid var(--color-primary, var(--color-accent));
    outline-offset: 2px;
  }
  .chain-read {
    margin: 0;
    font-size: 0.75rem;
    font-weight: 700;
  }
  .chain-hint,
  .chain-empty {
    margin: 0;
    font-size: 0.875rem;
    opacity: 0.72;
  }
  /* Column view: every chain is a single vertical thread, reading order kept regardless of
     the board's direction, and cards take the full width. The roots sit side by side through
     `.zone-columns`. */
  .chain-ladder.column-view .chain-tree {
    align-items: start;
    gap: 0.75rem 1.25rem;
  }
  .chain-ladder.column-view .chain-children {
    flex-direction: column;
    align-items: stretch;
    gap: 0.6rem;
  }
  .chain-ladder.column-view .chain-node {
    align-items: stretch;
  }
  .chain-ladder.column-view .chain-unit {
    width: min(100%, var(--note-col-w));
    margin-inline: auto;
  }
  .chain-ladder.column-view .chain-card {
    width: 100%;
    min-height: var(--note-col-min-h);
  }
  .chain-ladder.column-view .chain-form .btn {
    min-height: 2.75rem;
  }
  .chain-ladder.column-view .chain-children {
    padding: 0 0 0 1rem;
  }
  @media (max-width: 40rem) {
    .chain-tree,
    .chain-children {
      flex-wrap: wrap;
      justify-content: center;
    }
  }
</style>
