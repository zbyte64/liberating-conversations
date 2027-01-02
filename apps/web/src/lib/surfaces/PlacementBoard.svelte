<script lang="ts">
  // The placement board (card placement; ADR 0035 §2, ADR 0040 §4). The step's SVG board is
  // drawn in a sandboxed frame, and every card in the placement's target notes board has a dot
  // on it. Each person drags or keyboard-moves their own dot per card; a group-scoped placement
  // has one shared dot any member may move. Dots map their per-axis fractions through the
  // board's own `data-axis` paths (`axisValueAt`/`axisPointAt`), so any board works. While the
  // placement is held, only my dots and how many people have placed show; after the reveal
  // every person's dot shows, with each axis's range and outliers in the card list beside it.
  import type { PlacementCardView, PlacementView } from '@libcon/agent-peer';
  import { untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';

  import { type SurfaceProps } from './props';
  import { sealedOf } from './sealed';
  import { createPlacementVoting } from './placement-voting.svelte';
  import PlacementCardRow from './PlacementCardRow.svelte';
  import PlacementColumnGroups from './PlacementColumnGroups.svelte';
  import PlacementField from './PlacementField.svelte';
  import PlacementKey from './PlacementKey.svelte';
  import PlacementPanelHeader from './PlacementPanelHeader.svelte';
  import PlacementPicks from './PlacementPicks.svelte';
  import PlacementTray from './PlacementTray.svelte';
  import PlacementVote from './PlacementVote.svelte';
  import PlacementWrite from './PlacementWrite.svelte';
  import { getUndoContext } from '../ui/undo.svelte';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { briefly, type Place } from './template';
  import SvgBoard from './SvgBoard.svelte';
  import { boardAspect } from './svg-board';
  import {
    axisPairOf,
    dotPoint,
    nudgeValues,
    PlacementQueue,
    samePlacementValues,
    valuesAt,
    type AxisPair,
    type PlacementMove,
  } from './placement';
  import {
    dotPoints,
    dotStackOffsets,
    placementColumns,
    valuesOnAxis,
    zoneMostChose,
    type PlacementDragGrip,
  } from './placement-layout';
  import { createBoardApi } from './interaction/board-api.svelte';
  import {
    axisPointAtValue,
    pointerInFrame,
    zoneCentre,
    zonesAtPoint,
  } from './interaction/hit-test';
  import { createPointerDrag } from './interaction/pointer-drag.svelte';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';
  import { isWatching } from '#lib/room/watching';
  import FoldPanel from '#lib/notes/FoldPanel.svelte';

  const actions = useRoomActions();

  let { view, ownPeerId }: SurfaceProps = $props();

  const column = $derived(viewPrefs.column);
  /** The card the key points at: pressed until pressed again, or under the pointer for now. */
  let heldCard = $state<string | null>(null);
  let hoveredCard = $state<string | null>(null);
  const pickedCard = $derived(hoveredCard ?? heldCard);
  function pick(noteId: string | null, held: boolean): void {
    if (!held) {
      hoveredCard = noteId;
      return;
    }
    heldCard = heldCard === noteId ? null : noteId;
    // The pointer still rests on the card: letting go of it must show.
    if (heldCard === null) hoveredCard = null;
  }
  const watching = $derived(isWatching(view));
  const board = $derived(view.surface?.board);
  const aspect = $derived(board === undefined ? undefined : boardAspect(board.svg));
  /** The board's imperative API and its readiness tick. */
  const boardApi = createBoardApi();
  /** The zones the step's notes artifacts declare (ADR 0040 §6), in declaration order. */
  const declaredZones = $derived.by(() => {
    if (board === undefined) return [];
    const declared = view.surface?.artifacts;
    const zones = new SvelteMap<string, { id: string; label: string; prompt?: string }>();
    for (const artifact of view.artifacts) {
      if (artifact.kind !== 'notes' || artifact.attachTo !== undefined) continue;
      if (declared !== undefined && !declared.includes(artifact.artifactId)) continue;
      for (const zone of artifact.zones ?? []) {
        if (!zones.has(zone.id)) {
          zones.set(zone.id, {
            id: zone.id,
            label: zone.label,
            ...(zone.prompt !== undefined ? { prompt: zone.prompt } : {}),
          });
        }
      }
    }
    return [...zones.values()];
  });
  const stack = getUndoContext();

  /** The step's dot vote (Impact & Effort Map's priority picks), when it declares one. */
  const voting = createPlacementVoting(() => view, actions);
  const votesId = $derived(voting.votesId);
  const sealedVotes = $derived(voting.sealedVotes);
  const votesRevealed = $derived(voting.votesRevealed);
  const votesLocked = $derived(voting.votesLocked);
  const voteBudget = $derived(voting.voteBudget);
  const { voteFor, castVote, rankedPicksFor } = voting;

  /** Bumped whenever the queue's pending moves change, so derived values re-read them. */
  let revision = $state(0);
  /**
   * Moves I just made and haven't seen echoed yet, so the dot never snaps back. Arrow keys
   * coalesce into one command after the presses stop (or on blur); a refused command drops its
   * pending move so the dot returns to the last accepted place.
   */
  const queue = new PlacementQueue({
    send: (move) => sendPending(move),
    onChange: () => {
      revision += 1;
    },
  });
  let dragFrame: HTMLElement | null = null;
  /** One pointer drag of one card's dot or tray chip; the payload carries where it came from. */
  const drag = createPointerDrag<PlacementDragGrip, PlacementDragGrip>({
    begin: (event, grip) => {
      queue.pause(grip.placement.artifactId, grip.card.noteId);
      const frame =
        event.currentTarget instanceof HTMLElement
          ? event.currentTarget.closest<HTMLElement>('[data-plane-frame]')
          : null;
      dragFrame = grip.fromTray
        ? frameFor(grip.placement.artifactId)
        : (frame ?? frameFor(grip.placement.artifactId));
      return grip;
    },
    move: (event, grip) => {
      if (dragFrame === null) dragFrame = frameFor(grip.placement.artifactId);
      if (dragFrame === null) return;
      const hit = pointerInFrame(event, dragFrame);
      if (hit === null) return;
      if (grip.fromTray && !hit.inside) return;
      const values = valuesAtPointer(event.clientX, event.clientY, grip.axes);
      if (values === undefined) return;
      queue.preview({
        artifactId: grip.placement.artifactId,
        noteId: grip.card.noteId,
        values,
      });
    },
    end: (_event, grip) => {
      const move = queue.get(grip.placement.artifactId, grip.card.noteId);
      dragFrame = null;
      if (move !== undefined) queue.flush(grip.placement.artifactId, grip.card.noteId);
    },
    cancel: (_event, grip) => {
      dragFrame = null;
      queue.drop(grip.placement.artifactId, grip.card.noteId);
    },
  });
  /** On a phone the plane fits the screen; zoomed, it keeps a readable size and scrolls. */
  let zoomed = $state(false);
  /** The plane's drawn size, so crowded dots are moved apart by what the eye sees. */
  let fieldSize = $state<{ readonly width: number; readonly height: number }>();
  /** The dot that has keyboard focus (or should get it after a move from the tray). */
  let focusedDot = $state<{ readonly artifactId: string; readonly noteId: string } | null>(null);
  /** True while a keyboard move from a tray chip still needs to land on its new dot. */
  let focusPending = false;

  function valuesOf(
    placement: PlacementView,
    card: PlacementCardView,
  ): Readonly<Record<string, number>> | undefined {
    void revision;
    return queue.get(placement.artifactId, card.noteId)?.values ?? card.mine ?? undefined;
  }

  let previousStepId = untrack(() => view.stepId);
  $effect(() => {
    const stepId = view.stepId;
    if (stepId === previousStepId) return;
    previousStepId = stepId;
    queue.clear();
    drag.reset();
    dragFrame = null;
    zoomed = false;
    focusedDot = null;
    focusPending = false;
  });

  $effect(() => () => queue.clear());

  $effect(() => {
    const placements = view.placements;
    queue.reconcile((move) => {
      const placement = placements.find((candidate) => candidate.artifactId === move.artifactId);
      const card = placement?.cards.find((candidate) => candidate.noteId === move.noteId);
      return card === undefined || samePlacementValues(card.mine, move.values);
    });
  });

  let seenRefusalId = untrack(() => view.refusalId);
  $effect(() => {
    const id = view.refusalId;
    if (id === seenRefusalId) return;
    seenRefusalId = id;
    const refused = view.refusedCommand;
    if (refused === null) return;
    const removed = queue.rollback(refused);
    if (removed === undefined) return;
    if (focusedDot?.artifactId === removed.artifactId && focusedDot.noteId === removed.noteId) {
      const placement = view.placements.find(
        (candidate) => candidate.artifactId === removed.artifactId,
      );
      const card = placement?.cards.find((candidate) => candidate.noteId === removed.noteId);
      if (card === undefined || card.mine === null) {
        focusedDot = null;
        focusPending = false;
      }
    }
  });

  $effect(() => {
    if (typeof window === 'undefined') return;
    // A click elsewhere (Next, a vote, another control) sends what the keyboard has shown
    // before the click's own command leaves, so a latest nudge never vanishes at the reveal.
    const flush = (): void => queue.flushQueued();
    window.addEventListener('pointerdown', flush, true);
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pointerdown', flush, true);
      window.removeEventListener('pagehide', flush);
    };
  });

  function sendPending(move: PlacementMove): void {
    const placement = view.placements.find((candidate) => candidate.artifactId === move.artifactId);
    const card = placement?.cards.find((candidate) => candidate.noteId === move.noteId);
    if (card === undefined) {
      queue.drop(move.artifactId, move.noteId);
      return;
    }
    const before = card.mine;
    if (samePlacementValues(before ?? null, move.values)) {
      queue.drop(move.artifactId, move.noteId);
      return;
    }
    actions.dispatch(build.placeCard(move.artifactId, move.noteId, move.values));
    stack?.push({
      label: `Undo: ${before === null ? 'place' : 'move'} "${briefly(card.text)}"`,
      undo: () => {
        queue.drop(move.artifactId, move.noteId);
        actions.dispatch(build.placeCard(move.artifactId, move.noteId, before));
      },
    });
  }

  function scopeOf(artifactId: string): 'participant' | 'group' {
    return (
      view.artifacts.find(
        (artifact) => artifact.artifactId === artifactId && artifact.kind === 'placement',
      )?.scope ?? 'participant'
    );
  }

  function ownOwnerOf(placement: PlacementView): string {
    const scope = scopeOf(placement.artifactId);
    return scope === 'group' ? (view.myGroup?.id ?? ownPeerId) : ownPeerId;
  }

  /** A dot's spot on the board, mapped through its axis paths; null before the frame loads. */
  function dotPlace(values: Readonly<Record<string, number>>, axes: AxisPair): Place | null {
    void boardApi.epoch;
    const svg = boardApi.api;
    if (svg === null) return null;
    return dotPoint(values, axes, (axis, value) => axisPointAtValue(svg, axis, value)) ?? null;
  }

  /** The placement values a pointer at page coordinates stands for, on the board's axis paths. */
  function valuesAtPointer(
    x: number,
    y: number,
    axes: AxisPair,
  ): Record<string, number> | undefined {
    const svg = boardApi.api;
    if (svg === null) return undefined;
    return valuesAt({ x, y }, axes, (axis, point) => svg.axisValueAt(axis, point.x, point.y));
  }

  /** Dots that share a place are nudged apart so each stays countable. */
  const dotOffsets = $derived.by(() => {
    void boardApi.epoch;
    if (board === undefined || boardApi.api === null) return new Map();
    return dotStackOffsets(
      dotPoints({
        placements: view.placements,
        ownOwnerOf,
        valuesOf: (placement, card) => valuesOf(placement, card),
        pointOf: (values, axes) => dotPlace(values, axes),
      }),
      fieldSize,
    );
  });

  function dotFor(artifactId: string, noteId: string): HTMLElement | null {
    return (
      [...document.querySelectorAll<HTMLElement>('[data-testid="placement-dot-mine"]')].find(
        (element) => element.dataset.note === noteId && element.dataset.artifact === artifactId,
      ) ?? null
    );
  }

  $effect(() => {
    // A guest's dot is replaced when the remote echo of a move arrives, dropping focus to
    // <body> between arrow presses. Put focus back on the same note's dot after the update.
    void view.placements;
    void revision;
    const wanted = focusedDot;
    if (wanted === null) return;
    const target = dotFor(wanted.artifactId, wanted.noteId);
    if (target === null) return;
    const active = document.activeElement;
    if (active === target || target.contains(active)) {
      focusPending = false;
      return;
    }
    const lost = active === null || active === document.body;
    if (!focusPending && !lost) {
      focusedDot = null;
      return;
    }
    focusPending = false;
    target.focus();
  });

  function isUnplaced(placement: PlacementView, card: PlacementCardView): boolean {
    if (valuesOf(placement, card) === undefined) return true;
    return (
      drag.dragging?.fromTray === true &&
      drag.dragging.placement.artifactId === placement.artifactId &&
      drag.dragging.card.noteId === card.noteId
    );
  }

  function frameFor(artifactId: string): HTMLElement | null {
    return (
      [...document.querySelectorAll<HTMLElement>('[data-plane-frame]')].find(
        (element) => element.dataset.planeFrame === artifactId,
      ) ?? null
    );
  }

  function keyOn(
    event: KeyboardEvent,
    placement: PlacementView,
    card: PlacementCardView,
    axes: AxisPair,
  ): void {
    const current = valuesOf(placement, card) ?? null;
    const moved = nudgeValues(current, axes, event.key, event.shiftKey);
    if (moved === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (samePlacementValues(current, moved.values)) return;
    const fromTray = current === null;
    queue.nudge({
      artifactId: placement.artifactId,
      noteId: card.noteId,
      values: moved.values,
    });
    if (fromTray) {
      focusedDot = { artifactId: placement.artifactId, noteId: card.noteId };
      focusPending = true;
    }
  }

  function blurMove(event: FocusEvent, placement: PlacementView, card: PlacementCardView): void {
    const next = event.relatedTarget;
    if (next instanceof Node) {
      const dot = dotFor(placement.artifactId, card.noteId);
      if (dot !== null && (dot === next || dot.contains(next))) return;
    }
    queue.flush(placement.artifactId, card.noteId);
  }

  function clearPlacement(placement: PlacementView, card: PlacementCardView): void {
    const before = card.mine;
    queue.drop(placement.artifactId, card.noteId);
    actions.dispatch(build.placeCard(placement.artifactId, card.noteId, null));
    if (before !== null) {
      stack?.push({
        label: `Undo: take "${briefly(card.text)}" off the plane`,
        undo: () => actions.dispatch(build.placeCard(placement.artifactId, card.noteId, before)),
      });
    }
  }

  /** Send one placement change through the queue, so it echoes, undoes and rolls back as a drag. */
  function commitValues(
    placement: PlacementView,
    card: PlacementCardView,
    values: Readonly<Record<string, number>>,
  ): void {
    const noteId = card.noteId;
    queue.preview({ artifactId: placement.artifactId, noteId, values });
    queue.flush(placement.artifactId, noteId);
  }

  /** The board value a zone's centre stands for (Impact & Effort's four quadrants). */
  function valuesAtZone(axes: AxisPair, zoneId: string): Record<string, number> | undefined {
    void boardApi.epoch;
    const svg = boardApi.api;
    if (svg === null) return undefined;
    const centre = zoneCentre(svg, zoneId);
    if (centre === null) return undefined;
    return valuesAt(centre, axes, (axis, point) =>
      svg === null ? null : svg.axisValueAt(axis, point.x, point.y),
    );
  }

  /** Move a card into a zone from the column view's menu, or take it off the plane. */
  function moveToZone(
    placement: PlacementView,
    card: PlacementCardView,
    axes: AxisPair,
    zoneId: string,
  ): void {
    if (zoneId === '') {
      if (card.mine !== null) clearPlacement(placement, card);
      return;
    }
    const values = valuesAtZone(axes, zoneId);
    if (values === undefined) return;
    commitValues(placement, card, values);
  }

  /** Set one axis value from a column-view slider, keeping the card's other axis values. */
  function moveAxis(
    placement: PlacementView,
    card: PlacementCardView,
    axisId: string,
    value: number,
  ): void {
    commitValues(
      placement,
      card,
      valuesOnAxis(placement.axes, valuesOf(placement, card), axisId, value),
    );
  }

  /** The zone a placed card's dot falls in, by hit-testing its point on the board. */
  function zoneOfCard(
    placement: PlacementView,
    card: PlacementCardView,
    axes: AxisPair,
  ): string | undefined {
    return zoneOfValues(valuesOf(placement, card), axes);
  }

  /** The declared zone a place on the axes falls in, once the board can measure it. */
  function zoneOfValues(
    values: Readonly<Record<string, number>> | undefined,
    axes: AxisPair,
  ): string | undefined {
    if (declaredZones.length === 0) return undefined;
    void boardApi.epoch;
    const svg = boardApi.api;
    if (values === undefined || svg === null) return undefined;
    const point = dotPoint(values, axes, (axis, value) => axisPointAtValue(svg, axis, value));
    if (point === undefined) return undefined;
    const hits = zonesAtPoint(svg, point);
    return declaredZones.find((zone) => hits.includes(zone.id))?.id;
  }

  /** The column view's groups for one placement: one per declared zone, then the unplaced. */
  function columnGroupsFor(placement: PlacementView) {
    const axes = axisPairOf(placement.axes);
    if (watching) {
      // Someone watching has no place of their own: a card stands where most agents put it.
      const most = (card: PlacementCardView): string | undefined =>
        zoneMostChose(card, (values) => zoneOfValues(values, axes));
      return placementColumns(
        placement.cards,
        (card) => most(card) !== undefined,
        declaredZones,
        most,
      );
    }
    return placementColumns(
      placement.cards,
      (card) => valuesOf(placement, card) !== undefined,
      declaredZones,
      (card) => zoneOfCard(placement, card, axes),
    );
  }
</script>

{#snippet voteRow(placement: PlacementView, card: PlacementCardView)}
  {#if votesId !== undefined}
    <PlacementVote
      {card}
      vote={voteFor(placement, card)}
      budget={voteBudget.budget}
      chipLabel={voteBudget.chipLabel}
      revealed={votesRevealed}
      locked={votesLocked}
      {watching}
      onCast={(remove) => castVote(placement, card, remove)}
    />
  {/if}
{/snippet}

<section
  class="placement-surface"
  class:column-view={column}
  data-testid="placement-board"
  aria-labelledby="placement-heading"
>
  <h2 id="placement-heading" class="sr-only">Place the cards on the plane</h2>

  {#if board === undefined}
    <p class="text-base-content/70" data-testid="placement-missing">
      This build cannot draw this step's plane.
    </p>
  {:else if view.placements.length === 0}
    <PlacementWrite {view} {ownPeerId} />
  {:else}
    {#if column && board !== undefined}
      <div class="column-probe" aria-hidden="true" inert>
        <SvgBoard {board} zones={declaredZones} onapi={boardApi.onapi} onready={boardApi.onready} />
      </div>
    {/if}
    {#each view.placements as placement (placement.artifactId)}
      {@const axes = axisPairOf(placement.axes)}
      {@const scope = scopeOf(placement.artifactId)}
      {@const ownOwner = scope === 'group' ? (view.myGroup?.id ?? ownPeerId) : ownPeerId}
      {@const unplaced = placement.cards.filter((card) => isUnplaced(placement, card))}
      {@const columnGroups = columnGroupsFor(placement)}
      {@const sealed = sealedOf(view.sealed, placement.artifactId)}
      <section
        class="placement-panel"
        data-testid="placement-panel"
        data-artifact={placement.artifactId}
        aria-labelledby="placement-{placement.artifactId}-heading"
      >
        <PlacementPanelHeader
          {view}
          {placement}
          {column}
          {sealed}
          {votesId}
          {sealedVotes}
          {voteBudget}
        />
        {#if !placement.revealed && scope === 'participant'}
          <!-- Before anything is counted, an author may fold a duplicate option (ADR 0080). -->
          <FoldPanel artifactId={placement.of} cards={placement.cards} {ownPeerId} noun="option" />
        {/if}

        {#if column}
          <PlacementColumnGroups
            {view}
            {placement}
            groups={columnGroups}
            {declaredZones}
            {board}
            {scope}
            valuesOf={(card) => valuesOf(placement, card)}
            zoneOf={(card) => zoneOfCard(placement, card, axes)}
            onClear={(card) => clearPlacement(placement, card)}
            onMoveToZone={(card, zoneId) => moveToZone(placement, card, axes, zoneId)}
            onMoveAxis={(card, axisId, value) => moveAxis(placement, card, axisId, value)}
            vote={voteRow}
            reactions={votesId === undefined || votesRevealed}
          />
        {:else}
          <div class="placement-layout">
            <div class="placement-main">
              {#if unplaced.length > 0 && !watching}
                <PlacementTray
                  {view}
                  {placement}
                  {unplaced}
                  {drag}
                  onKey={(event, card) => keyOn(event, placement, card, axes)}
                  onBlur={(event, card) => blurMove(event, placement, card)}
                />
              {/if}

              <div class="placement-plane" class:with-key={placement.revealed}>
                <PlacementField
                  {view}
                  {placement}
                  {board}
                  {declaredZones}
                  {aspect}
                  {zoomed}
                  onToggleZoom={() => (zoomed = !zoomed)}
                  onSize={(size) => (fieldSize = size)}
                  {ownOwner}
                  {valuesOf}
                  {dotPlace}
                  picked={placement.revealed ? pickedCard : null}
                  {dotOffsets}
                  {boardApi}
                  {drag}
                  onFocus={(card) => {
                    focusedDot = { artifactId: placement.artifactId, noteId: card.noteId };
                    focusPending = false;
                  }}
                  onBlur={(event, card) => blurMove(event, placement, card)}
                  onKey={(event, card) => keyOn(event, placement, card, axes)}
                />
                {#if placement.revealed}
                  <PlacementKey {view} {placement} picked={pickedCard} onPick={pick} />
                {/if}
              </div>
            </div>

            <aside class="placement-cards" aria-label="Cards on the plane">
              {#if placement.cards.length === 0}
                <p class="text-sm text-base-content/70" data-testid="placement-empty-cards">
                  No cards to place yet.
                </p>
              {:else}
                <ol class="placement-legend">
                  {#each placement.cards as card, index (card.noteId)}
                    <PlacementCardRow
                      {view}
                      {placement}
                      {card}
                      index={index + 1}
                      inColumn={false}
                      myValues={valuesOf(placement, card)}
                      {declaredZones}
                      {board}
                      {scope}
                      onClear={() => clearPlacement(placement, card)}
                      onMoveToZone={(zoneId) => moveToZone(placement, card, axes, zoneId)}
                      onMoveAxis={(axisId, value) => moveAxis(placement, card, axisId, value)}
                      vote={voteRow}
                      reactions={votesId === undefined || votesRevealed}
                    />
                  {/each}
                </ol>
              {/if}
            </aside>
          </div>
        {/if}

        {#if votesId !== undefined && votesRevealed}
          {@const picks = rankedPicksFor(placement)}
          <PlacementPicks {view} {placement} {picks} />
        {/if}
      </section>
    {/each}
  {/if}
</section>

<style>
  .placement-surface {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    padding: 1rem;
    overflow: auto;
  }
  @media (width >= 40rem) {
    .placement-surface {
      padding: 1.5rem 2rem;
    }
  }
  .placement-panel {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: 0.75rem;
  }
  .placement-layout {
    display: grid;
    flex: 1 1 auto;
    gap: 1rem;
    min-height: 0;
  }
  /* The card readouts sit below the plane until there is room for a side column, so the plane
     keeps a readable width at 1280 and on a phone. */
  @media (min-width: 90rem) {
    .placement-layout {
      grid-template-columns: minmax(0, 1fr) minmax(16rem, 22rem);
    }
    /* The card list scrolls in its own column; its full content height must not set the
       row height (and grow the plane with it). */
    .placement-cards {
      contain: size;
    }
  }
  @media (max-width: 63.99rem) {
    .placement-layout {
      flex: none;
      grid-auto-rows: max-content;
    }
    .placement-cards {
      overflow: visible;
    }
  }
  .placement-main {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
    min-height: 0;
  }
  .placement-plane {
    display: flex;
    flex: 1 0 auto;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
  }
  /* The plane is as wide as its height allows: the key stands in the room beside it. */
  @media (min-width: 64rem) {
    .placement-plane.with-key {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(12rem, 17rem);
      gap: 1rem;
    }
    /* The plane sets the height (it sizes to its stretched cell); a long key scrolls in it. */
    .placement-plane.with-key > :global(.placement-key) {
      height: 0;
      min-height: 100%;
      overflow-y: auto;
    }
  }
  /* On a phone the plane belongs to the board's single scroll region; the field and tray keep
     their own order and sticky rules beside this surface. */
  @media (max-width: 40rem) {
    .placement-surface {
      height: auto;
      min-height: 100%;
      overflow: visible;
    }
  }
  .placement-cards {
    min-width: 0;
    min-height: 0;
    overflow-y: auto;
  }
  .placement-legend {
    display: grid;
    gap: 0.75rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  /* The list view still asks the board which zone a place falls in. The unseen copy keeps the
     board's own shape: in a square one the drawing is letterboxed, and a place near the top or
     bottom edge falls in no zone at all. */
  .column-probe {
    position: fixed;
    top: 0;
    left: -1000px;
    width: 400px;
    overflow: hidden;
    opacity: 0;
    pointer-events: none;
  }
  .column-probe :global(.svg-board) {
    width: 400px;
  }
  .placement-surface.column-view :global(.btn),
  .placement-surface.column-view :global(.placement-vote-dot) {
    min-height: 2.75rem;
    min-width: 2.75rem;
  }
</style>
