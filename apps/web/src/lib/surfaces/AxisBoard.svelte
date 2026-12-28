<script lang="ts">
  // The axis board (Folding Spectrogram's line, the STAR compass; VISUAL_LIBRARIES.md §4.6).
  // Each person places a dot on each axis of the step's SVG board (ADR 0040 §4). Their own dots
  // are theirs to drag or step from the keyboard; everybody else's show where they stand,
  // unnamed where the step shows only a group and named where it shows the room. A fold joins a
  // pair's or trio's dots; a complete STAR draws its shape, and the mean of the shown shapes sits
  // over them.
  //
  // The board's `[data-axis]` paths are measured through `SvgBoard`: dragging computes a value
  // from the pointer's nearest point on the axis rather than through dnd-kit's axis-locking
  // modifiers.

  import type { ArtifactView } from '@libcon/agent-peer';
  import type { BoardAxis } from '@libcon/protocol';

  import { asPlacedCard, type SurfaceProps } from './props';
  import { audienceCue } from './audience';
  import { clamp01, type BoardCard } from './board';
  import {
    axisPercent,
    axisTitle as titleOf,
    crowdedLabels,
    directionOf,
    type LabelBox,
    laneOffset,
    lanesOf,
    meanOf,
    polygonPoints,
    roundPosition,
  } from './axis';
  import { rungMark } from './ladder';
  import { reducedMotion, settle as settleMotion } from './motion';
  import FaceText from '#lib/notes/FaceText.svelte';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { getUndoContext } from '../ui/undo.svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import AxisColumn from './AxisColumn.svelte';
  import NoteBoard from './NoteBoard.svelte';
  import RelayedBy from '#lib/RelayedBy.svelte';
  import SvgBoard from './SvgBoard.svelte';
  import { boardAspect, type BoardPoint } from './svg-board';
  import { inkOf } from './template';
  import { longPressTip } from '#lib/ui/tip';
  import { createBoardApi } from './interaction/board-api.svelte';
  import { axisPointAtValue, axisValueAtPointer } from './interaction/hit-test';
  import { createPointerDrag } from './interaction/pointer-drag.svelte';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  let { view, ownPeerId }: SurfaceProps = $props();

  const column = $derived(viewPrefs.column);
  const board = $derived(view.surface?.board);
  const axes = $derived<readonly BoardAxis[]>(board?.axes ?? []);
  const aspect = $derived(board ? boardAspect(board.svg) : 8 / 5);
  const height = $derived(1000 / aspect);
  /** Two values closer than this (of the whole axis) fan out across it. */
  const LANE_GAP = 0.05;
  /** The spacing of fanned-out dots, in rem, perpendicular to their axis. */
  const LANE_REM = 1.1;
  const reduced = $derived(typeof window !== 'undefined' && reducedMotion());
  const undo = getUndoContext();

  /**
   * Whose placements this board shows: everybody's on a step the room shares, otherwise mine and
   * my group's, as on the template board.
   */
  const shownOwner = (owner: string): boolean =>
    view.visibility === 'all' ||
    owner === ownPeerId ||
    (view.myGroup?.members.includes(owner) ?? false);

  const positionId = $derived(view.artifacts.find((a) => a.kind === 'position')?.artifactId);
  /** Each shown person's place on the axes. Mine is always listed, placed or not. */
  const people = $derived(
    view.artifacts.filter(
      (a) =>
        a.kind === 'position' &&
        a.artifactId === positionId &&
        (a.owner === ownPeerId || shownOwner(a.owner)),
    ),
  );
  const mine = $derived(people.find((person) => person.owner === ownPeerId));
  const others = $derived(
    people.filter((person) => person.owner !== ownPeerId && person.position !== undefined),
  );

  const valueOf = (person: ArtifactView | undefined, axis: BoardAxis): number | undefined =>
    person?.position?.[axis.id];

  /** My value per axis while I drag it, and after I let go until the room's echo catches up. */
  let pending = $state<Partial<Record<string, number>>>({});
  const myValue = (axis: BoardAxis): number | undefined => pending[axis.id] ?? valueOf(mine, axis);

  function settle(axisId: string): void {
    pending = Object.fromEntries(Object.entries(pending).filter(([id]) => id !== axisId));
  }

  /** The step whose axes these are: a new step drops any place still in flight. */
  const stepKey = $derived(`${view.stepId}\u0000${positionId ?? ''}`);
  $effect(() => {
    void stepKey;
    pending = {};
  });

  $effect(() => {
    for (const axis of axes) {
      const value = pending[axis.id];
      if (value !== undefined && valueOf(mine, axis) === value) settle(axis.id);
    }
  });

  function setLive(axis: BoardAxis, value: number): void {
    pending = { ...pending, [axis.id]: roundPosition(clamp01(value)) };
  }

  /**
   * Send my value on one axis; a value the room already holds is not sent again. A move undoes
   * to my previous value; my first placement has none, so it is not undone.
   */
  function commit(axis: BoardAxis): void {
    const value = pending[axis.id];
    const before = valueOf(mine, axis);
    if (positionId === undefined || value === undefined || value === before) return;
    actions.dispatch(build.setPosition(positionId, axis.id, value));
    if (before !== undefined) {
      const id = positionId;
      undo?.push({
        label: `Undo: move "${titleOf(axis)}"`,
        undo: () => actions.dispatch(build.setPosition(id, axis.id, before)),
      });
    }
  }

  /** The SVG board's imperative API and its readiness tick. */
  const boardApi = createBoardApi();

  function axisPointOf(axisId: string, value: number): BoardPoint | null {
    void boardApi.epoch;
    return axisPointAtValue(boardApi.api, axisId, value);
  }

  /** Each axis's start (0) and end (1) as board fractions, for arrow-key direction. */
  const axisEnds = $derived.by(() => {
    void boardApi.epoch;
    const ends = new SvelteMap<string, { from: BoardPoint; to: BoardPoint }>();
    for (const axis of axes) {
      const from = axisPointAtValue(boardApi.api, axis.id, 0);
      const to = axisPointAtValue(boardApi.api, axis.id, 1);
      if (from !== null && to !== null) ends.set(axis.id, { from, to });
    }
    return ends;
  });

  /** On a phone the axes fit the screen; zoomed, they keep their readable size and scroll. */
  let zoomed = $state(false);

  function valueAt(axis: BoardAxis, event: PointerEvent): number | undefined {
    return axisValueAtPointer(boardApi.api, axis.id, event);
  }

  /** One pointer drag along the axis under it: drag, then commit; a cancelled drag settles back. */
  const drag = createPointerDrag<BoardAxis, BoardAxis>({
    begin: (_event, axis) => axis,
    move: (event, axis) => {
      const value = valueAt(axis, event);
      if (value !== undefined) setLive(axis, value);
    },
    end: (_event, axis) => commit(axis),
    cancel: (_event, axis) => settle(axis.id),
  });

  /** Arrow keys step along the axis (Shift for bigger steps); Home and End go to its ends. */
  function keyOn(event: KeyboardEvent, axis: BoardAxis): void {
    const current = myValue(axis) ?? 0.5;
    const step = event.shiftKey ? 0.2 : 0.05;
    let next: number | undefined;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = 1;
    else {
      const ends = axisEnds.get(axis.id);
      const direction = ends === undefined ? 0 : directionOf(ends, event.key);
      if (direction !== 0) next = current + direction * step;
    }
    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    const value = roundPosition(clamp01(next));
    if (value === myValue(axis) || positionId === undefined) return;
    setLive(axis, value);
    commit(axis);
  }

  const statementId = $derived(
    view.artifacts.find((a) => a.kind === 'notes' && a.writer !== undefined)?.artifactId,
  );
  const statements = $derived(
    view.artifacts
      .filter((a) => a.artifactId === statementId && shownOwner(a.owner))
      .map(asPlacedCard)
      .filter((card): card is BoardCard => card !== null),
  );
  const ownStatement = $derived(statements.find((card) => card.owner === ownPeerId));
  let draft = $state('');

  // A new statement is a new draft: never carry the previous step's editor text into it.
  const statementKey = $derived(`${view.stepId}\u0000${statementId ?? ''}`);
  $effect(() => {
    void statementKey;
    draft = '';
  });

  /** The first statement; once it is on the board, its own text is where it is edited. */
  function saveStatement(): void {
    const text = draft.trim();
    if (text === '' || statementId === undefined) return;
    actions.saveNote(statementId, text);
    draft = '';
  }

  function editStatement(noteId: string, text: string): void {
    if (statementId !== undefined) actions.dispatch(build.editNote(statementId, noteId, text));
  }

  /** The note artifacts this step declares beside the dots (the STAR boards), by label. */
  const noteBoards = $derived.by(() => {
    const declared = view.surface?.artifacts;
    const labels = new SvelteMap<string, string>();
    for (const artifact of view.artifacts) {
      if (artifact.kind !== 'notes' || artifact.writer !== undefined) continue;
      if (artifact.attachTo !== undefined) continue;
      if (declared !== undefined && !declared.includes(artifact.artifactId)) continue;
      if (!labels.has(artifact.artifactId)) {
        labels.set(artifact.artifactId, artifact.declarationLabel ?? artifact.label);
      }
    }
    return [...labels].map(([id, label]) => ({ id, label }));
  });

  function cardsOf(artifactId: string): BoardCard[] {
    return view.artifacts
      .filter((a) => a.artifactId === artifactId && shownOwner(a.owner))
      .map(asPlacedCard)
      .filter((card): card is BoardCard => card !== null);
  }

  /**
   * Only a step that declares the `fold` grouping folds the line: the dots of the people I
   * faced are joined to mine. A two-person group on any other step is not a fold.
   */
  const folds = $derived(view.groupingKind === 'fold');
  const group = $derived(view.myGroup);
  const partners = $derived(
    folds && group !== null && group.members.length <= 3
      ? others.filter((person) => group.members.includes(person.owner))
      : [],
  );

  /** A polygon through one value per axis, or `null` while any axis is unset. */
  function pointsOf(values: readonly (number | undefined)[]): string | null {
    if (board === undefined) return null;
    return polygonPoints(
      axes.map((axis) => axis.id),
      values,
      axisPointOf,
      height,
    );
  }

  /** The STAR shapes: mine, each other shown person's, and the mean of the shown shapes. */
  const shapes = $derived.by(() => {
    if (board === undefined || axes.length < 3) return [];
    const list: { key: string; kind: 'mine' | 'other' | 'mean'; points: string }[] = [];
    const mineShape = pointsOf(axes.map((axis) => myValue(axis)));
    if (mineShape !== null) list.push({ key: 'mine', kind: 'mine', points: mineShape });
    for (const person of others) {
      const points = pointsOf(axes.map((axis) => valueOf(person, axis)));
      if (points !== null) list.push({ key: person.owner, kind: 'other', points });
    }
    if (others.length > 0) {
      const mean = pointsOf(
        axes.map((axis) =>
          meanOf(
            people.map((person) =>
              person.owner === ownPeerId ? myValue(axis) : valueOf(person, axis),
            ),
          ),
        ),
      );
      if (mean !== null) list.push({ key: 'mean', kind: 'mean', points: mean });
    }
    return list;
  });

  /** Each axis's fan-out lanes for the other people's dots on it. */
  const lanes = $derived.by(() => {
    const byAxis = new SvelteMap<string, number[]>();
    for (const axis of axes) {
      byAxis.set(
        axis.id,
        lanesOf(
          others.map((person) => valueOf(person, axis)),
          LANE_GAP,
        ),
      );
    }
    return byAxis;
  });

  /** A dot's fan-out offset from its axis, in rem, perpendicular to the axis on screen. */
  function offsetOf(axisId: string, lane: number): BoardPoint {
    const ends = axisEnds.get(axisId);
    return ends === undefined ? { x: 0, y: 0 } : laneOffset(ends, lane, aspect, LANE_REM);
  }

  function dotStyle(axis: BoardAxis, value: number, lane: number): string {
    const point = axisPointOf(axis.id, value) ?? { x: 0.5, y: 0.5 };
    const offset = offsetOf(axis.id, lane);
    return `left: ${point.x * 100}%; top: ${point.y * 100}%; transform: translate(calc(-50% + ${offset.x.toFixed(
      3,
    )}rem), calc(-50% + ${offset.y.toFixed(3)}rem))`;
  }

  /** The names hidden where they would print over another name or my dot (`owner:axis`). */
  let crowded = $state<ReadonlySet<string>>(new Set());
  /**
   * Everything that moves a dot or its name, or prints the names at all (a reveal turns the
   * visibility to everyone's): a change re-measures where the names land. The seat is part of
   * it: a person who rejoins on a new seat prints a new name element with the same name.
   */
  const nameLayoutKey = $derived(
    JSON.stringify([
      view.visibility,
      others.map((person) => [
        person.owner,
        person.ownerName,
        axes.map((axis) => valueOf(person, axis)),
      ]),
      axes.map((axis) => myValue(axis)),
      zoomed,
      boardApi.epoch,
    ]),
  );

  /**
   * Measures the printed names after layout (and again on resize) and hides the ones that
   * would pile on each other; each person keeps at least one name, and a hidden name stays on
   * its dot as a tooltip and in the dot's accessible name.
   */
  function layoutNames(frame: HTMLElement): () => void {
    void nameLayoutKey;
    let pending = 0;
    const measure = (): void => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(() => {
        const labels = [...frame.querySelectorAll<HTMLElement>('.axis-dot-name')].map(
          (element) => ({
            key: element.dataset['key'] ?? '',
            owner: element.dataset['owner'] ?? '',
            box: element.getBoundingClientRect(),
          }),
        );
        const blockers: LabelBox[] = [...frame.querySelectorAll<HTMLElement>('.axis-dot.mine')].map(
          (element) => element.getBoundingClientRect(),
        );
        // The drawing's own words (axis ends, titles) sit in its same-origin frame.
        const drawing = frame.querySelector('iframe');
        if (drawing !== null) {
          const at = drawing.getBoundingClientRect();
          for (const word of drawing.contentDocument?.querySelectorAll('text') ?? []) {
            const box = word.getBoundingClientRect();
            blockers.push({
              left: at.left + box.left,
              top: at.top + box.top,
              right: at.left + box.right,
              bottom: at.top + box.bottom,
            });
          }
        }
        crowded = crowdedLabels(labels, blockers);
      });
    };
    const resize = new ResizeObserver(measure);
    resize.observe(frame);
    return () => {
      cancelAnimationFrame(pending);
      resize.disconnect();
    };
  }

  /** A dot's name sits just below it (0.8rem from centre) and above the dots in paint order. */
  function labelStyle(axis: BoardAxis, value: number, lane: number): string {
    const point = axisPointOf(axis.id, value) ?? { x: 0.5, y: 0.5 };
    const offset = offsetOf(axis.id, lane);
    return `left: ${point.x * 100}%; top: ${point.y * 100}%; transform: translate(calc(-50% + ${offset.x.toFixed(
      3,
    )}rem), calc(0.8rem + ${offset.y.toFixed(3)}rem))`;
  }
</script>

<section
  class="template-surface axis-surface"
  class:column-view={column}
  data-testid="axis-board"
  data-template={board?.id}
  aria-labelledby="axis-board-heading"
>
  <h2 id="axis-board-heading" class="sr-only">{board?.title ?? 'The board'}</h2>

  {#if board && positionId !== undefined && axes.length > 0}
    {#if statementId !== undefined}
      <div class="axis-statement" data-testid="axis-statement">
        {#if view.canFacilitate && ownStatement === undefined}
          <form
            class="axis-statement-form"
            onsubmit={(event) => {
              event.preventDefault();
              saveStatement();
            }}
          >
            <label class="sr-only" for="axis-statement-input">The statement</label>
            <textarea
              id="axis-statement-input"
              class="textarea w-full"
              data-testid="axis-statement-input"
              data-note-composer={statementId}
              rows="2"
              maxlength="2000"
              placeholder="Write the statement the line is drawn on…"
              bind:value={draft}></textarea>
            <div class="axis-statement-actions">
              <button
                type="submit"
                class="btn btn-primary btn-sm"
                data-testid="axis-statement-save"
              >
                Save statement
              </button>
            </div>
          </form>
        {:else if statements.length > 0}
          {#each statements as card (card.noteId)}
            <blockquote
              class="axis-statement-text"
              data-note={card.noteId}
              data-note-id={card.noteId}
            >
              <FaceText
                text={card.text}
                editable={view.canFacilitate && card.owner === ownPeerId}
                label="the statement"
                editTestId="axis-statement-edit"
                inputTestId="axis-statement-input"
                onSave={(text) => editStatement(card.noteId, text)}
              />
            </blockquote>
          {/each}
        {:else}
          <p class="text-base-content/70">Waiting for the statement.</p>
        {/if}
      </div>
    {/if}

    <div class="axis-layout">
      <div class="axis-column">
        {#if column}
          <AxisColumn
            {view}
            {axes}
            {others}
            {myValue}
            {valueOf}
            onLive={setLive}
            onCommit={commit}
            onKey={keyOn}
          />
        {:else}
          <div class="axis-field" class:zoomed style:--board-aspect={aspect}>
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
            <div class="diagram-scroll">
              <div
                class="axis-frame"
                style:--board-aspect={aspect}
                data-testid="axis-frame"
                {@attach layoutNames}
              >
                <SvgBoard {board} onapi={boardApi.onapi} onready={boardApi.onready}>
                  <svg
                    class="axis-overlay"
                    viewBox="0 0 1000 {height}"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                    style="position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible"
                  >
                    {#each shapes as shape (shape.key)}
                      <polygon class="axis-shape {shape.kind}" points={shape.points} />
                    {/each}
                    {#each partners as partner (partner.owner)}
                      {#each axes as axis (axis.id)}
                        {@const own = myValue(axis)}
                        {@const theirs = valueOf(partner, axis)}
                        {#if own !== undefined && theirs !== undefined}
                          {@const from = axisPointOf(axis.id, own)}
                          {@const to = axisPointOf(axis.id, theirs)}
                          {#if from !== null && to !== null}
                            <line
                              class="fold-line"
                              x1={from.x * 1000}
                              y1={from.y * height}
                              x2={to.x * 1000}
                              y2={to.y * height}
                            />
                          {/if}
                        {/if}
                      {/each}
                    {/each}
                  </svg>

                  {#each others as person, index (person.owner)}
                    {#each axes as axis (axis.id)}
                      {@const value = valueOf(person, axis)}
                      {#if value !== undefined}
                        {@const lane = lanes.get(axis.id)?.[index] ?? 0}
                        {@const hidden =
                          view.visibility === 'all' && crowded.has(`${person.owner}:${axis.id}`)}
                        <div
                          class="axis-dot other"
                          class:tip={hidden}
                          data-tip={hidden ? person.ownerName : undefined}
                          data-testid="axis-dot"
                          data-owner={person.owner}
                          data-axis={axis.id}
                          role="img"
                          aria-label="{view.visibility === 'all'
                            ? person.ownerName
                            : 'Someone'}: {titleOf(axis)}, {axisPercent(value)}"
                          style="{dotStyle(axis, value, lane)}; --dot-ink: {view.visibility ===
                          'all'
                            ? inkOf(person.owner, view.roster)
                            : 'var(--color-base-content)'}"
                          style:transition={reduced ? 'none' : undefined}
                          {@attach settleMotion(value)}
                          {@attach hidden ? longPressTip : undefined}
                        ></div>
                        {#if view.visibility === 'all'}
                          <span
                            class="axis-dot-name"
                            class:crowded={hidden}
                            data-key="{person.owner}:{axis.id}"
                            data-owner={person.owner}
                            style="{labelStyle(axis, value, lane)}; --dot-ink: {inkOf(
                              person.owner,
                              view.roster,
                            )}"
                          >
                            {person.ownerName}
                            <RelayedBy name={person.relayedBy} />
                          </span>
                        {/if}
                      {/if}
                    {/each}
                  {/each}

                  {#each axes as axis (axis.id)}
                    {@const value = myValue(axis)}
                    {@const point = axisPointOf(axis.id, value ?? 0.5) ?? { x: 0.5, y: 0.5 }}
                    <div
                      class="axis-dot mine"
                      class:unset={value === undefined}
                      class:dragging={drag.dragging?.id === axis.id}
                      role="slider"
                      tabindex="0"
                      data-testid="axis-dot-mine"
                      data-participate
                      data-axis={axis.id}
                      aria-label={titleOf(axis)}
                      aria-valuemin="0"
                      aria-valuemax="100"
                      aria-valuenow={value === undefined ? undefined : Math.round(value * 100)}
                      aria-valuetext={value === undefined ? 'Not placed yet' : axisPercent(value)}
                      style="left: {point.x * 100}%; top: {point.y * 100}%; --dot-ink: {inkOf(
                        ownPeerId,
                        view.roster,
                      )}"
                      onpointerdown={(event) => drag.start(event, axis)}
                      onpointermove={drag.move}
                      onpointerup={drag.end}
                      onpointercancel={drag.cancel}
                      onkeydown={(event) => keyOn(event, axis)}
                    ></div>
                  {/each}
                </SvgBoard>
              </div>
            </div>
          </div>
          {#if axes.some((axis) => myValue(axis) === undefined)}
            <div class="prompt-stack axis-group axis-unplaced" data-testid="axis-unplaced">
              <ZonePrompt
                structureId={view.structureId}
                groupId="axis-unplaced-board"
                label="Not placed yet"
                prompt="Axes still waiting for your dot."
                count={axes.filter((axis) => myValue(axis) === undefined).length}
                noun="axis"
                nouns="axes"
              />
              <ul class="axis-unplaced-list" aria-label="Axes not placed yet">
                {#each axes.filter((axis) => myValue(axis) === undefined) as axis (axis.id)}
                  <li>
                    <button
                      type="button"
                      class="btn btn-sm btn-outline"
                      data-testid="axis-place"
                      data-axis={axis.id}
                      onclick={() => {
                        setLive(axis, 0.5);
                        commit(axis);
                      }}
                    >
                      Place {titleOf(axis)} at the middle
                    </button>
                  </li>
                {/each}
              </ul>
            </div>
          {/if}
        {/if}
        {#if partners.length > 0 && axes.some((axis) => myValue(axis) !== undefined)}
          <p class="axis-fold text-base-content/70" data-testid="axis-fold">
            Folded with {partners
              .map((person) =>
                person.relayedBy
                  ? `${person.ownerName} (relayed by ${person.relayedBy})`
                  : person.ownerName,
              )
              .join(', ')}
          </p>
        {/if}
        {#if axes.some((axis) => myValue(axis) === undefined)}
          <p class="axis-hint text-base-content/70">
            {column
              ? 'Move each slider to where you stand.'
              : 'Drag your dot to where you stand, or use the arrow keys.'}
          </p>
        {/if}
      </div>

      {#if noteBoards.length > 0}
        <div class="axis-notes-column">
          {#each noteBoards as board, index (board.id)}
            {@const audience = audienceCue(view, board.id)}
            <!-- The board's row in the phone grid (surfaces-template.css): the compass is row 1. -->
            <section class="axis-notes" aria-label={board.label} style:--axis-row={index + 2}>
              <div class="prompt-stack">
                <ZonePrompt
                  structureId={view.structureId}
                  groupId={`notes-${board.id}`}
                  label={board.label}
                  count={cardsOf(board.id).length}
                />
                <NoteBoard
                  cards={cardsOf(board.id)}
                  {ownPeerId}
                  roster={view.roster}
                  stepId={view.stepId}
                  audience={audience.audience}
                  audienceLabel={audience.label}
                  rungLabel={(stepId) => rungMark(view.structureSteps, stepId)}
                  testId="axis-notes-{board.id}"
                  emptyText="Write your first {board.label.toLowerCase()}."
                  composerPlaceholder="Write to {board.label}…"
                  composerArtifact={board.id}
                  onAdd={(text) => actions.saveNote(board.id, text)}
                  onEdit={(card, text) =>
                    actions.dispatch(build.editNote(card.artifactId, card.noteId, text))}
                  onMove={(card, x, y) =>
                    actions.dispatch(build.moveNote(card.artifactId, card.noteId, x, y))}
                  onDelete={(card) =>
                    actions.dispatch(build.deleteNote(card.artifactId, card.noteId))}
                />
              </div>
            </section>
          {/each}
        </div>
      {/if}
    </div>
  {:else}
    <p class="p-4 text-base-content/70" data-testid="axis-missing">
      This build cannot draw this step's diagram.
    </p>
  {/if}
</section>

<style>
  /* The fold's statement is the main text of the board, not a caption: padded, display face,
     and comfortably above the axis end-words. */
  .axis-statement {
    padding: 0.25rem 0 0.5rem;
  }
  .axis-statement-text {
    margin: 0;
    padding: 0.5rem 0.75rem;
    font-family: var(--font-display);
    font-size: 1.5rem;
    font-weight: 700;
    line-height: 1.25;
  }
  /* The statement keeps the display face whether it is read or edited in place. */
  .axis-statement-text :global(.note-text) {
    padding-right: 0;
    font: inherit;
  }
  /* A name with no room keeps its box for the next measure but prints nothing: its dot shows
     it as a tooltip. */
  .axis-dot-name.crowded {
    visibility: hidden;
  }
  /* The tooltip's anchor rule (`.tip`) sets a relative position; the dot stays placed. */
  .axis-dot.tip {
    position: absolute;
  }
</style>
