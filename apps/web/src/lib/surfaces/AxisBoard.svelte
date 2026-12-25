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
  import type { BoardAxis } from '@libcon/structures';

  import { asPlacedCard, type SurfaceProps } from './props';
  import { audienceCue } from './audience';
  import { clamp01, type BoardCard } from './board';
  import { directionOf, lanesOf, meanOf, roundPosition } from './axis';
  import { rungMark } from './ladder';
  import { reducedMotion, settle as settleMotion } from './motion';
  import { symbolsOf } from '#lib/notes/symbol';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { getUndoContext } from '../ui/undo.svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import NoteBoard from './NoteBoard.svelte';
  import RelayedBy from '#lib/RelayedBy.svelte';
  import SvgBoard from './SvgBoard.svelte';
  import { boardAspect, type BoardPoint, type SvgBoardApi } from './svg-board';
  import { inkOf } from './template';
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

  const axisTitle = (axis: BoardAxis): string => axis.label.replace(/\n/g, ' ');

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
        label: `Undo: move "${axisTitle(axis)}"`,
        undo: () => actions.dispatch(build.setPosition(id, axis.id, before)),
      });
    }
  }

  /** The SVG board's imperative API, and a tick that changes when its frame document loads. */
  let svgBoard = $state<SvgBoardApi | null>(null);
  let boardEpoch = $state(0);
  function receiveBoard(api: SvgBoardApi): void {
    svgBoard = api;
  }
  function boardReady(): void {
    boardEpoch += 1;
  }

  function axisPointOf(axisId: string, value: number): BoardPoint | null {
    void boardEpoch;
    return svgBoard?.axisPointAt(axisId, value) ?? null;
  }

  /** Each axis's start (0) and end (1) as board fractions, for arrow-key direction. */
  const axisEnds = $derived.by(() => {
    void boardEpoch;
    const ends = new SvelteMap<string, { from: BoardPoint; to: BoardPoint }>();
    for (const axis of axes) {
      const from = svgBoard?.axisPointAt(axis.id, 0) ?? null;
      const to = svgBoard?.axisPointAt(axis.id, 1) ?? null;
      if (from !== null && to !== null) ends.set(axis.id, { from, to });
    }
    return ends;
  });

  let drag = $state<{ axis: BoardAxis; pointer: number } | null>(null);
  /** On a phone the axes fit the screen; zoomed, they keep their readable size and scroll. */
  let zoomed = $state(false);

  function valueAt(axis: BoardAxis, event: PointerEvent): number | undefined {
    const value = svgBoard?.axisValueAt(axis.id, event.clientX, event.clientY) ?? null;
    return value === null ? undefined : value;
  }

  function grab(event: PointerEvent, axis: BoardAxis): void {
    if (event.button !== 0 || !(event.currentTarget instanceof HTMLElement)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag = { axis, pointer: event.pointerId };
  }

  function moveDot(event: PointerEvent): void {
    if (drag === null || event.pointerId !== drag.pointer) return;
    const value = valueAt(drag.axis, event);
    if (value !== undefined) setLive(drag.axis, value);
  }

  function letGo(event: PointerEvent): void {
    if (drag === null || event.pointerId !== drag.pointer) return;
    commit(drag.axis);
    drag = null;
  }

  function abandon(event: PointerEvent): void {
    if (drag === null || event.pointerId !== drag.pointer) return;
    settle(drag.axis.id);
    drag = null;
  }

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
  let editing = $state(false);
  let draft = $state('');

  // A new statement is a new draft: never carry the previous step's editor text into it.
  const statementKey = $derived(`${view.stepId}\u0000${statementId ?? ''}`);
  $effect(() => {
    void statementKey;
    editing = false;
    draft = '';
  });

  function startEdit(): void {
    draft = ownStatement?.text ?? '';
    editing = true;
  }

  function saveStatement(): void {
    const text = draft.trim();
    if (text === '' || statementId === undefined) return;
    if (ownStatement !== undefined)
      actions.dispatch(build.editNote(statementId, ownStatement.noteId, text));
    else actions.saveNote(statementId, text);
    draft = '';
    editing = false;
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
    if (board === undefined || values.some((value) => value === undefined)) return null;
    const points: string[] = [];
    for (const [index, axis] of axes.entries()) {
      const point = axisPointOf(axis.id, values[index] ?? 0);
      if (point === null) return null;
      points.push(`${point.x * 1000},${point.y * height}`);
    }
    return points.join(' ');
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
  function laneOffset(axisId: string, lane: number): BoardPoint {
    if (lane === 0) return { x: 0, y: 0 };
    const ends = axisEnds.get(axisId);
    if (ends === undefined) return { x: 0, y: 0 };
    const dx = (ends.to.x - ends.from.x) * aspect;
    const dy = ends.to.y - ends.from.y;
    const length = Math.hypot(dx, dy);
    if (length <= 0) return { x: 0, y: 0 };
    return {
      x: (lane * LANE_REM * -dy) / length,
      y: (lane * LANE_REM * dx) / length,
    };
  }

  function dotStyle(axis: BoardAxis, value: number, lane: number): string {
    const point = axisPointOf(axis.id, value) ?? { x: 0.5, y: 0.5 };
    const offset = laneOffset(axis.id, lane);
    return `left: ${point.x * 100}%; top: ${point.y * 100}%; transform: translate(calc(-50% + ${offset.x.toFixed(
      3,
    )}rem), calc(-50% + ${offset.y.toFixed(3)}rem))`;
  }

  /** A dot's name sits just below it (0.8rem from centre) and above the dots in paint order. */
  function labelStyle(axis: BoardAxis, value: number, lane: number): string {
    const point = axisPointOf(axis.id, value) ?? { x: 0.5, y: 0.5 };
    const offset = laneOffset(axis.id, lane);
    return `left: ${point.x * 100}%; top: ${point.y * 100}%; transform: translate(calc(-50% + ${offset.x.toFixed(
      3,
    )}rem), calc(0.8rem + ${offset.y.toFixed(3)}rem))`;
  }

  function percent(value: number): string {
    return `${Math.round(value * 100)}%`;
  }
</script>

<section
  class="template-surface axis-surface"
  class:column-view={column}
  data-testid="axis-board"
  data-template={board?.id}
  aria-labelledby="axis-board-heading"
>
  <h3 id="axis-board-heading" class="sr-only">{board?.title ?? 'The board'}</h3>

  {#if board && positionId !== undefined && axes.length > 0}
    {#if statementId !== undefined}
      <div class="axis-statement" data-testid="axis-statement">
        {#if view.canFacilitate && (editing || ownStatement === undefined)}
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
              data-note-composer={ownStatement === undefined ? statementId : undefined}
              data-note-edit={ownStatement !== undefined ? '' : undefined}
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
              {#if ownStatement !== undefined}
                <button type="button" class="btn btn-sm" onclick={() => (editing = false)}>
                  Cancel
                </button>
              {/if}
            </div>
          </form>
        {:else if statements.length > 0}
          {#each statements as card (card.noteId)}
            {@const symbols = symbolsOf(card.text)}
            <blockquote
              class="axis-statement-text"
              data-note={card.noteId}
              data-note-id={card.noteId}
            >
              {#if symbols}
                <span class="note-symbol" aria-hidden="true">{symbols.join(' ')}</span>
                <span class="sr-only">{card.text}</span>
              {:else}
                {card.text}
              {/if}
            </blockquote>
          {/each}
          {#if view.canFacilitate}
            <button type="button" class="btn btn-sm" onclick={startEdit}>Edit statement</button>
          {/if}
        {:else}
          <p class="text-base-content/70">Waiting for the statement.</p>
        {/if}
      </div>
    {/if}

    <div class="axis-layout">
      <div class="axis-column">
        {#if column}
          <div class="axis-column-groups" data-testid="axis-column">
            {#each axes as axis (axis.id)}
              {@const value = myValue(axis)}
              {@const placing = others.filter((person) => valueOf(person, axis) !== undefined)}
              <div class="prompt-stack axis-group">
                <ZonePrompt
                  structureId={view.structureId}
                  groupId={`axis-${axis.id}`}
                  label={axisTitle(axis)}
                  prompt={axis.low !== undefined || axis.high !== undefined
                    ? [axis.low, axis.high].filter((word) => word !== undefined).join(' → ')
                    : undefined}
                  count={placing.length + (value === undefined ? 0 : 1)}
                  noun="placement"
                  answers={false}
                />
                <div class="axis-slider" class:unplaced={value === undefined}>
                  <span class="axis-slider-value">
                    {axisTitle(axis)}:
                    {value === undefined ? 'Not placed yet' : percent(value)}
                  </span>
                  {#if value === undefined}
                    <div class="axis-slider-row">
                      <span class="axis-slider-track" aria-hidden="true"></span>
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
                        Place
                      </button>
                    </div>
                  {:else}
                    <input
                      type="range"
                      min="0"
                      max="100"
                      step="1"
                      value={Math.round(value * 100)}
                      data-testid="axis-dot-mine"
                      data-axis={axis.id}
                      aria-label={axisTitle(axis)}
                      aria-valuetext={percent(value)}
                      oninput={(event) => setLive(axis, Number(event.currentTarget.value) / 100)}
                      onchange={(event) => {
                        setLive(axis, Number(event.currentTarget.value) / 100);
                        commit(axis);
                      }}
                      onkeydown={(event) => keyOn(event, axis)}
                    />
                  {/if}
                </div>
                {#if placing.length > 0}
                  <ul class="axis-others" aria-label="Other people on {axisTitle(axis)}">
                    {#each placing as person (person.owner)}
                      {@const theirs = valueOf(person, axis) ?? 0}
                      <li
                        class="axis-other"
                        data-testid="axis-dot"
                        data-owner={person.owner}
                        data-axis={axis.id}
                      >
                        <span
                          class="axis-other-swatch"
                          aria-hidden="true"
                          style:--dot-ink={view.visibility === 'all'
                            ? inkOf(person.owner, view.roster)
                            : 'var(--color-base-content)'}
                        ></span>
                        {#if view.visibility === 'all'}
                          {person.ownerName}
                          <RelayedBy name={person.relayedBy} />
                        {:else}
                          Someone
                        {/if}:
                        {percent(theirs)}
                      </li>
                    {/each}
                  </ul>
                {/if}
              </div>
            {/each}
            {#if axes.some((axis) => myValue(axis) === undefined)}
              <div class="prompt-stack axis-group axis-unplaced">
                <ZonePrompt
                  structureId={view.structureId}
                  groupId="axis-unplaced"
                  label="Not placed yet"
                  prompt="Axes still waiting for your dot."
                  count={axes.filter((axis) => myValue(axis) === undefined).length}
                  noun="axis"
                  nouns="axes"
                  answers={false}
                />
                <ul class="axis-unplaced-list">
                  {#each axes.filter((axis) => myValue(axis) === undefined) as axis (axis.id)}
                    <li>
                      <button
                        type="button"
                        class="btn btn-sm btn-outline"
                        data-axis={axis.id}
                        onclick={() => {
                          setLive(axis, 0.5);
                          commit(axis);
                        }}
                      >
                        Place {axisTitle(axis)} at the middle
                      </button>
                    </li>
                  {/each}
                </ul>
              </div>
            {/if}
          </div>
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
              <div class="axis-frame" style:--board-aspect={aspect} data-testid="axis-frame">
                <SvgBoard {board} onapi={receiveBoard} onready={boardReady}>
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
                        <div
                          class="axis-dot other"
                          data-testid="axis-dot"
                          data-owner={person.owner}
                          data-axis={axis.id}
                          role="img"
                          aria-label="{view.visibility === 'all'
                            ? person.ownerName
                            : 'Someone'}: {axisTitle(axis)}, {percent(value)}"
                          style="{dotStyle(axis, value, lane)}; --dot-ink: {view.visibility ===
                          'all'
                            ? inkOf(person.owner, view.roster)
                            : 'var(--color-base-content)'}"
                          style:transition={reduced ? 'none' : undefined}
                          {@attach settleMotion(value)}
                        ></div>
                        {#if view.visibility === 'all'}
                          <span
                            class="axis-dot-name"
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
                      class:dragging={drag?.axis.id === axis.id}
                      role="slider"
                      tabindex="0"
                      data-testid="axis-dot-mine"
                      data-axis={axis.id}
                      aria-label={axisTitle(axis)}
                      aria-valuemin="0"
                      aria-valuemax="100"
                      aria-valuenow={value === undefined ? undefined : Math.round(value * 100)}
                      aria-valuetext={value === undefined ? 'Not placed yet' : percent(value)}
                      style="left: {point.x * 100}%; top: {point.y * 100}%; --dot-ink: {inkOf(
                        ownPeerId,
                        view.roster,
                      )}"
                      onpointerdown={(event) => grab(event, axis)}
                      onpointermove={moveDot}
                      onpointerup={letGo}
                      onpointercancel={abandon}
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
                answers={false}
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
                      Place {axisTitle(axis)} at the middle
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
          {#each noteBoards as board (board.id)}
            {@const audience = audienceCue(view, board.id)}
            <section class="axis-notes" aria-label={board.label}>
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
  .axis-slider-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .axis-slider-track {
    flex: 1 1 auto;
    height: 0.375rem;
    border-radius: var(--radius-pill, 9999px);
    background: color-mix(in oklab, var(--color-base-content) 20%, transparent);
  }
  .axis-slider input[type='range'] {
    width: 100%;
    min-height: 2.75rem;
    accent-color: var(--color-base-content);
  }
</style>
