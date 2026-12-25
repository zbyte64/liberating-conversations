<script lang="ts">
  // The placement board (card placement; ADR 0035 §2, ADR 0040 §4). The step's SVG board is
  // drawn in a sandboxed frame, and every card in the placement's target notes board has a dot
  // on it. Each person drags or keyboard-moves their own dot per card; a group-scoped placement
  // has one shared dot any member may move. Dots map their per-axis fractions through the
  // board's own `data-axis` paths (`axisValueAt`/`axisPointAt`), so any board works. While the
  // placement is held, only my dots and how many people have placed show; after the reveal
  // every person's dot shows, with each axis's range and outliers in the card list beside it.
  import type { PlacementCardView, PlacementView, SealedView } from '@libcon/agent-peer';
  import { untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';

  import { asCard, type SurfaceProps } from './props';
  import { budgetState, type BudgetVotes } from './budget';
  import { cardVoteState, placementVoteTarget, rankPicks } from './placement-votes';
  import { revealOpenPhrase, sealedOf, sealedSentence } from './sealed';
  import NoteBoard from './NoteBoard.svelte';
  import StepComposer from '../room/StepComposer.svelte';
  import { getUndoContext } from '../ui/undo.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { inkOfCard, tiltOf } from './board';
  import { briefly, inkOf, type Place } from './template';
  import SvgBoard from './SvgBoard.svelte';
  import { boardAspect, type SvgBoardApi } from './svg-board';
  import {
    axisName,
    axisPairOf,
    dotPoint,
    nudgeValues,
    PlacementQueue,
    roundAxis,
    samePlacementValues,
    stackOffsets,
    summarizeSpread,
    valuesAt,
    type AxisPair,
    type DottedPoint,
    type DotOffset,
    type PlacementMove,
    type SpreadSummary,
  } from './placement';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  let { view, ownPeerId }: SurfaceProps = $props();

  const column = $derived(viewPrefs.column);
  const board = $derived(view.surface?.board);
  const aspect = $derived(board === undefined ? undefined : boardAspect(board.svg));
  /** The board's imperative API, and a tick that changes when its frame document loads. */
  let svgBoard = $state<SvgBoardApi | null>(null);
  let boardEpoch = $state(0);
  function receiveBoard(api: SvgBoardApi): void {
    svgBoard = api;
  }
  function boardReady(): void {
    boardEpoch += 1;
  }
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
  const surfaceArtifacts = $derived(view.surface?.artifacts ?? []);

  /** The notes a step writes before anything is placed (the options of Impact & Effort Map). */
  const writeArtifacts = $derived(
    view.artifacts.filter(
      (artifact) =>
        artifact.kind === 'notes' &&
        (surfaceArtifacts.length === 0 || surfaceArtifacts.includes(artifact.artifactId)),
    ),
  );

  /** The step's dot vote (Impact & Effort Map's priority picks), when it declares one. */
  const votesArtifact = $derived(
    view.artifacts.find(
      (artifact) =>
        artifact.kind === 'votes' &&
        (surfaceArtifacts.length === 0 || surfaceArtifacts.includes(artifact.artifactId)),
    ) ?? view.artifacts.find((artifact) => artifact.kind === 'votes'),
  );
  const votesId = $derived(votesArtifact?.artifactId);
  const sealedVotes = $derived(sealedOf(view.sealed, votesId));
  const votesRevealed = $derived(sealedVotes === undefined);
  /** Once a held ballot's tallies are public its dots cannot be taken back. */
  const votesLocked = $derived(votesRevealed && votesArtifact?.reveal !== undefined);
  const voteRules = $derived<BudgetVotes | undefined>(
    votesArtifact === undefined
      ? undefined
      : {
          ...(votesArtifact.jar !== undefined ? { jar: votesArtifact.jar } : {}),
          ...(votesArtifact.step !== undefined ? { step: votesArtifact.step } : {}),
          ...(votesArtifact.maxPerEntry !== undefined
            ? { maxPerEntry: votesArtifact.maxPerEntry }
            : {}),
        },
  );
  const voteBudget = $derived(budgetState(voteRules, view.myDots));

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
  let drag = $state<{
    readonly artifactId: string;
    readonly noteId: string;
    readonly pointerId: number;
    readonly fromTray: boolean;
  } | null>(null);
  let dragFrame: HTMLElement | null = null;
  /** On a phone the plane fits the screen; zoomed, it keeps a readable size and scrolls. */
  let zoomed = $state(false);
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
    drag = null;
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

  function ownOwnerOf(placement: PlacementView): string {
    const scope = scopeOf(placement.artifactId);
    return scope === 'group' ? (view.myGroup?.id ?? ownPeerId) : ownPeerId;
  }

  function dotKey(artifactId: string, noteId: string, owner: string): string {
    return `${artifactId}\u0000${noteId}\u0000${owner}`;
  }

  function voteFor(placement: PlacementView, card: PlacementCardView) {
    return cardVoteState({
      votes: voteRules,
      myDots: view.myDots,
      counts: view.dots,
      revealed: votesRevealed,
      target: placementVoteTarget(card, placement.of),
    });
  }

  function castVote(placement: PlacementView, card: PlacementCardView, remove = false): void {
    if (votesId === undefined) return;
    if (votesLocked && (remove || voteFor(placement, card).mine)) return;
    actions.dispatch(
      build.vote({
        artifactId: votesId,
        forOwner: card.owner,
        forId: placement.of,
        noteFor: card.noteId,
        ...(remove ? { remove: true } : {}),
      }),
    );
  }

  function rankedPicksFor(placement: PlacementView) {
    return rankPicks(placement.cards, (card) => voteFor(placement, card).dots);
  }

  /** A dot's spot on the board, mapped through its axis paths; null before the frame loads. */
  function dotPlace(values: Readonly<Record<string, number>>, axes: AxisPair): Place | null {
    void boardEpoch;
    if (svgBoard === null) return null;
    return (
      dotPoint(values, axes, (axis, value) => svgBoard?.axisPointAt(axis, value) ?? null) ?? null
    );
  }

  /** The placement values a pointer at page coordinates stands for, on the board's axis paths. */
  function valuesAtPointer(
    x: number,
    y: number,
    axes: AxisPair,
  ): Record<string, number> | undefined {
    if (svgBoard === null) return undefined;
    return valuesAt({ x, y }, axes, (axis, point) =>
      svgBoard === null ? null : svgBoard.axisValueAt(axis, point.x, point.y),
    );
  }

  /** Dots that share a place are nudged apart so each stays countable. */
  const dotOffsets = $derived.by((): ReadonlyMap<string, DotOffset> => {
    void boardEpoch;
    if (board === undefined || svgBoard === null) return new Map();
    const points: DottedPoint[] = [];
    for (const placement of view.placements) {
      const axes = axisPairOf(placement.axes);
      const own = ownOwnerOf(placement);
      for (const card of placement.cards) {
        if (placement.revealed) {
          for (const entry of card.placements) {
            if (entry.owner === own) continue;
            const point = dotPlace(entry.values, axes);
            if (point === null) continue;
            points.push({
              id: dotKey(placement.artifactId, card.noteId, entry.owner),
              ...point,
            });
          }
        }
        const values = valuesOf(placement, card);
        if (values === undefined) continue;
        const point = dotPlace(values, axes);
        if (point === null) continue;
        points.push({ id: dotKey(placement.artifactId, card.noteId, own), ...point });
      }
    }
    return stackOffsets(points);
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
      drag?.fromTray === true &&
      drag.artifactId === placement.artifactId &&
      drag.noteId === card.noteId
    );
  }

  function pct(value: number | null | undefined): string {
    return value === null || value === undefined ? '—' : `${Math.round(value * 100)}%`;
  }

  function pointText(values: Readonly<Record<string, number>> | undefined, axes: AxisPair): string {
    if (values === undefined) return 'Not placed yet';
    const ids = axes.y === null ? [axes.x] : [axes.x, axes.y];
    const parts = ids
      .filter((axis) => values[axis] !== undefined)
      .map((axis) => `${axisName(board, axis)} ${pct(values[axis])}`);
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
    const name = axisName(board, axis);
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
    return `${who} Everyone's dots open ${revealOpenPhrase(sealed?.reveal, 'them')}.`;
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
    queue.pause(placement.artifactId, card.noteId);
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
    const values = valuesAtPointer(event.clientX, event.clientY, axes);
    if (values === undefined) return;
    queue.preview({
      artifactId: placement.artifactId,
      noteId: card.noteId,
      values,
    });
  }

  function endDrag(event: PointerEvent, placement: PlacementView, card: PlacementCardView): void {
    if (drag === null || drag.pointerId !== event.pointerId || drag.noteId !== card.noteId) {
      return;
    }
    const move = queue.get(placement.artifactId, card.noteId);
    drag = null;
    dragFrame = null;
    if (move !== undefined) queue.flush(placement.artifactId, card.noteId);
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
    queue.drop(placement.artifactId, card.noteId);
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
    void boardEpoch;
    if (svgBoard === null) return undefined;
    const centre = svgBoard.zoneCentre(zoneId);
    if (centre === null) return undefined;
    return valuesAt(centre, axes, (axis, point) =>
      svgBoard === null ? null : svgBoard.axisValueAt(axis, point.x, point.y),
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
    const base: Record<string, number> =
      valuesOf(placement, card) === undefined
        ? Object.fromEntries(placement.axes.map((axis) => [axis, 0.5]))
        : { ...(valuesOf(placement, card) ?? {}) };
    base[axisId] = roundAxis(value);
    commitValues(placement, card, base);
  }

  /** The zone a placed card's dot falls in, by hit-testing its point on the board. */
  function zoneOfCard(
    placement: PlacementView,
    card: PlacementCardView,
    axes: AxisPair,
  ): string | undefined {
    if (declaredZones.length === 0) return undefined;
    void boardEpoch;
    const values = valuesOf(placement, card);
    if (values === undefined || svgBoard === null) return undefined;
    const point = dotPoint(values, axes, (axis, value) =>
      svgBoard === null ? null : svgBoard.axisPointAt(axis, value),
    );
    if (point === undefined) return undefined;
    const hits = svgBoard.zonesAtPlace(point);
    return declaredZones.find((zone) => hits.includes(zone.id))?.id;
  }

  /** The column view's groups for one placement: one per declared zone, then the unplaced. */
  function columnGroupsFor(placement: PlacementView): {
    readonly groups: readonly {
      readonly id: string;
      readonly label: string;
      readonly prompt?: string;
      readonly cards: readonly PlacementCardView[];
    }[];
    readonly unplaced: readonly PlacementCardView[];
  } {
    const axes = axisPairOf(placement.axes);
    const placed = placement.cards.filter((card) => valuesOf(placement, card) !== undefined);
    const unplacedCards = placement.cards.filter((card) => valuesOf(placement, card) === undefined);
    const groups = declaredZones.map((zone) => ({
      id: zone.id,
      label: zone.label,
      ...(zone.prompt !== undefined ? { prompt: zone.prompt } : {}),
      cards: placed.filter((card) => zoneOfCard(placement, card, axes) === zone.id),
    }));
    const grouped = new Set(groups.flatMap((group) => group.cards.map((card) => card.noteId)));
    const rest = placed.filter((card) => !grouped.has(card.noteId));
    if (rest.length > 0) {
      groups.push({ id: 'placed', label: 'On the map', cards: rest });
    }
    return { groups, unplaced: unplacedCards };
  }
</script>

{#snippet cardRow(
  placement: PlacementView,
  card: PlacementCardView,
  index: number,
  inColumn: boolean,
)}
  {@const axes = axisPairOf(placement.axes)}
  {@const scope = scopeOf(placement.artifactId)}
  {@const myValues = valuesOf(placement, card)}
  {@const summaries = placement.axes.map((axis) => ({
    axis,
    summary: summarizeSpread(card.spread[axis]),
  }))}
  {@const symbols = symbolsOf(card.text)}
  {@const zoneId = myValues === undefined ? undefined : zoneOfCard(placement, card, axes)}
  <li
    class="placement-card note-unit"
    data-testid="placement-card"
    data-note={card.noteId}
    data-note-id={card.noteId}
  >
    <article
      class="note-face panel-note"
      style:background={inkOfCard(card, view.roster)}
      style:--tilt="{tiltOf(card.noteId)}deg"
    >
      <p class="note-text" data-testid="placement-card-text">
        {#if symbols}
          <span class="note-symbol" aria-hidden="true">{symbols.join(' ')}</span>
          <span class="sr-only">{card.text}</span>
        {:else}
          {card.text}
        {/if}
      </p>
      <footer class="note-foot">
        <span class="note-author">{card.ownerName}</span>
      </footer>
    </article>
    <div class="note-strip placement-strip">
      <p class="placement-card-title">
        <span class="placement-marker">{index + 1}</span>
      </p>
      {#if myValues !== undefined}
        <p class="text-xs opacity-75" data-testid="placement-mine">
          {scope === 'group' ? 'Your group: ' : 'You: '}{pointText(myValues, axes)}
        </p>
        <button
          type="button"
          class="btn btn-xs self-start"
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
      {#if inColumn}
        {#if myValues === undefined}
          <span class="sr-only" data-testid="placement-unplaced" data-note={card.noteId}>
            Not placed yet
          </span>
        {/if}
        {#if declaredZones.length > 0}
          <label class="placement-move">
            <span class="label-caps">Move to…</span>
            <select
              class="select select-sm"
              data-testid="placement-move"
              aria-label={`Move ${card.text} to a place`}
              value={zoneId ?? ''}
              onchange={(event) => moveToZone(placement, card, axes, event.currentTarget.value)}
            >
              <option value="">Not placed yet</option>
              {#each declaredZones as zone (zone.id)}
                <option value={zone.id}>{zone.label.replace(/\n/g, ' ')}</option>
              {/each}
            </select>
          </label>
        {/if}
        {#if placement.axes.length > 0}
          <div class="placement-sliders" role="group" aria-label={`Position of ${card.text}`}>
            {#each placement.axes as axis (axis)}
              {@const value = myValues?.[axis]}
              {#if value === undefined}
                <div class="placement-slider placement-slider-unplaced">
                  <span>{axisName(board, axis)}</span>
                  <span class="placement-slider-track" aria-hidden="true"></span>
                  <button
                    type="button"
                    class="btn btn-sm btn-outline"
                    data-testid="placement-place"
                    data-axis={axis}
                    onclick={() => moveAxis(placement, card, axis, 0.5)}
                  >
                    Place
                  </button>
                </div>
              {:else}
                <label class="placement-slider">
                  <span>{axisName(board, axis)}</span>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    value={Math.round(value * 100)}
                    aria-label={`${axisName(board, axis)} for ${card.text}`}
                    aria-valuetext={`${Math.round(value * 100)}%`}
                    onchange={(event) =>
                      moveAxis(placement, card, axis, Number(event.currentTarget.value) / 100)}
                  />
                  <span class="tabular">{Math.round(value * 100)}%</span>
                </label>
              {/if}
            {/each}
          </div>
        {/if}
      {/if}
      {#if placement.revealed}
        {#each summaries as { axis, summary } (axis)}
          <p class="placement-spread text-xs" data-testid="placement-spread" data-axis={axis}>
            {spreadText(summary, axis, card)}
          </p>
        {/each}
      {/if}
      {#if votesId !== undefined}
        {@const vote = voteFor(placement, card)}
        <div class="placement-vote-row" data-testid="placement-vote" data-note={card.noteId}>
          {#if voteBudget.budget}
            <button
              type="button"
              class="placement-vote-dot"
              data-testid="placement-vote-dot"
              aria-label={`Put ${voteBudget.chipLabel} on ${card.text}`}
              disabled={!vote.canAdd}
              onclick={() => castVote(placement, card)}
            >
              <span class="placement-vote-mark" aria-hidden="true"></span>
              {voteBudget.chipLabel}
            </button>
            {#if vote.mine}
              <button
                type="button"
                class="btn btn-xs"
                data-testid="placement-vote-remove"
                aria-label={`Take a dot back from ${card.text}`}
                disabled={votesLocked}
                onclick={() => castVote(placement, card, true)}
              >
                Take back
              </button>
            {/if}
          {:else}
            <button
              type="button"
              class="placement-vote-dot"
              class:on={vote.mine}
              data-testid="placement-vote-dot"
              aria-pressed={vote.mine}
              aria-label={vote.mine
                ? `Take your dot back from ${card.text}`
                : `Give a dot to ${card.text}`}
              disabled={(!vote.mine && !vote.canAdd) || (votesLocked && vote.mine)}
              onclick={() => castVote(placement, card)}
            >
              <span class="placement-vote-mark" aria-hidden="true"></span>
              {vote.mine ? 'Your dot' : 'Give a dot'}
            </button>
          {/if}
          {#if votesRevealed}
            <span class="placement-vote-count" data-testid="placement-vote-count">
              {vote.dots}
              {vote.dots === 1 ? 'dot' : 'dots'}
            </span>
          {/if}
        </div>
      {/if}
    </div>
  </li>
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
    {#if writeArtifacts.length > 0}
      {@const writeCards = writeArtifacts.flatMap((value) => {
        const card = asCard(value);
        return card === null ? [] : [card];
      })}
      <div class="placement-write">
        {#if writeCards.length > 0}
          <NoteBoard
            cards={writeCards}
            {ownPeerId}
            roster={view.roster}
            stepId={view.stepId}
            testId="placement-write-board"
            onEdit={(card, text) => {
              if (card.noteId !== undefined)
                actions.dispatch(build.editNote(card.artifactId, card.noteId, text));
            }}
            onDelete={(card) => {
              if (card.noteId !== undefined)
                actions.dispatch(build.deleteNote(card.artifactId, card.noteId));
            }}
          />
        {/if}
        <StepComposer
          artifacts={writeArtifacts}
          {ownPeerId}
          visibility={view.visibility}
          groupingKind={view.groupingKind}
          stepKey={`${view.structureIndex}:${view.stepId}:${view.round}`}
          routing={view.routing}
          myCard={view.myCard}
          roleHolders={view.roleHolders}
          canFacilitate={view.canFacilitate}
          nameOf={(peer) => view.roster.find((member) => member.peer === peer)?.name ?? peer}
        />
      </div>
    {:else}
      <p class="text-base-content/70" data-testid="placement-empty">Nothing to place yet.</p>
    {/if}
  {:else}
    {#if column && board !== undefined}
      <div class="column-probe" aria-hidden="true" inert>
        <SvgBoard {board} zones={declaredZones} onapi={receiveBoard} onready={boardReady} />
      </div>
    {/if}
    {#each view.placements as placement (placement.artifactId)}
      {@const axes = axisPairOf(placement.axes)}
      {@const sealed = sealedFor(placement.artifactId)}
      {@const scope = scopeOf(placement.artifactId)}
      {@const ownOwner = scope === 'group' ? (view.myGroup?.id ?? ownPeerId) : ownPeerId}
      {@const unplaced = placement.cards.filter((card) => isUnplaced(placement, card))}
      {@const columnGroups = columnGroupsFor(placement)}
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
          {column
            ? 'Choose a place for each card, or move its sliders. The diagram stays on the board view.'
            : "Drag a card's dot to where it sits on the plane. Focus a dot and use the arrow keys to move it (Shift moves further)."}
        </p>

        {#if votesId !== undefined}
          <div class="placement-votes" data-testid="placement-votes" data-artifact={votesId}>
            <p
              class="placement-vote-status"
              role="status"
              data-testid={sealedVotes !== undefined
                ? 'placement-votes-sealed'
                : 'placement-votes-open'}
            >
              {#if sealedVotes !== undefined}
                {sealedSentence(sealedVotes)}
              {:else}
                The room's dots are open.
              {/if}
            </p>
            <p class="placement-vote-hint" data-testid="placement-votes-remaining">
              {voteBudget.budget
                ? `${voteBudget.spentLabel} · ${voteBudget.remainingLabel}`
                : voteBudget.remainingLabel}. Dot the options the room should act on first.
            </p>
          </div>
        {/if}

        {#if column}
          <div class="placement-column" data-testid="placement-column">
            {#each columnGroups.groups as group (group.id)}
              <div class="prompt-stack" data-testid="placement-place" data-place={group.id}>
                <ZonePrompt
                  structureId={view.structureId}
                  groupId={`${placement.artifactId}:${group.id}`}
                  label={group.label.replace(/\n/g, ' ')}
                  prompt={group.prompt}
                  count={group.cards.length}
                  noun="card"
                  answers={false}
                />
                {#if group.cards.length === 0}
                  <p class="text-sm text-base-content/70">No cards here yet.</p>
                {:else}
                  <ol class="placement-legend placement-column-cards">
                    {#each group.cards as card (card.noteId)}
                      {@render cardRow(
                        placement,
                        card,
                        placement.cards.findIndex((candidate) => candidate.noteId === card.noteId) +
                          1,
                        true,
                      )}
                    {/each}
                  </ol>
                {/if}
              </div>
            {/each}
            <div class="prompt-stack" data-testid="placement-place" data-place="unplaced">
              <ZonePrompt
                structureId={view.structureId}
                groupId={`${placement.artifactId}:unplaced`}
                label="Not placed yet"
                prompt="Cards still waiting for a place on the map."
                count={columnGroups.unplaced.length}
                noun="card"
                answers={false}
              />
              {#if columnGroups.unplaced.length === 0}
                <p class="text-sm text-base-content/70">Every card has a place.</p>
              {:else}
                <ol class="placement-legend placement-column-cards">
                  {#each columnGroups.unplaced as card (card.noteId)}
                    {@render cardRow(
                      placement,
                      card,
                      placement.cards.findIndex((candidate) => candidate.noteId === card.noteId) +
                        1,
                      true,
                    )}
                  {/each}
                </ol>
              {/if}
            </div>
          </div>
        {:else}
          <div class="placement-layout">
            <div class="placement-main">
              {#if unplaced.length > 0}
                <div class="placement-tray" data-testid="placement-tray" data-scroll-x>
                  <div class="placement-tray-head">
                    <p class="text-xs opacity-75">
                      Not placed yet — drag a dot onto the plane, or focus it and use the arrow
                      keys.
                    </p>
                    {#if unplaced.length > 1}
                      <span class="tray-cue zoom-cue">Scroll sideways for more.</span>
                    {/if}
                  </div>
                  <ul class="placement-tray-list">
                    {#each unplaced as card (card.noteId)}
                      {@const marker =
                        placement.cards.findIndex((candidate) => candidate.noteId === card.noteId) +
                        1}
                      <li class="placement-tray-item">
                        <div
                          class="placement-tray-chip note-face panel-note"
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
                          data-note-id={card.noteId}
                          style:background={inkOfCard(card, view.roster)}
                          style:--tilt="{tiltOf(card.noteId)}deg"
                          onpointerdown={(event) => startDrag(event, placement, card, true)}
                          onpointermove={(event) => moveDrag(event, placement, card, axes)}
                          onpointerup={(event) => endDrag(event, placement, card)}
                          onpointercancel={(event) => cancelDrag(event, placement, card)}
                          onkeydown={(event) => keyOn(event, placement, card, axes)}
                          onblur={(event) => blurMove(event, placement, card)}
                        >
                          <span class="placement-unplaced-text note-text">
                            {#if symbolsOf(card.text)}
                              <span class="note-symbol" aria-hidden="true">
                                {symbolsOf(card.text)?.join(' ')}
                              </span>
                              <span class="sr-only">{card.text}</span>
                            {:else}
                              {card.text}
                            {/if}
                          </span>
                          <span class="note-foot">
                            <span class="note-author">{card.ownerName}</span>
                          </span>
                        </div>
                        <div class="note-strip placement-tray-strip">
                          <span class="placement-marker">{marker}</span>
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
                    class="btn btn-sm"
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
                    style:--board-aspect={aspect ?? 8 / 5}
                  >
                    <SvgBoard
                      {board}
                      zones={declaredZones}
                      onapi={receiveBoard}
                      onready={boardReady}
                    >
                      {#if placement.revealed}
                        {#each placement.cards as card, cardIndex (card.noteId)}
                          {#each card.placements.filter((entry) => entry.owner !== ownOwner) as entry (entry.owner)}
                            {@const point = dotPlace(entry.values, axes)}
                            {@const offset = dotOffsets.get(
                              dotKey(placement.artifactId, card.noteId, entry.owner),
                            )}
                            {#if point !== null}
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
                                style:--dot-ink={inkOf(entry.owner, view.roster)}
                                style:--dot-dx="{offset?.dx ?? 0}px"
                                style:--dot-dy="{offset?.dy ?? 0}px"
                              >
                                <span class="placement-dot-mark">{cardIndex + 1}</span>
                              </div>
                            {/if}
                          {/each}
                        {/each}
                      {/if}

                      {#each placement.cards as card, cardIndex (card.noteId)}
                        {@const values = valuesOf(placement, card)}
                        {#if values !== undefined}
                          {@const point = dotPlace(values, axes)}
                          {@const offset = dotOffsets.get(
                            dotKey(placement.artifactId, card.noteId, ownOwner),
                          )}
                          {#if point !== null}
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
                              style:--dot-ink={inkOf(ownOwner, view.roster)}
                              style:--dot-dx="{offset?.dx ?? 0}px"
                              style:--dot-dy="{offset?.dy ?? 0}px"
                              onfocus={() => {
                                focusedDot = {
                                  artifactId: placement.artifactId,
                                  noteId: card.noteId,
                                };
                                focusPending = false;
                              }}
                              onpointerdown={(event) => startDrag(event, placement, card, false)}
                              onpointermove={(event) => moveDrag(event, placement, card, axes)}
                              onpointerup={(event) => endDrag(event, placement, card)}
                              onpointercancel={(event) => cancelDrag(event, placement, card)}
                              onkeydown={(event) => keyOn(event, placement, card, axes)}
                              onblur={(event) => blurMove(event, placement, card)}
                            >
                              <span class="placement-dot-mark">{cardIndex + 1}</span>
                            </div>
                          {/if}
                        {/if}
                      {/each}
                    </SvgBoard>
                  </div>
                </div>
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
                    {@const myValues = valuesOf(placement, card)}
                    {@const summaries = placement.axes.map((axis) => ({
                      axis,
                      summary: summarizeSpread(card.spread[axis]),
                    }))}
                    <li
                      class="placement-card note-unit"
                      data-testid="placement-card"
                      data-note={card.noteId}
                      data-note-id={card.noteId}
                    >
                      {#if myValues !== undefined}
                        <article
                          class="note-face panel-note"
                          style:background={inkOfCard(card, view.roster)}
                          style:--tilt="{tiltOf(card.noteId)}deg"
                        >
                          <p class="note-text" data-testid="placement-card-text">
                            {#if symbolsOf(card.text)}
                              <span class="note-symbol" aria-hidden="true">
                                {symbolsOf(card.text)?.join(' ')}
                              </span>
                              <span class="sr-only">{card.text}</span>
                            {:else}
                              {card.text}
                            {/if}
                          </p>
                          <footer class="note-foot">
                            <span class="note-author">{card.ownerName}</span>
                          </footer>
                        </article>
                      {/if}
                      <div class="placement-strip" class:note-strip={myValues !== undefined}>
                        <p class="placement-card-title">
                          <span class="placement-marker">{index + 1}</span>
                          {#if myValues === undefined}
                            <span>
                              {#if symbolsOf(card.text)}
                                <span class="note-symbol" aria-hidden="true">
                                  {symbolsOf(card.text)?.join(' ')}
                                </span>
                                <span class="sr-only">{card.text}</span>
                              {:else}
                                {card.text}
                              {/if}
                            </span>
                          {/if}
                        </p>
                        {#if myValues !== undefined}
                          <p class="text-xs opacity-75" data-testid="placement-mine">
                            {scope === 'group' ? 'Your group: ' : 'You: '}{pointText(
                              myValues,
                              axes,
                            )}
                          </p>
                          <button
                            type="button"
                            class="btn btn-xs self-start"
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
                        {#if votesId !== undefined}
                          {@const vote = voteFor(placement, card)}
                          <div
                            class="placement-vote-row"
                            data-testid="placement-vote"
                            data-note={card.noteId}
                          >
                            {#if voteBudget.budget}
                              <button
                                type="button"
                                class="placement-vote-dot"
                                data-testid="placement-vote-dot"
                                aria-label={`Put ${voteBudget.chipLabel} on ${card.text}`}
                                disabled={!vote.canAdd}
                                onclick={() => castVote(placement, card)}
                              >
                                <span class="placement-vote-mark" aria-hidden="true"></span>
                                {voteBudget.chipLabel}
                              </button>
                              {#if vote.mine}
                                <button
                                  type="button"
                                  class="btn btn-xs"
                                  data-testid="placement-vote-remove"
                                  aria-label={`Take a dot back from ${card.text}`}
                                  disabled={votesLocked}
                                  onclick={() => castVote(placement, card, true)}
                                >
                                  Take back
                                </button>
                              {/if}
                            {:else}
                              <button
                                type="button"
                                class="placement-vote-dot"
                                class:on={vote.mine}
                                data-testid="placement-vote-dot"
                                aria-pressed={vote.mine}
                                aria-label={vote.mine
                                  ? `Take your dot back from ${card.text}`
                                  : `Give a dot to ${card.text}`}
                                disabled={(!vote.mine && !vote.canAdd) ||
                                  (votesLocked && vote.mine)}
                                onclick={() => castVote(placement, card)}
                              >
                                <span class="placement-vote-mark" aria-hidden="true"></span>
                                {vote.mine ? 'Your dot' : 'Give a dot'}
                              </button>
                            {/if}
                            {#if votesRevealed}
                              <span class="placement-vote-count" data-testid="placement-vote-count">
                                {vote.dots}
                                {vote.dots === 1 ? 'dot' : 'dots'}
                              </span>
                            {/if}
                          </div>
                        {/if}
                      </div>
                    </li>
                  {/each}
                </ol>
              {/if}
            </aside>
          </div>
        {/if}

        {#if votesId !== undefined && votesRevealed}
          {@const picks = rankedPicksFor(placement)}
          <section
            class="placement-picks"
            data-testid="placement-picks"
            aria-labelledby="placement-picks-{placement.artifactId}"
          >
            <h4 id="placement-picks-{placement.artifactId}" class="label-caps opacity-80">
              Priority picks
            </h4>
            {#if picks.some((pick) => pick.votes > 0)}
              <ol class="placement-pick-list">
                {#each picks.filter((pick) => pick.votes > 0) as pick (pick.card.noteId)}
                  <li
                    class="placement-pick note-face"
                    data-testid="placement-pick"
                    data-note={pick.card.noteId}
                    data-note-id={pick.card.noteId}
                    data-rank={pick.rank}
                    data-votes={pick.votes}
                    style:background={inkOfCard(pick.card, view.roster)}
                    style:--tilt="{tiltOf(pick.card.noteId)}deg"
                  >
                    <p class="placement-pick-text note-text">
                      {#if symbolsOf(pick.card.text)}
                        <span class="note-symbol" aria-hidden="true">
                          {symbolsOf(pick.card.text)?.join(' ')}
                        </span>
                        <span class="sr-only">{pick.card.text}</span>
                      {:else}
                        {pick.card.text}
                      {/if}
                    </p>
                    <footer class="note-foot">
                      <span class="placement-marker">{pick.rank}</span>
                      <span class="note-author">{pick.card.ownerName}</span>
                      <span class="placement-pick-votes">
                        {pick.votes}
                        {pick.votes === 1 ? 'dot' : 'dots'}
                      </span>
                    </footer>
                  </li>
                {/each}
              </ol>
            {:else}
              <p class="text-sm opacity-75" data-testid="placement-picks-empty">
                No dots were placed.
              </p>
            {/if}
          </section>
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
  .placement-write {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    width: min(100%, 40rem);
    min-width: 0;
  }
  /* The read-only options board holds at least one note before its composer, never a sliver. */
  .placement-write > :global(.board-frame) {
    flex: none;
    height: auto;
    min-height: calc(var(--note-min-h) + 2rem);
  }
  .placement-write > :global(.board-frame) :global(.board-wrap) {
    flex: none;
  }
  .placement-write > :global(.board-frame) :global(.note-board) {
    flex: none;
    min-height: var(--note-min-h);
    overflow: visible;
  }
  .placement-write > :global(*) {
    min-width: 0;
  }
  .placement-panel {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: 0.75rem;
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
  /* One row of whole cards beside the plane; a sideways scroll with a cue, never a nested
     vertical scroller cutting a card off. */
  .placement-tray {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: 0.35rem;
    padding: 0.5rem 0.25rem 0.75rem;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: thin;
    scrollbar-color: color-mix(in oklab, var(--color-base-content) 45%, transparent) transparent;
    border-bottom: 1px solid color-mix(in oklab, var(--color-base-content) 14%, transparent);
  }
  .placement-tray-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.25rem 0.75rem;
  }
  .tray-cue {
    flex: none;
  }
  .placement-tray-list {
    display: flex;
    flex-wrap: nowrap;
    align-items: flex-start;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .placement-tray-item {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: 0.35rem;
    width: var(--note-w);
    min-width: 0;
  }
  .placement-tray-chip {
    width: 100%;
    cursor: grab;
    touch-action: none;
    user-select: none;
  }
  .placement-tray-strip {
    align-items: flex-start;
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
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    min-width: 0;
    overflow: hidden;
  }
  .placement-field {
    display: flex;
    flex: 1 0 auto;
    flex-direction: column;
    /* The plane never collapses under a long tray: the surface scrolls instead. */
    min-height: clamp(18rem, 55dvh, 40rem);
    container-type: size;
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
  .placement-frame :global(.svg-board) {
    height: 100%;
  }
  .placement-field.zoomed .placement-frame {
    width: max(
      40rem,
      min(calc(100cqw - 1.8rem), calc((100cqh - 1.8rem) * var(--board-aspect, 1.6)))
    );
  }
  /* On a phone the plane belongs to the board's single scroll region and comes before the
     unplaced options: sized from its frame's aspect ratio so a drag can reach all of it, and
     pinned at the top while the option chips scroll beneath it. */
  @media (max-width: 40rem) {
    .placement-surface {
      height: auto;
      min-height: 100%;
      overflow: visible;
    }
    .placement-field {
      order: 1;
      flex: none;
      height: auto;
      min-height: 0;
      position: sticky;
      top: 0;
      z-index: 5;
      padding-block: 0.5rem;
      background: var(--color-base-100);
      container-type: inline-size;
    }
    .placement-scroll {
      display: block;
      flex: none;
      align-content: normal;
      padding: 0;
      overflow: visible;
    }
    .placement-frame {
      width: 100%;
      aspect-ratio: var(--board-aspect, 8 / 5);
    }
    .placement-field.zoomed .placement-frame {
      width: max(40rem, 100%);
    }
    .placement-field.zoomed .placement-scroll {
      overflow-x: auto;
    }
    .placement-tray {
      order: 2;
      padding: 0.25rem 0 0.5rem;
      overflow: visible;
      border-bottom: 0;
      border-top: 1px solid color-mix(in oklab, var(--color-base-content) 14%, transparent);
    }
    .placement-tray-list {
      flex-wrap: wrap;
    }
    .placement-tray-item {
      width: min(100%, var(--note-w));
    }
    .tray-cue {
      display: none;
    }
  }
  .placement-cards {
    min-width: 0;
    min-height: 0;
    overflow-y: auto;
  }
  .placement-votes {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 0.9rem;
  }
  .placement-vote-status,
  .placement-vote-hint {
    margin: 0;
    font-size: 0.875rem;
  }
  .placement-vote-status {
    font-weight: 600;
  }
  .placement-vote-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.45rem;
    margin-top: 0.25rem;
  }
  .placement-vote-dot {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-height: 2rem;
    padding: 0.2rem 0.55rem;
    border: 1.5px solid var(--color-base-content);
    border-radius: var(--radius-pill, 9999px);
    background: transparent;
    color: var(--color-base-content);
    font-size: 0.75rem;
  }
  .placement-vote-dot .placement-vote-mark {
    width: 0.8rem;
    height: 0.8rem;
    border: 2px dashed var(--color-base-content);
    border-radius: var(--radius-pill, 9999px);
  }
  .placement-vote-dot.on {
    background: var(--color-base-content);
    color: var(--color-base-100);
  }
  .placement-vote-dot.on .placement-vote-mark {
    background: var(--color-base-100);
    border-color: var(--color-base-100);
  }
  .placement-vote-dot:disabled {
    opacity: 0.4;
  }
  .placement-vote-count {
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
    opacity: 0.8;
  }
  .placement-picks {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .placement-picks h4 {
    margin: 0;
  }
  .placement-pick-list {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .placement-pick {
    min-width: 0;
  }
  .placement-pick .placement-pick-votes {
    margin-left: auto;
  }
  .placement-pick-votes {
    flex: none;
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
    opacity: 0.8;
  }
  .placement-legend {
    display: grid;
    gap: 0.75rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .placement-card {
    gap: 0.4rem;
    min-width: 0;
    padding: 0;
    background: none;
  }
  .placement-strip {
    align-items: flex-start;
  }
  .placement-card-title {
    display: flex;
    align-items: baseline;
    gap: 0.45rem;
    margin: 0;
    font-size: 1rem;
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
    transform: translate(calc(-50% + var(--dot-dx, 0px)), calc(-50% + var(--dot-dy, 0px)));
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
    font-size: 0.75rem;
    font-weight: 700;
    line-height: 1;
    pointer-events: none;
  }
  .placement-dot.other .placement-dot-mark {
    font-size: 0.75rem;
  }
  .column-probe {
    position: fixed;
    top: 0;
    left: -1000px;
    width: 10px;
    height: 10px;
    overflow: hidden;
    opacity: 0;
    pointer-events: none;
  }
  .column-probe :global(.svg-board) {
    width: 10px;
    height: 10px;
    aspect-ratio: auto;
  }
  .placement-column {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    min-width: 0;
  }
  .placement-column-cards {
    gap: 0.75rem;
  }
  .placement-move {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .placement-move select {
    width: 100%;
    max-width: 20rem;
    min-height: 2.75rem;
  }
  .placement-sliders {
    display: grid;
    gap: 0.35rem;
  }
  .placement-slider {
    display: grid;
    grid-template-columns: 5rem minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.875rem;
  }
  .placement-slider input {
    width: 100%;
    min-height: 2.75rem;
    accent-color: var(--color-base-content);
  }
  .placement-slider-track {
    height: 0.375rem;
    border-radius: var(--radius-pill, 9999px);
    background: color-mix(in oklab, var(--color-base-content) 20%, transparent);
  }
  .placement-slider-unplaced .btn {
    min-height: 2.75rem;
  }
  .placement-surface.column-view .placement-card {
    padding: 0;
  }
  .placement-surface.column-view .btn,
  .placement-surface.column-view .placement-vote-dot {
    min-height: 2.75rem;
    min-width: 2.75rem;
  }
  @media (prefers-reduced-motion: reduce) {
    .placement-dot {
      transition: none;
    }
  }
</style>
