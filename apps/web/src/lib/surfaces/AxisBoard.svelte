<script lang="ts">
  // The axis board (Folding Spectrogram's line, the STAR compass; VISUAL_LIBRARIES.md §4.6).
  // Each person places a dot on each of the template's axes. Their own dots are theirs to drag
  // or step from the keyboard; everybody else's show where they stand, unnamed where the step
  // shows only a group and named where it shows the room. A fold joins a pair's or trio's dots;
  // a complete STAR draws its shape, and the mean of the shown shapes sits over them.
  //
  // Dragging uses pointer events, not dnd-kit's axis modifiers: the axes are straight lines on a
  // fixed template, so the pointer is projected onto the dot's own axis (`axisValue`).

  import type { ArtifactView } from '@libcon/agent-peer';

  import { asPlacedCard, type SurfaceProps } from './props';
  import { clamp01, dropPlace, type BoardCard } from './board';
  import { directionOf, lanesOf, meanOf, roundPosition } from './axis';
  import { rungMark } from './ladder';
  import { reducedMotion, settle as settleMotion } from './motion';
  import { getUndoContext } from '../ui/undo.svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import { axisTemplateOf } from './layout';
  import NoteBoard from './NoteBoard.svelte';
  import RelayedBy from '#lib/RelayedBy.svelte';
  import TemplateArt from './TemplateArt.svelte';
  import {
    axisDirection,
    axisPoint,
    axisValue,
    inkOf,
    type AxisTemplate,
    type TemplateAxis,
  } from './template';

  let {
    view,
    ownPeerId,
    onSaveNote,
    onEditNote,
    onMoveNote,
    onDeleteNote,
    onSetPosition,
  }: SurfaceProps = $props();

  const template = $derived<AxisTemplate | undefined>(axisTemplateOf(view.surface?.layout));
  const height = $derived(template ? 1000 / template.aspect : 1000);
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

  const valueOf = (person: ArtifactView | undefined, axis: TemplateAxis): number | undefined =>
    person?.position?.[axis.id];

  /** My value per axis while I drag it, and after I let go until the room's echo catches up. */
  let pending = $state<Partial<Record<string, number>>>({});
  const myValue = (axis: TemplateAxis): number | undefined =>
    pending[axis.id] ?? valueOf(mine, axis);

  function settle(axisId: string): void {
    pending = Object.fromEntries(Object.entries(pending).filter(([id]) => id !== axisId));
  }

  $effect(() => {
    void view.stepId;
    pending = {};
  });

  $effect(() => {
    for (const axis of template?.axes ?? []) {
      const value = pending[axis.id];
      if (value !== undefined && valueOf(mine, axis) === value) settle(axis.id);
    }
  });

  function setLive(axis: TemplateAxis, value: number): void {
    pending = { ...pending, [axis.id]: roundPosition(clamp01(value)) };
  }

  /**
   * Send my value on one axis; a value the room already holds is not sent again. A move undoes
   * to my previous value; my first placement has none, so it is not undone.
   */
  function commit(axis: TemplateAxis): void {
    const value = pending[axis.id];
    const before = valueOf(mine, axis);
    if (positionId === undefined || value === undefined || value === before) return;
    onSetPosition(positionId, axis.id, value);
    if (before !== undefined) {
      const id = positionId;
      undo?.push({
        label: `Undo: move "${axis.label}"`,
        undo: () => onSetPosition(id, axis.id, before),
      });
    }
  }

  let frame = $state<HTMLDivElement | null>(null);
  let drag = $state<{ axis: TemplateAxis; pointer: number } | null>(null);
  /** On a phone the axes fit the screen; zoomed, they keep their readable size and scroll. */
  let zoomed = $state(false);

  function valueAt(axis: TemplateAxis, event: PointerEvent): number | undefined {
    if (frame === null) return undefined;
    const point = dropPlace(
      { x: event.clientX, y: event.clientY },
      { x: 0, y: 0 },
      frame.getBoundingClientRect(),
    );
    return point === null ? undefined : axisValue(axis, point);
  }

  function grab(event: PointerEvent, axis: TemplateAxis): void {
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
  function keyOn(event: KeyboardEvent, axis: TemplateAxis): void {
    const current = myValue(axis) ?? 0.5;
    const step = event.shiftKey ? 0.2 : 0.05;
    let next: number | undefined;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = 1;
    else {
      const direction = directionOf(axis, event.key);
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
    view.artifacts.find((a) => a.kind === 'notes' && a.writer === 'facilitator')?.artifactId,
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

  function startEdit(): void {
    draft = ownStatement?.text ?? '';
    editing = true;
  }

  function saveStatement(): void {
    const text = draft.trim();
    if (text === '' || statementId === undefined) return;
    if (ownStatement !== undefined) onEditNote(statementId, ownStatement.noteId, text);
    else onSaveNote(statementId, text);
    draft = '';
    editing = false;
  }

  /** The note artifacts this step declares beside the dots (the STAR boards), by label. */
  const noteBoards = $derived.by(() => {
    const declared = view.surface?.artifacts;
    const labels = new SvelteMap<string, string>();
    for (const artifact of view.artifacts) {
      if (artifact.kind !== 'notes' || artifact.writer === 'facilitator') continue;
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
    if (template === undefined || values.some((value) => value === undefined)) return null;
    return template.axes
      .map((axis, index) => {
        const point = axisPoint(axis, values[index] ?? 0);
        return `${point.x * 1000},${point.y * height}`;
      })
      .join(' ');
  }

  /** The STAR shapes: mine, each other shown person's, and the mean of the shown shapes. */
  const shapes = $derived.by(() => {
    if (template === undefined || template.axes.length < 3) return [];
    const list: { key: string; kind: 'mine' | 'other' | 'mean'; points: string }[] = [];
    const mineShape = pointsOf(template.axes.map((axis) => myValue(axis)));
    if (mineShape !== null) list.push({ key: 'mine', kind: 'mine', points: mineShape });
    for (const person of others) {
      const points = pointsOf(template.axes.map((axis) => valueOf(person, axis)));
      if (points !== null) list.push({ key: person.owner, kind: 'other', points });
    }
    if (others.length > 0) {
      const mean = pointsOf(
        template.axes.map((axis) =>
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
    for (const axis of template?.axes ?? []) {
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

  function dotStyle(axis: TemplateAxis, value: number, lane: number): string {
    const point = axisPoint(axis, value);
    const offset = `${(lane * LANE_REM).toFixed(2)}rem`;
    return axisDirection(axis) === 'horizontal'
      ? `left: ${point.x * 100}%; top: calc(${point.y * 100}% + ${offset})`
      : `left: calc(${point.x * 100}% + ${offset}); top: ${point.y * 100}%`;
  }

  function percent(value: number): string {
    return `${Math.round(value * 100)}%`;
  }
</script>

<section
  class="template-surface axis-surface"
  data-testid="axis-board"
  data-template={template?.id}
  aria-labelledby="axis-board-heading"
>
  <h3 id="axis-board-heading" class="sr-only">{template?.title ?? 'The board'}</h3>

  {#if template && positionId !== undefined}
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
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  onclick={() => (editing = false)}
                >
                  Cancel
                </button>
              {/if}
            </div>
          </form>
        {:else if statements.length > 0}
          {#each statements as card (card.noteId)}
            <blockquote class="axis-statement-text">{card.text}</blockquote>
          {/each}
          {#if view.canFacilitate}
            <button type="button" class="btn btn-ghost btn-sm" onclick={startEdit}>
              Edit statement
            </button>
          {/if}
        {:else}
          <p class="text-base-content/70">Waiting for the statement.</p>
        {/if}
      </div>
    {/if}

    <div class="axis-layout">
      <div class="axis-column">
        <div class="axis-field" class:zoomed>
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
          <div class="diagram-scroll">
            <div
              class="axis-frame"
              style:--board-aspect={template.aspect}
              bind:this={frame}
              data-testid="axis-frame"
            >
              <TemplateArt drawing={template}>
                {#each shapes as shape (shape.key)}
                  <polygon class="axis-shape {shape.kind}" points={shape.points} />
                {/each}
                {#each partners as partner (partner.owner)}
                  {#each template.axes as axis (axis.id)}
                    {@const own = myValue(axis)}
                    {@const theirs = valueOf(partner, axis)}
                    {#if own !== undefined && theirs !== undefined}
                      {@const from = axisPoint(axis, own)}
                      {@const to = axisPoint(axis, theirs)}
                      <line
                        class="fold-line"
                        x1={from.x * 1000}
                        y1={from.y * height}
                        x2={to.x * 1000}
                        y2={to.y * height}
                      />
                    {/if}
                  {/each}
                {/each}
              </TemplateArt>

              {#each others as person, index (person.owner)}
                {#each template.axes as axis (axis.id)}
                  {@const value = valueOf(person, axis)}
                  {#if value !== undefined}
                    <div
                      class="axis-dot other"
                      data-testid="axis-dot"
                      data-owner={person.owner}
                      data-axis={axis.id}
                      role="img"
                      aria-label="{view.visibility === 'all'
                        ? person.ownerName
                        : 'Someone'}: {axis.label}, {percent(value)}"
                      style="{dotStyle(
                        axis,
                        value,
                        lanes.get(axis.id)?.[index] ?? 0,
                      )}; --dot-ink: {view.visibility === 'all'
                        ? inkOf(person.owner, view.roster)
                        : 'var(--color-base-content)'}"
                      style:transition={reduced ? 'none' : undefined}
                      {@attach settleMotion(value)}
                    >
                      {#if view.visibility === 'all'}
                        <span class="axis-dot-name">
                          {person.ownerName}
                          <RelayedBy name={person.relayedBy} />
                        </span>
                      {/if}
                    </div>
                  {/if}
                {/each}
              {/each}

              {#each template.axes as axis (axis.id)}
                {@const value = myValue(axis)}
                {@const point = axisPoint(axis, value ?? 0.5)}
                <div
                  class="axis-dot mine"
                  class:unset={value === undefined}
                  class:dragging={drag?.axis.id === axis.id}
                  role="slider"
                  tabindex="0"
                  data-testid="axis-dot-mine"
                  data-axis={axis.id}
                  aria-label={axis.label}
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
            </div>
          </div>
        </div>
        {#if partners.length > 0 && template.axes.some((axis) => myValue(axis) !== undefined)}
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
        {#if template.axes.some((axis) => myValue(axis) === undefined)}
          <p class="axis-hint text-base-content/70">
            Drag your dot to where you stand, or use the arrow keys.
          </p>
        {/if}
      </div>

      {#if noteBoards.length > 0}
        <div class="axis-notes-column">
          {#each noteBoards as board (board.id)}
            <section class="axis-notes" aria-label={board.label}>
              <h4 class="axis-notes-title">{board.label}</h4>
              <NoteBoard
                cards={cardsOf(board.id)}
                {ownPeerId}
                roster={view.roster}
                stepId={view.stepId}
                rungLabel={(stepId) => rungMark(view.structureSteps, stepId)}
                testId="axis-notes-{board.id}"
                emptyText="Write your first {board.label.toLowerCase()}."
                composerPlaceholder="Write to {board.label}…"
                onAdd={(text) => onSaveNote(board.id, text)}
                onEdit={(card, text) => onEditNote(card.artifactId, card.noteId, text)}
                onMove={(card, x, y) => onMoveNote(card.artifactId, card.noteId, x, y)}
                onDelete={(card) => onDeleteNote(card.artifactId, card.noteId)}
              />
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
