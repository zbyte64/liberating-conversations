<script lang="ts">
  // The fixed board's cards: either the list (one ZonePrompt per declared zone, the unplaced
  // cards first with their composer: the column view, or a diagram too small for its cards) or
  // the diagram view (the NoteBoard over the board art, with its zoom control). The board
  // decides which zones a card belongs to and which snippets decorate its cards; this component
  // lays the boards out. On the diagram it measures each placed card's box and reports it, so
  // the board can spread them clear of each other.
  import type { FlowView } from '@libcon/agent-peer';
  import { untrack, type Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import type { Zone } from '@libcon/protocol';

  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import NoteBoard from './NoteBoard.svelte';
  import { audienceCue } from './audience';
  import type { BoardCard } from './board';
  import { composerWriterState } from '#lib/room/composer';
  import { briefly, type Place } from './template';
  import type { CardBox } from './template-layout';
  import { rungMark } from './ladder';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';
  import { getUndoContext } from '../ui/undo.svelte';

  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly addTo: { readonly id: string; readonly label: string };
    readonly displayItems: readonly BoardCard[];
    readonly declaredZones: readonly Zone[];
    readonly journal: boolean;
    readonly column: boolean;
    readonly aspect: number;
    readonly zoneOf: (card: BoardCard) => string | undefined;
    readonly clampPlace: (
      card: BoardCard,
      place: { readonly x: number; readonly y: number },
    ) => { readonly x: number; readonly y: number };
    readonly canMove: (card: BoardCard, x: number, y: number) => boolean;
    readonly moveRollback: { readonly id: number; readonly noteId?: string };
    readonly onMove: (card: BoardCard, x: number, y: number) => void;
    readonly cardExtras: Snippet<[BoardCard]>;
    readonly cardStrip: Snippet<[BoardCard]>;
    readonly backdropArt: Snippet;
    /** Each placed card's measured box and the gap kept around it, as board fractions. */
    readonly onMeasure: (sizes: ReadonlyMap<string, CardBox>, gap: Place) => void;
  }

  let {
    view,
    ownPeerId,
    addTo,
    displayItems,
    declaredZones,
    journal,
    column,
    aspect,
    zoneOf,
    clampPlace,
    canMove,
    moveRollback,
    onMove,
    cardExtras,
    cardStrip,
    backdropArt,
    onMeasure,
  }: Props = $props();

  const actions = useRoomActions();
  const undo = getUndoContext();
  let zoomed = $state(false);

  const cardsId = $derived(addTo.id);
  const audience = $derived(audienceCue(view, cardsId));
  const targetArtifact = $derived(
    view.artifacts.find((artifact) => artifact.artifactId === cardsId),
  );
  const writer = $derived(
    targetArtifact === undefined
      ? { disabled: false, hide: false }
      : composerWriterState({
          artifact: targetArtifact,
          ownPeerId,
          roleHolders: view.roleHolders,
          canFacilitate: view.canFacilitate,
          nameOf: (peer) => view.roster.find((member) => member.peer === peer)?.name ?? peer,
          openSeat: view.openSeats !== undefined,
        }),
  );
  const rungLabel = $derived(
    journal ? undefined : (stepId: string) => rungMark(view.structureSteps, stepId),
  );

  function editCard(card: BoardCard, text: string): void {
    undo?.push({
      label: `Undo: edit "${briefly(card.text)}"`,
      undo: () => actions.dispatch(build.editNote(card.artifactId, card.noteId, card.text)),
    });
    actions.dispatch(build.editNote(card.artifactId, card.noteId, text));
  }

  function deleteCard(card: BoardCard): void {
    actions.dispatch(build.deleteNote(card.artifactId, card.noteId));
  }

  /** Each placed card's box on the diagram as last measured, as board fractions. */
  let sizes: ReadonlyMap<string, CardBox> = new Map();
  let gap: Place = { x: 0, y: 0 };
  /** The board's size the boxes were measured at, in pixels. */
  let boardWidth = 0;
  let boardHeight = 0;

  /**
   * Measures the diagram's placed cards (face and strip) whenever one resizes or the cards
   * change. A card its reader has opened (its whole text, its hanging notes, an open field)
   * keeps its closed size, so opening it lifts it over its neighbours instead of moving them.
   * At one board size a card's box only grows: the layout changes what a strip holds (a pile's
   * count shows on its top card), and a box that shrank back would move the cards again.
   */
  const measurePlaced: Attachment<HTMLElement> = (frame) => {
    // A diagram drawn again (after the list) reports every card afresh.
    sizes = new Map();
    boardWidth = 0;
    boardHeight = 0;
    const resize = new ResizeObserver(() => measure());
    const mutate = new MutationObserver(() => {
      resize.disconnect();
      watch();
      measure();
    });
    function watch(): void {
      const board = frame.querySelector<HTMLElement>('.note-board.diagram');
      if (board === null) return;
      resize.observe(board);
      for (const unit of board.querySelectorAll<HTMLElement>(':scope > .placed')) {
        resize.observe(unit);
      }
    }
    function measure(): void {
      const board = frame.querySelector<HTMLElement>('.note-board.diagram');
      if (board === null || board.clientWidth === 0 || board.clientHeight === 0) return;
      const width = board.clientWidth;
      const height = board.clientHeight;
      const resized = width !== boardWidth || height !== boardHeight;
      boardWidth = width;
      boardHeight = height;
      const boxes: [string, CardBox][] = [];
      let changed = resized;
      for (const unit of board.querySelectorAll<HTMLElement>(':scope > .placed')) {
        const noteId =
          unit.dataset.stackRoot ??
          unit.dataset.note ??
          unit.querySelector<HTMLElement>('.sticky-note[data-note]')?.dataset.note;
        if (noteId === undefined) continue;
        const before = resized ? undefined : sizes.get(noteId);
        const opened = unit.matches(
          ':has([aria-expanded="true"], .note-edit-tools, [data-testid="first-step-input"])',
        );
        const box =
          opened && before !== undefined
            ? before
            : {
                width: Math.max(before?.width ?? 0, unit.offsetWidth / width),
                height: Math.max(before?.height ?? 0, unit.offsetHeight / height),
              };
        changed ||=
          before === undefined ||
          (box.width - before.width) * width > 0.5 ||
          (box.height - before.height) * height > 0.5;
        boxes.push([noteId, box]);
      }
      // A rem around each box: room for a framed card's hairline and a clear gap between cards.
      const rem = parseFloat(getComputedStyle(frame).fontSize) || 16;
      const nextGap = { x: rem / width, y: rem / height };
      if (Math.abs(nextGap.x - gap.x) > 1e-6 || Math.abs(nextGap.y - gap.y) > 1e-6) {
        changed = true;
      }
      if (!changed && boxes.length === sizes.size) return;
      sizes = new Map(boxes);
      gap = nextGap;
      onMeasure(sizes, gap);
    }
    // The first measure reports to the board: untracked, so the board's state is not read here.
    untrack(() => {
      watch();
      measure();
    });
    mutate.observe(frame, { childList: true, subtree: true });
    return () => {
      resize.disconnect();
      mutate.disconnect();
    };
  };

  /** A card put down on the diagram stays whole inside it: its measured box fits the board. */
  function clampInside(card: BoardCard, place: Place): Place {
    const wanted = clampPlace(card, place);
    const box = sizes.get(card.noteId);
    if (box === undefined) return wanted;
    return {
      x: Math.min(wanted.x, Math.max(0, 1 - box.width)),
      y: Math.min(wanted.y, Math.max(0, 1 - box.height)),
    };
  }
</script>

<!-- Listed outside the column view (a diagram too small for its cards), a card's place would
     pin it on the plain board: the list flows its cards instead. -->
{#snippet columnBoard(cards: BoardCard[], allowAdd: boolean)}
  <NoteBoard
    cards={viewPrefs.column ? cards : cards.map((card) => ({ ...card, pos: undefined }))}
    {ownPeerId}
    roster={view.roster}
    stepId={view.stepId}
    {rungLabel}
    audience={audience.audience}
    audienceLabel={audience.label}
    testId="template-cards"
    emptyText="No cards in this group yet."
    composerArtifact={cardsId}
    composerPlaceholder="Write to {addTo.label}…"
    composerDisabled={writer.disabled}
    composerDisabledLabel={writer.label}
    onAdd={allowAdd && !writer.hide ? (text) => actions.saveNote(cardsId, text) : undefined}
    onEdit={editCard}
    onDelete={deleteCard}
    {cardExtras}
    {cardStrip}
  />
{/snippet}

{#if column}
  {@const unplacedCards = displayItems.filter((card) => zoneOf(card) === undefined)}
  <!-- The cards waiting for a place come first, with the composer: that is where the step
       starts, and each card moves down into its zone with "Move to…". -->
  <div class="template-column" data-testid="template-column">
    <div class="prompt-stack" data-testid="template-zone" data-zone="unplaced">
      <ZonePrompt
        structureId={view.structureId}
        groupId="unplaced"
        label="Not placed yet"
        prompt="Write a card here, then use Move to… to give it a place."
        count={unplacedCards.length}
        noun="card"
      />
      {@render columnBoard(unplacedCards, true)}
    </div>
    {#each declaredZones as zone (zone.id)}
      {@const cards = displayItems.filter((card) => zoneOf(card) === zone.id)}
      <div class="prompt-stack" data-testid="template-zone" data-zone={zone.id}>
        <ZonePrompt
          structureId={view.structureId}
          groupId={zone.id}
          label={zone.label.replace(/\n/g, ' ')}
          prompt={zone.prompt}
          count={cards.length}
          noun="card"
        />
        {@render columnBoard(cards, false)}
      </div>
    {/each}
  </div>
{:else}
  <div class="template-frame" class:zoomed style:--board-aspect={aspect} {@attach measurePlaced}>
    <div class="zoom-row">
      <button
        type="button"
        class="btn btn-sm btn-ghost"
        aria-pressed={zoomed}
        data-testid="diagram-zoom"
        onclick={() => (zoomed = !zoomed)}
      >
        {zoomed ? 'Fit to screen' : 'Zoom in'}
      </button>
      {#if zoomed}<span class="zoom-cue">Scroll sideways for more.</span>{/if}
    </div>
    <NoteBoard
      cards={displayItems}
      {ownPeerId}
      roster={view.roster}
      stepId={view.stepId}
      {rungLabel}
      audience={audience.audience}
      audienceLabel={audience.label}
      testId="template-cards"
      emptyText="Write your first card, then drag it to where it sits on the diagram."
      trayHint="Drag each card to where it sits on the diagram."
      composerArtifact={cardsId}
      composerPlaceholder="Write to {addTo.label}…"
      composerDisabled={writer.disabled}
      composerDisabledLabel={writer.label}
      onAdd={writer.hide ? undefined : (text) => actions.saveNote(cardsId, text)}
      onEdit={editCard}
      clampPlace={clampInside}
      {canMove}
      {moveRollback}
      {onMove}
      onDelete={deleteCard}
      {cardExtras}
      {cardStrip}
    >
      {#snippet backdrop()}
        {@render backdropArt()}
      {/snippet}
    </NoteBoard>
  </div>
{/if}
