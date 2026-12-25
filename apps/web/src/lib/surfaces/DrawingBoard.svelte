<script lang="ts">
  // The drawing page of Drawing Together (canvas-family contract §6.3). One fixed 4:3 page
  // that a step asks of in one of four modes (`modeOf`): a draft to make (with earlier drafts
  // shown small beside it), a read of a partner's draft from a rotating step, a gallery of
  // everyone's drafts with a themes board under it, or a practice page that keeps nothing.
  //
  // A pen draws on the page: perfect-freehand outlines the stroke as it is drawn, and the
  // finished stroke is simplified to the codec's point budget and sent as one mark. A stamp
  // is one of five symbols, placed by dragging it from the palette onto the page, or by
  // arming it with a press and tapping the page. Keyboard: the page takes focus, arrows move
  // a cursor, digits 1–5 stamp a symbol at it. Each mark a draft commits pushes one entry on
  // the room's undo stack, so Ctrl+Z and the rail's Undo reach it; the Undo button here pops
  // the newest of this page's entries. The ink meter shows what the drawing holds of its
  // allowance; a mark that would overfill the page is refused locally.

  import { DragDropProvider } from '@dnd-kit/svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import {
    Feedback,
    PointerActivationConstraints,
    PointerSensor,
    type DragEndEvent,
  } from '@dnd-kit/dom';
  import {
    decodeMarks,
    encodeMark,
    fitPoints,
    inkAllowance,
    SYMBOLS,
    type DrawingSymbol,
    type Mark,
    type Point,
    type Stamp,
  } from '@libcon/engine';

  import {
    drawRefusal,
    INK,
    INK_NAMES,
    latestDrafts,
    modeOf,
    nudge,
    PEN_WIDTH,
    PRACTICE_ALLOWANCE,
    pageOf,
    SIZES,
    STAMP_SIDE,
    type Size,
  } from './drawing';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { audienceCue } from './audience';
  import DrawingArt from './DrawingArt.svelte';
  import DropZone from './DropZone.svelte';
  import NoteBoard from './NoteBoard.svelte';
  import SymbolChip from './SymbolChip.svelte';
  import { asCard, type SurfaceProps } from './props';
  import { getUndoContext, type UndoEntry } from '../ui/undo.svelte';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  let { view, ownPeerId }: SurfaceProps = $props();

  // A pen and a finger press in the page; a mouse needs 4px of travel, a finger a 250ms press,
  // so a tap still arms a symbol. Chips are buttons, so the drag may start on them.
  const SENSORS = [
    PointerSensor.configure({
      activationConstraints: (event) =>
        event.pointerType === 'touch'
          ? [new PointerActivationConstraints.Delay({ value: 250, tolerance: 5 })]
          : [new PointerActivationConstraints.Distance({ value: 4 })],
      preventActivation: () => false,
    }),
  ];

  const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };

  const drawingArtifact = $derived(view.artifacts.find((artifact) => artifact.kind === 'drawing'));
  const drawingId = $derived(drawingArtifact?.artifactId);
  const drawingsFrom = $derived(view.surface?.drawingsFrom ?? []);
  const mode = $derived(
    modeOf({
      ownDrawing: drawingArtifact !== undefined,
      drawingsFrom,
      rotating: view.groupingKind === 'rotatePairs',
    }),
  );
  const canDraw = $derived(mode === 'draft' || mode === 'practice');

  // A practice page keeps its marks here and forgets them at the next step; a draft's marks
  // are the drawing artifact's text, so they survive a reload and come back from the echo.
  let localMarks = $state<Mark[]>([]);
  // The undo entries this page pushed for its own draft marks. The room's stack holds them
  // too; this set tells the Undo button which of the stack's entries are this page's.
  const drawn = new SvelteSet<UndoEntry>();
  const undoStack = getUndoContext();
  $effect(() => {
    void view.stepId;
    localMarks = [];
    drawn.clear();
    refused = false;
  });

  const ownMarks = $derived(decodeMarks(drawingArtifact?.text ?? '') ?? []);
  const marks = $derived(mode === 'practice' ? localMarks : ownMarks);
  const inkText = $derived(
    mode === 'practice'
      ? marks.map((mark) => encodeMark(mark)).join(';')
      : (drawingArtifact?.text ?? ''),
  );
  // The engine divides the ink by every drawing the structure declares; the view carries only
  // the drawings this page is built from, so a first draft is allowed a little more than the
  // engine accepts. The engine's refusal stands (VISUAL_LIBRARIES notes this view gap).
  const allowance = $derived(
    mode === 'practice'
      ? PRACTICE_ALLOWANCE
      : inkAllowance(
          view.roster.filter((member) => !member.agent && !member.guest).length,
          drawingsFrom.length + 1,
        ),
  );
  const fill = $derived(Math.min(100, (inkText.length / Math.max(1, allowance)) * 100));

  let refused = $state(false);
  let colour = $state(0);
  let size = $state<Size>(2);
  let armed = $state<DrawingSymbol | null>(null);
  let stroke = $state<{
    kind: 'stroke';
    colour: number;
    size: Size;
    pressure: boolean;
    points: Point[];
  } | null>(null);
  let cursor = $state<Point>({ x: 500, y: 375 });
  let focused = $state(false);
  let pageEl = $state<SVGSVGElement | null>(null);

  const priorDrafts = $derived(latestDrafts(view.priorRungs, drawingsFrom));
  const priorMine = $derived(priorDrafts.get(ownPeerId));
  const partner = $derived(view.myGroup?.members.find((member) => member !== ownPeerId));
  const partnerName = $derived(
    partner === undefined
      ? undefined
      : (view.roster.find((member) => member.peer === partner)?.name ?? 'your partner'),
  );
  const partnerDraft = $derived(partner === undefined ? undefined : priorDrafts.get(partner));
  const notesId = $derived(view.surface?.artifacts?.[0]);
  const themeCards = $derived(view.artifacts.flatMap((artifact) => asCard(artifact) ?? []));
  const themesLabel = $derived(
    view.artifacts.find((artifact) => artifact.artifactId === notesId)?.label ?? 'Themes',
  );
  const column = $derived(viewPrefs.column);

  function stampMark(point: Point, symbol: DrawingSymbol): Stamp {
    return { kind: 'stamp', colour, symbol, x: point.x, y: point.y, size: STAMP_SIDE[size] };
  }

  function add(mark: Mark) {
    if (drawRefusal(marks, mark, inkText, allowance) !== null) {
      refused = true;
      return;
    }
    refused = false;
    if (mode === 'practice') {
      localMarks.push(mark);
      return;
    }
    if (drawingId === undefined) return;
    actions.dispatch(build.draw(drawingId, encodeMark(mark)));
    const entry: UndoEntry = {
      label: mark.kind === 'stroke' ? 'Undo: stroke' : `Undo: ${mark.symbol}`,
      undo: () => actions.dispatch(build.undoMark(drawingId)),
    };
    drawn.add(entry);
    undoStack?.push(entry);
  }

  // Undo this page's newest draft mark. A practice page pops its own marks instead.
  function undo() {
    refused = false;
    if (mode === 'practice') {
      localMarks.pop();
      return;
    }
    const entry = undoStack?.entries.findLast((candidate) => drawn.has(candidate));
    if (entry === undefined || undoStack === undefined) return;
    undoStack.remove(entry);
    entry.undo();
  }

  function pointAt(event: PointerEvent): Point | null {
    if (pageEl === null) return null;
    const point = pageOf({ x: event.clientX, y: event.clientY }, pageEl.getBoundingClientRect());
    if (point === null) return null;
    return event.pointerType === 'pen' ? { ...point, pressure: event.pressure } : point;
  }

  function pressPage(event: PointerEvent) {
    if (!canDraw || event.button !== 0) return;
    const point = pointAt(event);
    if (point === null) return;
    pageEl?.setPointerCapture(event.pointerId);
    if (armed !== null) {
      add(stampMark(point, armed));
      armed = null;
      return;
    }
    stroke = {
      kind: 'stroke',
      colour,
      size,
      pressure: event.pointerType === 'pen',
      points: [point],
    };
  }

  function moveOnPage(event: PointerEvent) {
    if (stroke === null) return;
    const point = pointAt(event);
    if (point !== null) stroke.points.push(point);
  }

  function endStroke() {
    if (stroke === null) return;
    const done = stroke;
    stroke = null;
    add({ ...done, points: fitPoints(done.points) });
  }

  function dropped(event: DragEndEvent) {
    const symbol = SYMBOLS.find((name) => `symbol:${name}` === String(event.operation.source?.id));
    if (event.canceled || String(event.operation.target?.id) !== 'page') return;
    if (symbol === undefined || pageEl === null) return;
    const point = pageOf(event.operation.position.current, pageEl.getBoundingClientRect());
    if (point !== null) add(stampMark(point, symbol));
  }

  function keyOnPage(event: KeyboardEvent) {
    const step = ARROWS[event.key];
    if (step !== undefined) {
      event.preventDefault();
      cursor = nudge(cursor, step[0], step[1]);
      return;
    }
    const symbol = SYMBOLS[Number(event.key) - 1];
    if (canDraw && symbol !== undefined) {
      event.preventDefault();
      add(stampMark(cursor, symbol));
    }
  }
</script>

<DragDropProvider
  sensors={SENSORS}
  plugins={(defaults) => [
    ...defaults.filter((plugin) => plugin !== Feedback),
    Feedback.configure({ dropAnimation: null }),
  ]}
  onDragEnd={dropped}
>
  <section
    class="drawing-surface"
    class:gallery={mode === 'gallery'}
    data-testid="drawing-board"
    data-column={mode === 'gallery' && column ? '' : undefined}
  >
    {#if mode === 'practice'}
      <p class="text-base-content/70" data-testid="practice-label">Practice — not kept</p>
    {/if}

    {#if canDraw}
      <div class="drawing-tools" role="toolbar" aria-label="Drawing tools">
        <div class="tool-group" role="group" aria-label="Ink colour">
          {#each INK as ink, index (ink)}
            <button
              type="button"
              class="swatch"
              data-testid="colour-{INK_NAMES[index]}"
              aria-label={INK_NAMES[index]}
              aria-pressed={colour === index}
              style:background={ink}
              onclick={() => (colour = index)}
            ></button>
          {/each}
        </div>
        <div class="tool-group" role="group" aria-label="Size">
          {#each SIZES as step (step)}
            <button
              type="button"
              class="btn btn-sm btn-square"
              class:btn-active={size === step}
              data-testid="size-{step}"
              aria-label="Size {step}"
              aria-pressed={size === step}
              onclick={() => (size = step)}
            >
              <span
                class="size-dot"
                style:width="{PEN_WIDTH[step] / 2}px"
                style:height="{PEN_WIDTH[step] / 2}px"
              ></span>
            </button>
          {/each}
        </div>
        <div class="tool-group" role="group" aria-label="Symbols">
          {#each SYMBOLS as symbol (symbol)}
            <SymbolChip
              {symbol}
              {colour}
              pressed={armed === symbol}
              onpick={() => (armed = armed === symbol ? null : symbol)}
            />
          {/each}
        </div>
        <button
          type="button"
          class="btn btn-sm btn-outline"
          data-testid="undo-mark"
          disabled={marks.length === 0}
          onclick={undo}
        >
          Undo
        </button>
      </div>

      <div class="drawing-stage">
        <DropZone id="page" class="drawing-page" data-testid="drawing-page">
          <DrawingArt
            bind:element={pageEl}
            {marks}
            live={stroke}
            label="Drawing page"
            data-testid="drawing-art"
            role="application"
            tabindex={0}
            onpointerdown={pressPage}
            onpointermove={moveOnPage}
            onpointerup={endStroke}
            onpointercancel={endStroke}
            onkeydown={keyOnPage}
            onfocus={() => (focused = true)}
            onblur={() => (focused = false)}
          >
            {#if focused}
              <circle class="page-cursor" cx={cursor.x} cy={cursor.y} r="14" aria-hidden="true" />
            {/if}
          </DrawingArt>
        </DropZone>
      </div>

      <div
        class="ink-meter"
        data-testid="ink-meter"
        role="meter"
        aria-label="Ink used"
        aria-valuemin={0}
        aria-valuemax={allowance}
        aria-valuenow={inkText.length}
      >
        <span style:width="{fill}%"></span>
      </div>
      {#if refused}
        <p class="text-error" data-testid="page-full" role="status">
          Page full — undo to keep drawing
        </p>
      {/if}
    {/if}

    {#if mode === 'draft' && priorMine !== undefined}
      <div class="drawing-row">
        <figure class="prior-draft" data-testid="prior-draft">
          <DrawingArt marks={decodeMarks(priorMine.text) ?? []} label="Your first drawing" />
          <figcaption class="text-sm text-base-content/70">Your first drawing</figcaption>
        </figure>
      </div>
    {/if}

    {#if mode === 'read'}
      <p class="drawing-lead" data-testid="drawing-partner">
        {partnerName === undefined
          ? 'Reading each other’s drawings'
          : `Reading ${partnerName}’s drawing`}
      </p>
      <div class="drawing-row">
        {#if partnerDraft !== undefined && partner !== undefined}
          <figure class="partner-draft" data-testid="partner-draft">
            <DrawingArt
              marks={decodeMarks(partnerDraft.text) ?? []}
              label="{partnerDraft.ownerName}'s drawing"
            />
            <figcaption class="text-sm text-base-content/70">{partnerDraft.ownerName}</figcaption>
          </figure>
        {/if}
        {#if priorMine !== undefined}
          <figure class="my-draft-small" data-testid="my-draft-small">
            <DrawingArt marks={decodeMarks(priorMine.text) ?? []} label="Your drawing" />
            <figcaption class="text-sm text-base-content/70">Your drawing</figcaption>
          </figure>
        {/if}
        {#if partnerDraft === undefined && priorMine === undefined}
          <p class="drawing-empty" data-testid="drawing-read-empty">
            No drawings yet. They appear here as people finish.
          </p>
        {:else if partnerDraft === undefined && partnerName !== undefined}
          <p class="drawing-empty" data-testid="drawing-partner-empty">
            No drawing from {partnerName} yet.
          </p>
        {/if}
      </div>
    {/if}

    {#if mode === 'gallery'}
      <ul class="gallery-grid" data-testid="gallery-grid">
        {#if priorDrafts.size === 0}
          <li class="drawing-empty" data-testid="gallery-empty">
            No drawings yet. They appear here as people finish.
          </li>
        {/if}
        {#each [...priorDrafts] as [owner, draft] (owner)}
          <li
            class="gallery-draft text-sm text-base-content/70"
            data-testid="gallery-draft"
            data-owner={owner}
          >
            <DrawingArt marks={decodeMarks(draft.text) ?? []} label="{draft.ownerName}'s drawing" />
            <span>{draft.ownerName}</span>
          </li>
        {/each}
      </ul>
      {#if notesId !== undefined}
        {@const audience = audienceCue(view, notesId)}
        <div class="prompt-stack">
          <ZonePrompt
            structureId={view.structureId}
            groupId={notesId}
            label={themesLabel}
            count={themeCards.length}
            noun="card"
          />
          <NoteBoard
            cards={themeCards}
            {ownPeerId}
            roster={view.roster}
            stepId={view.stepId}
            audience={audience.audience}
            audienceLabel={audience.label}
            testId="themes-board"
            emptyText="Write the first theme you noticed."
            composerPlaceholder="Name a theme…"
            composerArtifact={notesId}
            onAdd={(text) => actions.saveNote(notesId, text)}
            onEdit={(card, text) =>
              actions.dispatch(build.editNote(card.artifactId, card.noteId, text))}
            onMove={(card, x, y) =>
              actions.dispatch(build.moveNote(card.artifactId, card.noteId, x, y))}
            onDelete={(card) => actions.dispatch(build.deleteNote(card.artifactId, card.noteId))}
          />
        </div>
      {/if}
    {/if}
  </section>
</DragDropProvider>

<style>
  .drawing-lead {
    margin: 0;
    font-size: 1rem;
    font-weight: 600;
    text-align: center;
  }
  .drawing-empty {
    width: 100%;
    margin: 0;
    padding: 1rem;
    text-align: center;
    font-size: 0.875rem;
    color: color-mix(in oklab, var(--color-base-content) 75%, transparent);
  }
  .gallery-grid .drawing-empty {
    grid-column: 1 / -1;
  }
  /* Tool swatches carry a visible boundary even when unselected; the selected one is ringed. */
  .swatch {
    border: 1px solid color-mix(in oklab, var(--color-base-content) 45%, transparent);
  }
  .drawing-tools .btn[aria-pressed='true'] {
    background: var(--color-base-content);
    color: var(--color-base-100);
  }
  /* On a phone every drawing tool is a primary target (≥44px), including the colour swatches
     and the brush-size dots. */
  @media (max-width: 47.99rem), (pointer: coarse) {
    .drawing-tools .swatch {
      width: 2.75rem;
      height: 2.75rem;
    }
    .drawing-tools .btn {
      min-width: 2.75rem;
      min-height: 2.75rem;
    }
  }
</style>
