<script lang="ts">
  // A fixed template (catalog §2, "Fixed template"; VISUAL_LIBRARIES.md §4.6): the step's
  // cards placed on a pre-drawn diagram. Ecocycle Planning, Agreement & Certainty and the
  // Critical Uncertainties scenario matrix all draw here.
  //
  // The diagram is drawn by rough.js under the template's fixed seed (`TemplateArt`), so every
  // peer sees the same hand-drawn wobble; it is loaded with this surface, not with the app.
  // Zones are invisible dnd-kit drop targets laid over the drawing. Where a card sits is its ordinary
  // `pos`, and which zones it is in is derived from it (`template.ts`), never stored: the
  // board shows everybody's cards where their authors put them, so placement disagreement is
  // visible, and a zone the step highlights lights up while a card sits in it. Placement is
  // the vote — there is no separate voting control.
  //
  // A step may declare several notes artifacts for its cards (the scenario and its strategies):
  // each card carries a small kind label, and a choice says which artifact a new card goes to.
  // A notes artifact with `attachTo` (Ecocycle's first steps, A&C's current approach, the
  // strategies' first steps) hangs a note on a card. On the scenario matrix a person's cards
  // stay in their group's quadrant, and the two axis titles come from the dots the group cast.

  import type { Attachment } from 'svelte/attachments';
  import { SvelteMap } from 'svelte/reactivity';

  import { asPlacedCard, type SurfaceProps } from './props';
  import type { BoardCard } from './board';
  import DropZone from './DropZone.svelte';
  import { rungMark } from './ladder';
  import { autoList } from './motion';
  import NoteBoard from './NoteBoard.svelte';
  import { axisTitles, clampToQuadrant, quadrantsOf } from './scenario';
  import TemplateArt from './TemplateArt.svelte';
  import { cardZones, occupiedZones, TEMPLATES, zoneBox, type Place } from './template';

  let { view, ownPeerId, onSaveNote, onEditNote, onMoveNote, onDeleteNote }: SurfaceProps =
    $props();

  const template = $derived(TEMPLATES[view.surface?.template ?? '']);
  const highlight = $derived(new Set(view.surface?.highlight ?? []));

  /**
   * Whose cards this board overlays: everybody's on a step the room shares, otherwise mine and
   * my group's (alone, my own Ecocycle; in pairs, the pair's). The view hands a person every
   * value; which neighbours a board shows is the surface's call, as on the merge ladder.
   */
  const shownOwner = (owner: string): boolean =>
    view.visibility === 'all' ||
    owner === ownPeerId ||
    (view.myGroup?.members.includes(owner) ?? false);

  const cardsOf = (artifactIds: readonly string[]): BoardCard[] =>
    view.artifacts
      .filter((artifact) => artifactIds.includes(artifact.artifactId) && shownOwner(artifact.owner))
      .map(asPlacedCard)
      .filter((card): card is BoardCard => card !== null);

  /** The notes artifacts that are cards of this board, in the order the step declares them. */
  const cardArtifacts = $derived.by(() => {
    const declared = view.surface?.artifacts;
    const labels = new SvelteMap<string, string>();
    for (const artifact of view.artifacts) {
      if (artifact.kind !== 'notes' || artifact.attachTo !== undefined) continue;
      if (declared !== undefined && !declared.includes(artifact.artifactId)) continue;
      if (!labels.has(artifact.artifactId)) labels.set(artifact.artifactId, artifact.label);
    }
    return [...labels].map(([id, label]) => ({ id, label }));
  });

  /** The artifact a new card goes to: the one chosen, else the step's last-declared card artifact. */
  let chosenArtifact = $state<string | undefined>(undefined);
  const addTo = $derived(
    cardArtifacts.find((artifact) => artifact.id === chosenArtifact) ?? cardArtifacts.at(-1),
  );

  /** The notes that hang on cards (`attachTo`), and the artifact whose cards they hang on. */
  const attach = $derived(
    view.artifacts.find((artifact) => artifact.kind === 'notes' && artifact.attachTo !== undefined),
  );

  const items = $derived(cardsOf(cardArtifacts.map((artifact) => artifact.id)));
  /** The first steps. Each renders on the card it hangs on; one whose card was torn off goes with it. */
  const firstSteps = $derived(cardsOf(attach ? [attach.artifactId] : []));

  const occupied = $derived(
    template
      ? occupiedZones(
          template,
          items.flatMap((card) => (card.pos ? [card.pos] : [])),
        )
      : new Set<string>(),
  );

  /** The two axis titles of a scenario matrix, from the votes the group cast. */
  const titles = $derived(
    view.surface?.axesFrom ? axisTitles(view.priorRungs, view.surface.axesFrom) : {},
  );

  /**
   * The scenario matrix's quadrants (scenario.ts). Only a step without a highlight places people
   * in quadrants; the strategies' "robust" step highlights a zone and lets anyone move a card.
   */
  const agents = $derived(
    new Set(view.roster.filter((member) => member.agent).map((member) => member.peer)),
  );
  const quadrants = $derived(quadrantsOf(view.groups, (peer) => agents.has(peer)));
  const myQuadrant = $derived(
    template?.id === 'scenario-matrix' && view.surface?.highlight === undefined
      ? quadrants.get(ownPeerId)
      : undefined,
  );

  /** The names of the people writing in a quadrant, for the quiet label beside its letter. */
  function namesIn(zoneId: string): string {
    return view.groups
      .filter((group) => group.members.some((peer) => quadrants.get(peer) === zoneId))
      .flatMap((group) => group.names)
      .join(', ');
  }

  /** Where my card goes: inside my quadrant on the scenario matrix, anywhere else otherwise. */
  function placedAt(x: number, y: number): Place {
    return myQuadrant === undefined ? { x, y } : clampToQuadrant({ x, y }, myQuadrant);
  }

  function inHighlight(card: BoardCard): boolean {
    if (!template || !card.pos) return false;
    return cardZones(template, card.pos).some((zone) => highlight.has(zone));
  }

  /** A first step may hang on this card: the step collects them, and the card is in a lit zone. */
  function canAttach(card: BoardCard): boolean {
    return attach !== undefined && (highlight.size === 0 || inHighlight(card));
  }

  /** The card a first step is being written for, and its draft. */
  let attachingTo = $state<string | null>(null);
  let stepDraft = $state('');

  function postStep(card: BoardCard): void {
    const text = stepDraft.trim();
    if (text === '' || !attach) return;
    onSaveNote(attach.artifactId, text, card.noteId);
    stepDraft = '';
    attachingTo = null;
  }

  function stepKey(event: KeyboardEvent, card: BoardCard): void {
    // The card's own keys (Enter edits, arrows move, Delete tears) stay off this field.
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      postStep(card);
    } else if (event.key === 'Escape') {
      attachingTo = null;
    }
  }

  const focusOnMount: Attachment<HTMLInputElement> = (node) => {
    node.focus();
  };
</script>

<section
  class="surface template-surface"
  data-testid="template-board"
  data-template={template?.id}
  aria-labelledby="template-board-heading"
>
  <h3 id="template-board-heading" class="sr-only">{template?.title ?? 'The board'}</h3>

  {#if template && addTo}
    {@const current = template}
    {@const cardsId = addTo.id}
    {#if cardArtifacts.length > 1}
      <div class="template-add-to" role="group" aria-label="Write new cards to">
        <span class="muted">Write to</span>
        {#each cardArtifacts as artifact (artifact.id)}
          <button
            type="button"
            class="add-to-choice"
            data-testid="add-to"
            data-artifact={artifact.id}
            aria-pressed={artifact.id === cardsId}
            onclick={() => (chosenArtifact = artifact.id)}
          >
            {artifact.label}
          </button>
        {/each}
      </div>
    {/if}
    <div class="template-frame" style:--board-aspect={current.aspect}>
      <NoteBoard
        cards={items}
        {ownPeerId}
        stepId={view.stepId}
        rungLabel={(stepId) => rungMark(view.structureSteps, stepId)}
        testId="template-cards"
        emptyText="Write your first card, then drag it to where it sits on the diagram."
        trayHint="Drag each card to where it sits on the diagram."
        composerPlaceholder="Write to {addTo.label}…"
        onAdd={(text) => onSaveNote(cardsId, text)}
        onEdit={(card, text) => onEditNote(card.artifactId, card.noteId, text)}
        clampPlace={(_card, place) => placedAt(place.x, place.y)}
        onMove={(card, x, y) => onMoveNote(card.artifactId, card.noteId, x, y)}
        onDelete={(card) => onDeleteNote(card.artifactId, card.noteId)}
      >
        {#snippet backdrop()}
          <TemplateArt drawing={current} slots={titles}>
            {#each current.zones as zone (zone.id)}
              <text
                class="template-label"
                class:spot={zone.role === 'spot'}
                x={zone.labelAt.x * 1000}
                y={(zone.labelAt.y * 1000) / current.aspect}
                text-anchor="middle"
              >
                {zone.label}
              </text>
              {#if namesIn(zone.id) !== ''}
                <text
                  class="template-members"
                  x={zone.labelAt.x * 1000}
                  y={((zone.labelAt.y + (zone.labelAt.y < 0.5 ? 0.06 : -0.06)) * 1000) /
                    current.aspect}
                  text-anchor="middle"
                >
                  {namesIn(zone.id)}
                </text>
              {/if}
            {/each}
          </TemplateArt>
          {#each current.zones as zone (zone.id)}
            {@const box = zoneBox(zone.shape)}
            {@const watched = highlight.has(zone.id)}
            {@const lit = watched && occupied.has(zone.id)}
            <DropZone
              id="zone:{zone.id}"
              priority={zone.layer ?? (zone.role === 'spot' ? 2 : 1)}
              class="template-zone {zone.role}{zone.shape.kind === 'ellipse'
                ? ' round'
                : ''}{watched ? ' watched' : ''}{lit ? ' lit' : ''}{zone.id === myQuadrant
                ? ' mine'
                : ''}"
              style="left: {box.left}%; top: {box.top}%; width: {box.width}%; height: {box.height}%"
              data-testid="template-zone"
              data-zone={zone.id}
              data-lit={lit}
              aria-hidden="true"
            />
          {/each}
        {/snippet}
        {#snippet cardAttachments(card)}
          {@const steps = firstSteps.filter((step) => step.attachedTo === card.noteId)}
          {#if cardArtifacts.length > 1}
            <span class="card-kind" data-artifact={card.artifactId}>
              {cardArtifacts.find((artifact) => artifact.id === card.artifactId)?.label ?? ''}
            </span>
          {/if}
          {#if attach && (steps.length > 0 || canAttach(card))}
            <ul class="first-steps" aria-label={attach.label} {@attach autoList}>
              {#each steps as step (step.noteId)}
                <li class="first-step" data-testid="first-step" data-note={step.noteId}>
                  <span class="first-step-text">{step.text}</span>
                  <span class="sticky-author">{step.ownerName}</span>
                  {#if step.owner === ownPeerId}
                    <button
                      type="button"
                      class="first-step-remove"
                      data-testid="first-step-remove"
                      aria-label="Remove this {attach.label.toLowerCase()}"
                      onkeydown={(event) => event.stopPropagation()}
                      onclick={(event) => {
                        event.stopPropagation();
                        onDeleteNote(step.artifactId, step.noteId);
                      }}
                    >
                      ×
                    </button>
                  {/if}
                </li>
              {/each}
            </ul>
            {#if canAttach(card)}
              {#if attachingTo === card.noteId}
                <input
                  class="first-step-input"
                  data-testid="first-step-input"
                  placeholder="{attach.label}… Enter adds it"
                  maxlength="2000"
                  bind:value={stepDraft}
                  onkeydown={(event) => stepKey(event, card)}
                  onclick={(event) => event.stopPropagation()}
                  onblur={() => {
                    if (stepDraft.trim() === '') attachingTo = null;
                  }}
                  {@attach focusOnMount}
                />
              {:else}
                <button
                  type="button"
                  class="first-step-add"
                  data-testid="first-step-add"
                  onkeydown={(event) => event.stopPropagation()}
                  onclick={(event) => {
                    event.stopPropagation();
                    attachingTo = card.noteId;
                    stepDraft = '';
                  }}
                >
                  + {attach.label}
                </button>
              {/if}
            {/if}
          {/if}
        {/snippet}
      </NoteBoard>
    </div>
  {:else}
    <p class="muted" data-testid="template-missing">This build cannot draw this step's diagram.</p>
  {/if}
</section>
