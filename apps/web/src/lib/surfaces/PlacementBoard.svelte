<script lang="ts">
  // The placement board (card placement; ADR 0035 §2). The step's plane layout is drawn once
  // (`layout.ts`), and every card in the placement's target notes board has a dot on it. Each
  // person drags or keyboard-moves their own dot per card; a group-scoped placement has one
  // shared dot any member may move. While the placement is held, only my dots and how many
  // people have placed show; after the reveal every person's dot shows, with each axis's range
  // and outliers in the card list beside the plane.
  import type { PlacementCardView, PlacementView, SealedView } from '@libcon/agent-peer';
  import { tick } from 'svelte';

  import type { SurfaceProps } from './props';
  import { boardTemplateOf } from './layout';
  import StepComposer from '../room/StepComposer.svelte';
  import { getUndoContext } from '../ui/undo.svelte';
  import { briefly, inkOf, type BoardTemplate, type Place } from './template';
  import TemplateArt from './TemplateArt.svelte';
  import {
    axisName,
    axisPairOf,
    dotPoint,
    nudgeValues,
    summarizeSpread,
    valuesAt,
    type AxisPair,
    type SpreadSummary,
  } from './placement';

  let { view, ownPeerId, onPlaceCard, onSaveNote, onEditNote }: SurfaceProps = $props();

  const layout = $derived(view.surface?.layout?.kind === 'plane' ? view.surface.layout : undefined);
  const template = $derived(boardTemplateOf(layout));
  const stack = getUndoContext();

  /** The notes a step writes before anything is placed (the options of Impact & Effort Map). */
  const writeArtifacts = $derived(
    view.artifacts.filter(
      (artifact) =>
        artifact.kind === 'notes' &&
        (view.surface?.artifacts === undefined ||
          view.surface.artifacts.includes(artifact.artifactId)),
    ),
  );

  interface PendingMove {
    readonly artifactId: string;
    readonly noteId: string;
    readonly values: Readonly<Record<string, number>>;
  }

  /** Moves I just made and haven't seen echoed yet, so the dot never snaps back. */
  let pending = $state<Record<string, PendingMove>>({});
  let drag = $state<{
    readonly artifactId: string;
    readonly noteId: string;
    readonly pointerId: number;
    readonly fromTray: boolean;
  } | null>(null);
  let dragFrame: HTMLElement | null = null;
  /** On a phone the plane fits the screen; zoomed, it keeps a readable size and scrolls. */
  let zoomed = $state(false);

  function keyOf(artifactId: string, noteId: string): string {
    return `${artifactId}\u0000${noteId}`;
  }

  function sameValues(
    first: Readonly<Record<string, number>> | null | undefined,
    second: Readonly<Record<string, number>> | null | undefined,
  ): boolean {
    if (first === null || first === undefined) return second === null || second === undefined;
    if (second === null || second === undefined) return false;
    const keys = Object.keys(first);
    return (
      keys.length === Object.keys(second).length && keys.every((key) => first[key] === second[key])
    );
  }

  function valuesOf(
    placement: PlacementView,
    card: PlacementCardView,
  ): Readonly<Record<string, number>> | undefined {
    return pending[keyOf(placement.artifactId, card.noteId)]?.values ?? card.mine ?? undefined;
  }

  $effect(() => {
    void view.stepId;
    pending = {};
    drag = null;
    dragFrame = null;
    zoomed = false;
  });

  $effect(() => {
    const next: Record<string, PendingMove> = {};
    let changed = false;
    for (const [key, move] of Object.entries(pending)) {
      const placement = view.placements.find(
        (candidate) => candidate.artifactId === move.artifactId,
      );
      const card = placement?.cards.find((candidate) => candidate.noteId === move.noteId);
      if (card !== undefined && sameValues(card.mine, move.values)) {
        changed = true;
        continue;
      }
      next[key] = move;
    }
    if (changed) pending = next;
  });

  function scopeOf(artifactId: string): 'participant' | 'group' {
    return (
      view.artifacts.find(
        (artifact) => artifact.artifactId === artifactId && artifact.kind === 'placement',
      )?.scope ?? 'participant'
    );
  }

  function labelOf(artifactId: string): string {
    return (
      view.artifacts.find(
        (artifact) => artifact.artifactId === artifactId && artifact.kind === 'placement',
      )?.label ?? 'Placement'
    );
  }

  function sealedFor(artifactId: string): SealedView | undefined {
    return view.sealed.find((entry) => entry.artifactId === artifactId);
  }

  function isUnplaced(placement: PlacementView, card: PlacementCardView): boolean {
    if (valuesOf(placement, card) === undefined) return true;
    return (
      drag?.fromTray === true &&
      drag.artifactId === placement.artifactId &&
      drag.noteId === card.noteId
    );
  }

  function pct(value: number | null | undefined): string {
    return value === null || value === undefined ? '—' : `${Math.round(value * 100)}%`;
  }

  function pointText(values: Readonly<Record<string, number>> | undefined, axes: AxisPair): string {
    if (values === undefined || layout === undefined) return 'Not placed yet';
    const ids = axes.y === null ? [axes.x] : [axes.x, axes.y];
    const parts = ids
      .filter((axis) => values[axis] !== undefined)
      .map((axis) => `${axisName(layout, axis)} ${pct(values[axis])}`);
    return parts.length > 0 ? parts.join(', ') : 'Not placed yet';
  }

  function nameOfOwner(owner: string, card: PlacementCardView): string {
    return (
      card.placements.find((entry) => entry.owner === owner)?.ownerName ??
      view.roster.find((member) => member.peer === owner)?.name ??
      owner
    );
  }

  function spreadText(summary: SpreadSummary, axis: string, card: PlacementCardView): string {
    if (layout === undefined) return '';
    const name = axisName(layout, axis);
    if (summary.count === 0) return `${name}: no placements yet.`;
    if (!summary.spread) {
      return summary.count === 1
        ? `${name}: one placement at ${pct(summary.low)}.`
        : `${name}: everyone at ${pct(summary.low)} (${summary.count}).`;
    }
    const outliers = summary.outliers
      .map((outlier) => `${nameOfOwner(outlier.owner, card)} at ${pct(outlier.value)}`)
      .join(', ');
    return `${name}: range ${pct(summary.low)}–${pct(summary.high)} across ${summary.count} ${
      summary.count === 1 ? 'person' : 'people'
    }${outliers === '' ? '' : `; outliers ${outliers}`}.`;
  }

  function sealedText(sealed: SealedView | undefined): string {
    const cast = sealed?.cast ?? 0;
    const who =
      cast === 0
        ? 'No one has placed yet.'
        : `${cast} ${cast === 1 ? 'person has' : 'people have'} placed so far.`;
    return `${who} Everyone's dots open ${
      sealed?.reveal === 'release' ? 'when the facilitator releases them' : 'when this step ends'
    }.`;
  }

  function frameFor(artifactId: string): HTMLElement | null {
    return (
      [...document.querySelectorAll<HTMLElement>('[data-plane-frame]')].find(
        (element) => element.dataset.planeFrame === artifactId,
      ) ?? null
    );
  }

  function pointAt(
    event: PointerEvent,
    frame: HTMLElement,
  ): { readonly point: Place; readonly inside: boolean } | null {
    const rect = frame.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    return {
      point: { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) },
      inside: x >= 0 && x <= 1 && y >= 0 && y <= 1,
    };
  }

  function startDrag(
    event: PointerEvent,
    placement: PlacementView,
    card: PlacementCardView,
    fromTray: boolean,
  ): void {
    if (event.button !== 0 || !(event.currentTarget instanceof HTMLElement)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragFrame = fromTray
      ? frameFor(placement.artifactId)
      : (event.currentTarget.closest('[data-plane-frame]') ?? frameFor(placement.artifactId));
    drag = {
      artifactId: placement.artifactId,
      noteId: card.noteId,
      pointerId: event.pointerId,
      fromTray,
    };
  }

  function moveDrag(
    event: PointerEvent,
    placement: PlacementView,
    card: PlacementCardView,
    axes: AxisPair,
  ): void {
    if (
      drag === null ||
      drag.pointerId !== event.pointerId ||
      drag.artifactId !== placement.artifactId ||
      drag.noteId !== card.noteId
    ) {
      return;
    }
    if (dragFrame === null) dragFrame = frameFor(placement.artifactId);
    if (dragFrame === null) return;
    const hit = pointAt(event, dragFrame);
    if (hit === null) return;
    if (drag.fromTray && !hit.inside) return;
    pending = {
      ...pending,
      [keyOf(placement.artifactId, card.noteId)]: {
        artifactId: placement.artifactId,
        noteId: card.noteId,
        values: valuesAt(hit.point, axes),
      },
    };
  }

  function endDrag(event: PointerEvent, placement: PlacementView, card: PlacementCardView): void {
    if (drag === null || drag.pointerId !== event.pointerId || drag.noteId !== card.noteId) {
      return;
    }
    const move = pending[keyOf(placement.artifactId, card.noteId)];
    drag = null;
    dragFrame = null;
    if (move !== undefined) commit(placement, card, move.values);
  }

  function cancelDrag(
    event: PointerEvent,
    placement: PlacementView,
    card: PlacementCardView,
  ): void {
    if (drag === null || drag.pointerId !== event.pointerId || drag.noteId !== card.noteId) {
      return;
    }
    drag = null;
    dragFrame = null;
    const key = keyOf(placement.artifactId, card.noteId);
    if (pending[key] !== undefined) {
      const next = { ...pending };
      delete next[key];
      pending = next;
    }
  }

  function commit(
    placement: PlacementView,
    card: PlacementCardView,
    values: Readonly<Record<string, number>>,
  ): void {
    const before = card.mine;
    if (sameValues(before ?? null, values)) {
      const key = keyOf(placement.artifactId, card.noteId);
      if (pending[key] !== undefined) {
        const next = { ...pending };
        delete next[key];
        pending = next;
      }
      return;
    }
    pending = {
      ...pending,
      [keyOf(placement.artifactId, card.noteId)]: {
        artifactId: placement.artifactId,
        noteId: card.noteId,
        values,
      },
    };
    onPlaceCard(placement.artifactId, card.noteId, values);
    stack?.push({
      label: `Undo: ${before === null ? 'place' : 'move'} "${briefly(card.text)}"`,
      undo: () => {
        const key = keyOf(placement.artifactId, card.noteId);
        if (pending[key] !== undefined) {
          const next = { ...pending };
          delete next[key];
          pending = next;
        }
        onPlaceCard(placement.artifactId, card.noteId, before);
      },
    });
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
    if (sameValues(current, moved.values)) return;
    const fromTray = current === null;
    commit(placement, card, moved.values);
    if (fromTray) {
      void tick().then(() => {
        [...document.querySelectorAll<HTMLElement>('[data-testid="placement-dot-mine"]')]
          .find(
            (element) =>
              element.dataset.note === card.noteId &&
              element.dataset.artifact === placement.artifactId,
          )
          ?.focus();
      });
    }
  }

  function clearPlacement(placement: PlacementView, card: PlacementCardView): void {
    const before = card.mine;
    const key = keyOf(placement.artifactId, card.noteId);
    if (pending[key] !== undefined) {
      const next = { ...pending };
      delete next[key];
      pending = next;
    }
    onPlaceCard(placement.artifactId, card.noteId, null);
    if (before !== null) {
      stack?.push({
        label: `Undo: take "${briefly(card.text)}" off the plane`,
        undo: () => onPlaceCard(placement.artifactId, card.noteId, before),
      });
    }
  }
</script>

{#snippet zoneLabels(drawing: BoardTemplate)}
  {#each drawing.zones as zone (zone.id)}
    {@const lines = zone.label.split('\n')}
    <text
      class="template-label"
      class:spot={zone.role === 'spot'}
      x={zone.labelAt.x * 1000}
      y={(zone.labelAt.y * 1000) / drawing.aspect}
      text-anchor={zone.labelAnchor ?? 'middle'}
    >
      {#each lines as line, lineIndex (lineIndex)}
        <tspan x={zone.labelAt.x * 1000} dy={lineIndex === 0 ? 0 : '1.1em'}>{line}</tspan>
      {/each}
    </text>
  {/each}
{/snippet}

<section
  class="placement-surface"
  data-testid="placement-board"
  aria-labelledby="placement-heading"
>
  <h2 id="placement-heading" class="sr-only">Place the cards on the plane</h2>

  {#if layout === undefined || template === undefined}
    <p class="text-base-content/70" data-testid="placement-missing">
      This build cannot draw this step's plane.
    </p>
  {:else if view.placements.length === 0}
    {#if writeArtifacts.length > 0}
      <div class="placement-write">
        <StepComposer
          artifacts={writeArtifacts}
          {ownPeerId}
          visibility={view.visibility}
          routing={view.routing}
          myCard={view.myCard}
          onSaveNote={(artifactId, text, attachedTo, options) =>
            onSaveNote(artifactId, text, attachedTo, undefined, options)}
          {onEditNote}
        />
      </div>
    {:else}
      <p class="text-base-content/70" data-testid="placement-empty">Nothing to place yet.</p>
    {/if}
  {:else}
    {#each view.placements as placement (placement.artifactId)}
      {@const plane = layout}
      {@const axes = axisPairOf(plane, placement.axes)}
      {@const sealed = sealedFor(placement.artifactId)}
      {@const scope = scopeOf(placement.artifactId)}
      {@const ownOwner = scope === 'group' ? (view.myGroup?.id ?? ownPeerId) : ownPeerId}
      {@const unplaced = placement.cards.filter((card) => isUnplaced(placement, card))}
      <section
        class="placement-panel"
        data-testid="placement-panel"
        data-artifact={placement.artifactId}
        aria-labelledby="placement-{placement.artifactId}-heading"
      >
        <header class="placement-head">
          <h3 id="placement-{placement.artifactId}-heading" class="label-caps opacity-80">
            {labelOf(placement.artifactId)}
          </h3>
          <p
            class="text-sm opacity-75"
            role="status"
            data-testid={placement.revealed ? 'placement-open' : 'placement-sealed'}
          >
            {#if placement.revealed}
              Everyone's dots are open. Each card shows its range and outliers on every axis.
            {:else}
              {sealedText(sealed)}
            {/if}
          </p>
        </header>
        <p class="placement-help text-sm opacity-75">
          Drag a card's dot to where it sits on the plane. Focus a dot and use the arrow keys to
          move it (Shift moves further).
        </p>

        <div class="placement-layout">
          <div class="placement-main">
            {#if unplaced.length > 0}
              <div class="placement-tray" data-testid="placement-tray">
                <p class="text-xs opacity-75">
                  Not placed yet — drag a dot onto the plane, or focus it and use the arrow keys.
                </p>
                <ul class="placement-tray-list">
                  {#each unplaced as card (card.noteId)}
                    {@const marker =
                      placement.cards.findIndex((candidate) => candidate.noteId === card.noteId) +
                      1}
                    <li>
                      <div
                        class="placement-tray-chip"
                        class:dragging={drag?.artifactId === placement.artifactId &&
                          drag.noteId === card.noteId}
                        role="slider"
                        tabindex="0"
                        aria-label={`${card.text}: not placed yet`}
                        aria-valuemin="0"
                        aria-valuemax="100"
                        aria-valuenow="50"
                        aria-valuetext="Not placed yet"
                        data-testid="placement-unplaced"
                        data-note={card.noteId}
                        onpointerdown={(event) => startDrag(event, placement, card, true)}
                        onpointermove={(event) => moveDrag(event, placement, card, axes)}
                        onpointerup={(event) => endDrag(event, placement, card)}
                        onpointercancel={(event) => cancelDrag(event, placement, card)}
                        onkeydown={(event) => keyOn(event, placement, card, axes)}
                      >
                        <span class="placement-marker">{marker}</span>
                        <span class="placement-unplaced-text">{card.text}</span>
                      </div>
                    </li>
                  {/each}
                </ul>
              </div>
            {/if}

            <div class="placement-field" class:zoomed>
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
              <div class="placement-scroll">
                <div
                  class="placement-frame"
                  data-plane-frame={placement.artifactId}
                  style:--board-aspect={template.aspect}
                >
                  <TemplateArt drawing={template}>
                    {@render zoneLabels(template)}
                  </TemplateArt>

                  {#if placement.revealed}
                    {#each placement.cards as card, cardIndex (card.noteId)}
                      {#each card.placements.filter((entry) => entry.owner !== ownOwner) as entry (entry.owner)}
                        {@const point = dotPoint(entry.values, axes)}
                        <div
                          class="placement-dot other"
                          role="img"
                          aria-label={`${entry.ownerName}: ${card.text}, ${pointText(
                            entry.values,
                            axes,
                          )}`}
                          title={`${entry.ownerName} · ${card.text}`}
                          data-testid="placement-dot"
                          data-artifact={placement.artifactId}
                          data-note={card.noteId}
                          data-owner={entry.owner}
                          style:left="{point.x * 100}%"
                          style:top="{point.y * 100}%"
                          style:--dot-ink={inkOf(entry.owner)}
                        >
                          <span class="placement-dot-mark">{cardIndex + 1}</span>
                        </div>
                      {/each}
                    {/each}
                  {/if}

                  {#each placement.cards as card, cardIndex (card.noteId)}
                    {@const values = valuesOf(placement, card)}
                    {#if values !== undefined}
                      {@const point = dotPoint(values, axes)}
                      <div
                        class="placement-dot mine"
                        class:dragging={drag?.artifactId === placement.artifactId &&
                          drag.noteId === card.noteId}
                        role="slider"
                        tabindex="0"
                        aria-label={`${card.text}, ${pointText(values, axes)}`}
                        aria-valuemin="0"
                        aria-valuemax="100"
                        aria-valuenow={Math.round((values[axes.x] ?? 0.5) * 100)}
                        aria-valuetext={pointText(values, axes)}
                        data-testid="placement-dot-mine"
                        data-artifact={placement.artifactId}
                        data-note={card.noteId}
                        style:left="{point.x * 100}%"
                        style:top="{point.y * 100}%"
                        style:--dot-ink={inkOf(ownOwner)}
                        onpointerdown={(event) => startDrag(event, placement, card, false)}
                        onpointermove={(event) => moveDrag(event, placement, card, axes)}
                        onpointerup={(event) => endDrag(event, placement, card)}
                        onpointercancel={(event) => cancelDrag(event, placement, card)}
                        onkeydown={(event) => keyOn(event, placement, card, axes)}
                      >
                        <span class="placement-dot-mark">{cardIndex + 1}</span>
                      </div>
                    {/if}
                  {/each}
                </div>
              </div>
            </div>
          </div>

          <aside class="placement-cards" aria-label="Cards on the plane">
            {#if placement.cards.length === 0}
              <p class="text-sm opacity-70" data-testid="placement-empty-cards">
                No cards to place yet.
              </p>
            {:else}
              <ol class="placement-legend">
                {#each placement.cards as card, index (card.noteId)}
                  {@const myValues = valuesOf(placement, card)}
                  {@const summaries = placement.axes.map((axis) => ({
                    axis,
                    summary: summarizeSpread(card.spread[axis]),
                  }))}
                  <li class="placement-card" data-testid="placement-card" data-note={card.noteId}>
                    <p class="placement-card-title">
                      <span class="placement-marker">{index + 1}</span>
                      <span>{card.text}</span>
                    </p>
                    {#if myValues !== undefined}
                      <p class="text-xs opacity-75" data-testid="placement-mine">
                        {scope === 'group' ? 'Your group: ' : 'You: '}{pointText(myValues, axes)}
                      </p>
                      <button
                        type="button"
                        class="btn btn-ghost btn-xs self-start"
                        data-testid="placement-clear"
                        onclick={() => clearPlacement(placement, card)}
                      >
                        Take it off the plane
                      </button>
                    {:else}
                      <p class="text-xs opacity-75" data-testid="placement-mine">
                        {scope === 'group'
                          ? 'Your group has not placed this yet.'
                          : 'You have not placed this yet.'}
                      </p>
                    {/if}
                    {#if placement.revealed}
                      {#each summaries as { axis, summary } (axis)}
                        <p
                          class="placement-spread text-xs"
                          data-testid="placement-spread"
                          data-axis={axis}
                        >
                          {spreadText(summary, axis, card)}
                        </p>
                      {/each}
                    {/if}
                  </li>
                {/each}
              </ol>
            {/if}
          </aside>
        </div>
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
    min-height: 0;
    padding: 1rem;
    overflow: auto;
  }
  @media (width >= 40rem) {
    .placement-surface {
      padding: 1.5rem 2rem;
    }
  }
  .placement-write {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    width: min(100%, 40rem);
  }
  .placement-panel {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: 0.75rem;
    min-height: 0;
  }
  .placement-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.5rem 1rem;
  }
  .placement-help {
    margin: 0;
  }
  .placement-layout {
    display: grid;
    flex: 1 1 0;
    gap: 1rem;
    min-height: 0;
  }
  @media (min-width: 64rem) {
    .placement-layout {
      grid-template-columns: minmax(0, 1fr) minmax(16rem, 22rem);
    }
  }
  .placement-main {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
    min-height: 0;
  }
  .placement-tray {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    padding: 0.5rem 0;
    border-bottom: 1px solid color-mix(in oklab, var(--color-base-content) 14%, transparent);
  }
  .placement-tray-list {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .placement-tray-chip {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    max-width: 20rem;
    padding: 0.3rem 0.6rem;
    border: 1px solid color-mix(in oklab, var(--color-base-content) 25%, transparent);
    border-radius: 999px;
    background: var(--color-base-200);
    cursor: grab;
    touch-action: none;
    user-select: none;
  }
  .placement-tray-chip.dragging {
    cursor: grabbing;
    box-shadow: var(--shadow-lifted);
  }
  .placement-tray-chip:focus-visible {
    outline: 3px solid var(--color-base-content);
    outline-offset: 2px;
  }
  .placement-unplaced-text {
    overflow: hidden;
    font-size: 0.85rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .placement-field {
    display: flex;
    flex: 1 1 0;
    flex-direction: column;
    min-height: 0;
    container-type: size;
  }
  @media (max-width: 40rem) {
    .placement-field {
      flex: none;
      height: min(100vw, 55dvh);
    }
  }
  .placement-scroll {
    display: grid;
    flex: 1 1 0;
    align-content: center;
    min-height: 0;
    padding: 0.9rem;
    overflow: auto;
  }
  .placement-frame {
    position: relative;
    width: min(calc(100cqw - 1.8rem), calc((100cqh - 1.8rem) * var(--board-aspect, 1.6)));
    margin-inline: auto;
    aspect-ratio: var(--board-aspect, 8 / 5);
  }
  .placement-field.zoomed .placement-frame {
    width: max(
      40rem,
      min(calc(100cqw - 1.8rem), calc((100cqh - 1.8rem) * var(--board-aspect, 1.6)))
    );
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
  .placement-card {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    min-width: 0;
    padding: 0.6rem 0.75rem;
    border-radius: 0.75rem;
    background: var(--color-base-200);
  }
  .placement-card-title {
    display: flex;
    align-items: baseline;
    gap: 0.45rem;
    margin: 0;
    font-size: 0.95rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .placement-marker {
    display: inline-grid;
    flex: none;
    place-items: center;
    width: 1.35rem;
    height: 1.35rem;
    border-radius: 50%;
    background: var(--color-base-content);
    color: var(--color-base-100);
    font-size: 0.75rem;
    font-weight: 700;
  }
  .placement-spread {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .placement-dot {
    position: absolute;
    display: grid;
    place-items: center;
    box-sizing: border-box;
    border: 2px solid var(--color-base-100);
    border-radius: 50%;
    background: var(--dot-ink);
    transform: translate(-50%, -50%);
    transition:
      left 120ms var(--ease-out-expo),
      top 120ms var(--ease-out-expo);
  }
  .placement-dot.other {
    z-index: 3;
    width: 1.15rem;
    height: 1.15rem;
    opacity: 0.85;
  }
  .placement-dot.mine {
    z-index: 6;
    width: 1.6rem;
    height: 1.6rem;
    cursor: grab;
    touch-action: none;
    box-shadow: 0 0 0 2px var(--color-base-content);
  }
  .placement-dot.mine.dragging {
    cursor: grabbing;
    transition: none;
    box-shadow:
      0 0 0 2px var(--color-base-content),
      var(--shadow-lifted);
  }
  .placement-dot.mine:focus-visible {
    outline: 3px solid var(--color-base-content);
    outline-offset: 3px;
  }
  .placement-dot-mark {
    color: var(--color-ink-text);
    font-size: 0.65rem;
    font-weight: 700;
    line-height: 1;
    pointer-events: none;
  }
  .placement-dot.other .placement-dot-mark {
    font-size: 0.55rem;
  }
  @media (prefers-reduced-motion: reduce) {
    .placement-dot {
      transition: none;
    }
  }
</style>
