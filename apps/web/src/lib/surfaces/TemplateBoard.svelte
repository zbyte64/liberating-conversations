<script lang="ts">
  // A fixed template (catalog §2, "Fixed template"; VISUAL_LIBRARIES.md §4.6): the step's
  // cards placed on a pre-drawn diagram. Ecocycle Planning is the first: two loops, four
  // phases, two traps.
  //
  // The diagram is drawn by rough.js under the template's fixed seed, so every peer sees the
  // same hand-drawn wobble; it is loaded with this surface, not with the app. Zones are
  // invisible dnd-kit drop targets laid over the drawing. Where a card sits is its ordinary
  // `pos`, and which zones it is in is derived from it (`template.ts`), never stored: the
  // board shows everybody's cards where their authors put them, so placement disagreement is
  // visible, and a zone the step highlights lights up while a card sits in it. Placement is
  // the vote — there is no separate voting control.
  //
  // A step that declares a notes artifact with `attachTo` (Ecocycle's first steps) lets a
  // person hang a note on a card: on a highlighted zone's cards only, when the step highlights
  // any. The notes ride on their card in the reserved first-step colour.

  import type { Attachment } from 'svelte/attachments';

  import { asPlacedCard, type SurfaceProps } from './props';
  import type { BoardCard } from './board';
  import DropZone from './DropZone.svelte';
  import { rungMark } from './ladder';
  import { autoList } from './motion';
  import NoteBoard from './NoteBoard.svelte';
  import { cardZones, occupiedZones, TEMPLATES, zoneBox } from './template';

  let { view, ownPeerId, onSaveNote, onEditNote, onMoveNote, onDeleteNote }: SurfaceProps =
    $props();

  const template = $derived(TEMPLATES[view.surface?.template ?? '']);
  const highlight = $derived(new Set(view.surface?.highlight ?? []));

  /** The notes that hang on cards (`attachTo`), and the artifact whose cards they hang on. */
  const attach = $derived(
    view.artifacts.find((artifact) => artifact.kind === 'notes' && artifact.attachTo !== undefined),
  );
  const itemsId = $derived(
    attach?.attachTo ??
      view.artifacts.find(
        (artifact) =>
          artifact.kind === 'notes' &&
          (view.surface?.artifacts?.includes(artifact.artifactId) ?? true),
      )?.artifactId,
  );

  /**
   * Whose cards this board overlays: everybody's on a step the room shares, otherwise mine and
   * my group's (alone, my own Ecocycle; in pairs, the pair's). The view hands a person every
   * value; which neighbours a board shows is the surface's call, as on the merge ladder.
   */
  const shownOwner = (owner: string): boolean =>
    view.visibility === 'all' ||
    owner === ownPeerId ||
    (view.myGroup?.members.includes(owner) ?? false);

  const cardsOf = (artifactId: string | undefined): BoardCard[] =>
    view.artifacts
      .filter((artifact) => artifact.artifactId === artifactId && shownOwner(artifact.owner))
      .map(asPlacedCard)
      .filter((card): card is BoardCard => card !== null);

  const items = $derived(cardsOf(itemsId));
  /** The first steps. Each renders on the card it hangs on; one whose card was torn off goes with it. */
  const firstSteps = $derived(cardsOf(attach?.artifactId));

  const occupied = $derived(
    template
      ? occupiedZones(
          template,
          items.flatMap((card) => (card.pos ? [card.pos] : [])),
        )
      : new Set<string>(),
  );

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

  // rough.js draws the template's strokes once per template, in a 1000-wide view box.
  let strokes = $state<{ d: string; width: number; dashed: boolean }[]>([]);
  $effect(() => {
    const current = template;
    if (!current) return;
    let live = true;
    void import('roughjs').then(({ default: rough }) => {
      if (!live) return;
      const generator = rough.generator();
      const height = 1000 / current.aspect;
      strokes = current.strokes.flatMap((stroke) => {
        const options = { seed: current.seed, roughness: 1.1, bowing: 1.2, strokeWidth: 2.5 };
        const drawable =
          stroke.kind === 'curve'
            ? generator.curve(
                stroke.points.map((point): [number, number] => [point.x * 1000, point.y * height]),
                options,
              )
            : generator.ellipse(
                stroke.cx * 1000,
                stroke.cy * height,
                stroke.rx * 2000,
                stroke.ry * 2 * height,
                options,
              );
        const dashed = stroke.kind === 'ellipse' && stroke.dashed === true;
        return generator
          .toPaths(drawable)
          .map((path) => ({ d: path.d, width: path.strokeWidth, dashed }));
      });
    });
    return () => {
      live = false;
    };
  });
</script>

<section
  class="surface template-surface"
  data-testid="template-board"
  data-template={template?.id}
  aria-labelledby="template-board-heading"
>
  <h3 id="template-board-heading" class="sr-only">{template?.title ?? 'The board'}</h3>

  {#if template && itemsId}
    {@const current = template}
    {@const cardsId = itemsId}
    <div class="template-frame" style:--board-aspect={current.aspect}>
      <NoteBoard
        cards={items}
        {ownPeerId}
        stepId={view.stepId}
        rungLabel={(stepId) => rungMark(view.structureSteps, stepId)}
        testId="template-cards"
        emptyText="Write your first card, then drag it to where it sits on the diagram."
        trayHint="Drag each card to where it sits on the diagram."
        onAdd={(text) => onSaveNote(cardsId, text)}
        onEdit={(card, text) => onEditNote(card.artifactId, card.noteId, text)}
        onMove={(card, x, y) => onMoveNote(card.artifactId, card.noteId, x, y)}
        onDelete={(card) => onDeleteNote(card.artifactId, card.noteId)}
      >
        {#snippet backdrop()}
          <svg
            class="template-art"
            viewBox="0 0 1000 {1000 / current.aspect}"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {#each strokes as stroke, index (index)}
              <path
                d={stroke.d}
                stroke-width={stroke.width}
                stroke-dasharray={stroke.dashed ? '10 8' : undefined}
              />
            {/each}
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
            {/each}
          </svg>
          {#each current.zones as zone (zone.id)}
            {@const box = zoneBox(zone.shape)}
            {@const watched = highlight.has(zone.id)}
            {@const lit = watched && occupied.has(zone.id)}
            <DropZone
              id="zone:{zone.id}"
              priority={zone.role === 'spot' ? 2 : 1}
              class="template-zone {zone.role}{zone.shape.kind === 'ellipse'
                ? ' round'
                : ''}{watched ? ' watched' : ''}{lit ? ' lit' : ''}"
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
          {#if steps.length > 0 || canAttach(card)}
            <ul class="first-steps" aria-label="First steps" {@attach autoList}>
              {#each steps as step (step.noteId)}
                <li class="first-step" data-testid="first-step" data-note={step.noteId}>
                  <span class="first-step-text">{step.text}</span>
                  <span class="sticky-author">{step.ownerName}</span>
                  {#if step.owner === ownPeerId}
                    <button
                      type="button"
                      class="first-step-remove"
                      data-testid="first-step-remove"
                      aria-label="Remove this first step"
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
                  placeholder="A first step… Enter adds it"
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
                  + First step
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
