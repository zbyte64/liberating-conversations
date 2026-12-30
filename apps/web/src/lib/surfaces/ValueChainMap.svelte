<script lang="ts">
  // The value chain map (ADR 0035 §14, ADR 0040 §4): components placed by the group on a board
  // of evolution against visibility, and the depends-on links between them. The `network-map`
  // surface names this view when its step shows a placement board (social network webbing keeps
  // the ring map).
  import CardSource from '#lib/notes/CardSource.svelte';
  import { inkOfCard, tiltOf } from './board';
  import { axisPairOf, dotPoint } from './placement';
  import SvgBoard from './SvgBoard.svelte';
  import { boardAspect, type SvgBoardApi } from './svg-board';
  import { briefly } from './template';
  import { liveLinks } from './network';
  import type { SurfaceProps } from './props';
  import {
    layOutChips,
    leaderEnd,
    trimmedEdge,
    uniqueInitials,
    type ChipPoint,
  } from './value-chain';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';
  import { longPressTip } from '#lib/ui/tip';

  const actions = useRoomActions();

  let { view, ownPeerId }: Pick<SurfaceProps, 'view' | 'ownPeerId'> = $props();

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
  const surfaceIds = $derived(view.surface?.artifacts ?? []);
  const declares = (artifactId: string): boolean =>
    surfaceIds.length === 0 || surfaceIds.includes(artifactId);

  const notesId = $derived(
    view.artifacts.find((artifact) => artifact.kind === 'notes' && declares(artifact.artifactId))
      ?.artifactId,
  );
  const linksId = $derived(
    view.artifacts.find((artifact) => artifact.kind === 'links' && declares(artifact.artifactId))
      ?.artifactId,
  );
  const relations = $derived(
    linksId === undefined
      ? []
      : (view.artifacts.find((artifact) => artifact.artifactId === linksId)?.relations ?? []),
  );
  const placement = $derived(
    view.placements.find((candidate) => candidate.of === notesId) ?? view.placements[0],
  );
  const axes = $derived(placement === undefined ? undefined : axisPairOf(placement.axes));

  const cards = $derived(
    notesId === undefined
      ? []
      : view.artifacts.flatMap((artifact) => {
          if (
            artifact.artifactId !== notesId ||
            artifact.kind !== 'notes' ||
            artifact.noteId === undefined ||
            artifact.text.trim() === ''
          ) {
            return [];
          }
          return [
            {
              noteId: artifact.noteId,
              owner: artifact.owner,
              ownerName: artifact.ownerName,
              text: artifact.text,
              ...(artifact.source !== undefined ? { source: artifact.source } : {}),
              ...(artifact.ink !== undefined ? { ink: artifact.ink } : {}),
            },
          ];
        }),
  );
  const nameOf = (noteId: string): string =>
    cards.find((card) => card.noteId === noteId)?.text ?? noteId;
  const nameOfOwner = (owner: string): string =>
    view.roster.find((member) => member.peer === owner)?.name ?? 'Someone';
  const initials = $derived.by((): ReadonlyMap<string, string> => {
    const badges = uniqueInitials(cards.map((card) => card.text));
    return new Map(
      cards.map((card, index) => [card.noteId, badges[index] ?? briefly(card.text).slice(0, 2)]),
    );
  });

  /** The plane's size in pixels: chips are laid out in it, clear of each other. */
  let planeWidth = $state(0);
  let planeHeight = $state(0);

  /**
   * Each component's chip on the board: on its dot when it is clear, else near it on a narrower
   * chip or its badge alone (the whole name in the chip's tip), with a leader back to the dot.
   */
  const chips = $derived.by(() => {
    void boardEpoch;
    if (placement === undefined || axes === undefined || svgBoard === null) return {};
    const points: ChipPoint[] = [];
    for (const card of placement.cards) {
      const values = card.mine ?? card.placements[0]?.values;
      if (values === undefined) continue;
      const point = dotPoint(
        values,
        axes,
        (axis, value) => svgBoard?.axisPointAt(axis, value) ?? null,
      );
      if (point === undefined) continue;
      points.push({ id: card.noteId, x: point.x, y: point.y, text: nameOf(card.noteId) });
    }
    return layOutChips(points, { width: planeWidth, height: planeHeight });
  });

  const rawLinks = $derived(
    linksId === undefined
      ? []
      : view.artifacts.flatMap((artifact) => {
          if (
            artifact.artifactId !== linksId ||
            artifact.noteId === undefined ||
            artifact.ends === undefined ||
            artifact.relation === undefined
          ) {
            return [];
          }
          return [
            {
              noteId: artifact.noteId,
              from: artifact.ends[0],
              to: artifact.ends[1],
              relation: artifact.relation,
              owner: artifact.owner,
            },
          ];
        }),
  );
  /** A link whose end was torn off or is not a live component on the map is skipped (ADR 0074 §2). */
  const links = $derived(
    liveLinks(rawLinks, (link) => [link.from, link.to], new Set(cards.map((card) => card.noteId))),
  );

  /** The pair waiting for a relation to be chosen, and the relations already linking it. */
  let connecting = $state<{ readonly from: string; readonly to: string } | null>(null);
  const taken = $derived.by((): ReadonlySet<string> => {
    const pair = connecting;
    if (pair === null) return new Set();
    return new Set(
      links
        .filter(
          (link) =>
            (link.from === pair.from && link.to === pair.to) ||
            (link.from === pair.to && link.to === pair.from),
        )
        .map((link) => link.relation),
    );
  });

  function pickTarget(from: string, event: Event): void {
    const select = event.currentTarget as HTMLSelectElement;
    const to = select.value;
    select.value = '';
    if (to === '' || to === from) return;
    connecting = { from, to };
  }

  function relate(relation: string): void {
    if (connecting === null || linksId === undefined) return;
    const { from, to } = connecting;
    connecting = null;
    actions.dispatch(build.link(linksId, from, to, relation));
  }
</script>

<section class="value-chain-map" data-testid="value-chain-map" aria-label="Value chain map">
  {#if board === undefined}
    <p class="text-base-content/70" data-testid="value-chain-missing">
      This build cannot draw this step's map.
    </p>
  {:else}
    <p class="vc-pan-hint" data-testid="value-chain-pan-hint">Scroll sideways for the whole map.</p>
    <div class="vc-plane-wrap" data-scroll-x>
      <div
        class="vc-plane"
        bind:clientWidth={planeWidth}
        bind:clientHeight={planeHeight}
        data-plane-frame={placement?.artifactId ?? 'value-chain'}
        data-testid="value-chain-plane"
        style:--board-aspect={aspect ?? 8 / 5}
      >
        <SvgBoard {board} onapi={receiveBoard} onready={boardReady}>
          <svg class="vc-edges" viewBox="0 0 1000 {1000 / (aspect ?? 1.6)}" aria-hidden="true">
            {#each links as link (link.noteId)}
              {@const from = chips[link.from]}
              {@const to = chips[link.to]}
              {#if from !== undefined && to !== undefined}
                {@const edge = trimmedEdge(from.box, to.box)}
                <line
                  x1={edge.x1 * 1000}
                  y1={(edge.y1 * 1000) / (aspect ?? 1.6)}
                  x2={edge.x2 * 1000}
                  y2={(edge.y2 * 1000) / (aspect ?? 1.6)}
                  marker-end="url(#vc-arrow)"
                />
              {/if}
            {/each}
            <defs>
              <marker
                id="vc-arrow"
                viewBox="0 0 10 10"
                refX="10"
                refY="5"
                markerUnits="userSpaceOnUse"
                markerWidth="34"
                markerHeight="34"
                orient="auto-start-reverse"
                preserveAspectRatio="xMidYMid meet"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" />
              </marker>
            </defs>
          </svg>
          <!-- A chip moved off its component's place: the place as a dot, and a leader to it. -->
          <svg class="vc-leaders" viewBox="0 0 1000 {1000 / (aspect ?? 1.6)}" aria-hidden="true">
            {#each cards as card (card.noteId)}
              {@const chip = chips[card.noteId]}
              {#if chip !== undefined && chip.moved}
                {@const end = leaderEnd(chip)}
                <line
                  x1={chip.dot.x * 1000}
                  y1={(chip.dot.y * 1000) / (aspect ?? 1.6)}
                  x2={end.x * 1000}
                  y2={(end.y * 1000) / (aspect ?? 1.6)}
                />
                <circle cx={chip.dot.x * 1000} cy={(chip.dot.y * 1000) / (aspect ?? 1.6)} r="6" />
              {/if}
            {/each}
          </svg>
          {#each cards as card (card.noteId)}
            {@const chip = chips[card.noteId]}
            {#if chip !== undefined}
              <div
                class="vc-node tip"
                class:vc-badge={chip.label === ''}
                data-testid="value-chain-node"
                data-note={card.noteId}
                data-owner={card.owner}
                data-tip={card.text}
                data-tip-side={chip.dot.y < 0.5 ? 'bottom' : undefined}
                data-tip-align={chip.dot.x < 0.3 ? 'start' : chip.dot.x > 0.7 ? 'end' : undefined}
                style:left="{chip.box.left * 100}%"
                style:top="{chip.box.top * 100}%"
                style:width="{chip.width}px"
                style:background={inkOfCard(card, view.roster)}
                {@attach longPressTip}
              >
                <span class="vc-node-mark" aria-hidden="true">{initials.get(card.noteId)}</span>
                <span class="vc-node-name" class:sr-only={chip.label === ''}>
                  {chip.label === '' ? card.text : chip.label}
                </span>
              </div>
            {/if}
          {/each}
        </SvgBoard>
      </div>
    </div>

    {#if cards.length === 0}
      <p class="vc-hint" data-testid="value-chain-empty">No components on the map yet.</p>
    {:else}
      <div class="vc-ledger">
        <ul class="vc-components" data-testid="value-chain-components">
          {#each cards as card (card.noteId)}
            {@const point = chips[card.noteId]}
            <li
              class="vc-item note-unit"
              data-testid="value-chain-component"
              data-note={card.noteId}
            >
              <article
                class="vc-row note-face panel-note"
                style:background={inkOfCard(card, view.roster)}
                style:--tilt="{tiltOf(card.noteId)}deg"
              >
                <p class="vc-name note-text">{card.text}</p>
                {#if card.source !== undefined}
                  <CardSource source={card.source} />
                {/if}
                <footer class="note-foot">
                  <span class="note-author">{card.ownerName}</span>
                </footer>
                <div class="note-strip">
                  <span class="vc-where" data-testid="value-chain-position">
                    {point === undefined ? 'Not placed yet' : 'Placed'}
                  </span>
                  {#if relations.length > 0}
                    <select
                      class="select select-sm vc-link-target"
                      data-testid="value-chain-link-target"
                      data-participate
                      data-note={card.noteId}
                      aria-label="Link {card.text} to"
                      value=""
                      onchange={(event) => pickTarget(card.noteId, event)}
                    >
                      <option value="">Link to…</option>
                      {#each cards.filter((other) => other.noteId !== card.noteId) as other (other.noteId)}
                        <option value={other.noteId}>{other.text}</option>
                      {/each}
                    </select>
                  {/if}
                </div>
              </article>
            </li>
          {/each}
        </ul>

        {#if links.length > 0}
          <ul class="vc-link-list" data-testid="value-chain-dependencies">
            {#each links as link (link.noteId)}
              <li
                class="vc-link-row"
                data-testid="value-chain-link"
                data-relation={link.relation}
                data-from={link.from}
                data-to={link.to}
              >
                <span class="vc-link-name">
                  {nameOf(link.from)} <strong>{link.relation}</strong>
                  {nameOf(link.to)}
                </span>
                <span class="vc-link-by">
                  — {nameOfOwner(link.owner)}{link.owner === ownPeerId ? ' (you)' : ''}
                </span>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="vc-hint" data-testid="value-chain-no-links">No links drawn yet.</p>
        {/if}

        {#if connecting !== null}
          <div
            class="vc-picker"
            role="group"
            aria-label="How they are linked"
            data-testid="link-picker"
          >
            <p>{nameOf(connecting.from)} and {nameOf(connecting.to)}:</p>
            {#each relations as relation (relation)}
              <button
                type="button"
                class="btn btn-sm"
                data-testid="link-pick-{relation}"
                disabled={taken.has(relation)}
                onclick={() => relate(relation)}
              >
                {relation}
              </button>
            {/each}
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              data-testid="link-cancel"
              onclick={() => (connecting = null)}
            >
              Cancel
            </button>
          </div>
        {/if}
      </div>
    {/if}
  {/if}
</section>

<style>
  .value-chain-map {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 1rem;
    height: 100%;
    min-height: 0;
    padding: 1rem;
    overflow: auto;
    container-type: size;
  }
  .vc-plane-wrap {
    display: flex;
    flex: none;
    height: clamp(16rem, 60cqh, 36rem);
    min-height: 16rem;
    container-type: size;
  }
  .vc-pan-hint {
    display: none;
    margin: 0;
    font-size: 0.75rem;
    opacity: 0.75;
  }
  .vc-plane {
    position: relative;
    width: min(100cqw, calc(100cqh * var(--board-aspect, 1.6)));
    margin: auto;
    aspect-ratio: var(--board-aspect, 8 / 5);
  }
  .vc-plane :global(.svg-board) {
    height: 100%;
  }
  .vc-edges {
    position: absolute;
    inset: 0;
    z-index: 1;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
  }
  .vc-edges line {
    stroke: var(--color-base-content);
    stroke-width: 6;
    stroke-dasharray: 20 12;
  }
  .vc-edges marker path {
    fill: var(--color-base-content);
  }
  .vc-leaders {
    position: absolute;
    inset: 0;
    z-index: 1;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
  }
  .vc-leaders line {
    stroke: var(--color-base-content);
    stroke-width: 2.5;
  }
  .vc-leaders circle {
    fill: var(--color-base-content);
  }
  /* A chip's box is laid out by `layOutChips` (value-chain.ts): 28px tall, its width set inline,
   * its top-left at its place, so the chips never cover each other. */
  .vc-node {
    position: absolute;
    z-index: 2;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 0.25rem;
    height: 1.75rem;
    padding: 0 0.45rem 0 0.25rem;
    border: 1.5px solid var(--color-base-content);
    border-radius: 999px;
    color: var(--color-ink-text);
    box-shadow: var(--shadow-paper);
  }
  /* The badge alone: a crowded map's chip, its name in the tip. */
  .vc-node.vc-badge {
    justify-content: center;
    padding: 0;
  }
  /* The chip under the pointer or held rises above its neighbours, so its tip is whole. */
  .vc-node:hover,
  .vc-node:global([data-tip-open]) {
    z-index: 3;
  }
  .vc-node-mark {
    display: grid;
    flex: none;
    place-items: center;
    width: 1.25rem;
    height: 1.25rem;
    border-radius: 50%;
    background: var(--color-base-content);
    color: var(--color-base-100);
    font-size: 0.75rem;
    font-weight: 700;
    text-transform: uppercase;
  }
  .vc-node-name {
    min-width: 0;
    overflow: hidden;
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 1.2;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .vc-ledger {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
  }
  @media (min-width: 64rem) {
    .value-chain-map {
      display: grid;
      /* The right column fits a 22rem note plus a stable scrollbar gutter, so a card in the
       * ledger keeps the same --note-w width it has on the placement board. */
      grid-template-columns: minmax(0, 1fr) minmax(16rem, 23.5rem);
      grid-template-rows: minmax(0, 1fr);
      align-items: stretch;
      gap: 1.5rem;
      overflow: hidden;
    }
    /* The map takes the whole height of its column: a wide screen draws it large. */
    .vc-plane-wrap {
      height: 100%;
      min-height: 0;
    }
    .vc-ledger {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      max-height: 100%;
      min-height: 0;
      overflow-y: auto;
      scrollbar-gutter: stable;
    }
  }
  .vc-components,
  .vc-link-list {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .vc-row {
    min-width: 0;
  }
  .vc-link-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    padding: 0.5rem 0.75rem;
    border-radius: 0.625rem;
    background: var(--color-base-200);
  }
  .vc-name {
    min-width: 0;
  }
  .vc-where {
    font-size: 0.75rem;
    color: color-mix(in oklab, var(--color-ink-text) 75%, transparent);
  }
  .vc-link-target {
    max-width: 100%;
  }
  .vc-link-name {
    flex: 1 1 auto;
    overflow-wrap: anywhere;
  }
  .vc-link-by {
    flex: none;
    font-size: 0.75rem;
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
  @media (max-width: 40rem) {
    .value-chain-map {
      gap: 0.75rem;
      padding: 0.75rem;
    }
    .vc-pan-hint {
      display: block;
    }
    /* The components and their links come first, so the first link to make is above the fold;
       the map (and its pan hint) follows. */
    .vc-ledger,
    .vc-hint {
      order: -1;
    }
    /* A phone shows the map whole only by shrinking its labels below 12px, so the plane keeps
       a 600px floor (21px SVG labels render at 12.6px) and pans inside its own frame. */
    .vc-plane-wrap {
      align-items: flex-start;
      height: 24rem;
      overflow-x: auto;
      overflow-y: hidden;
    }
    .vc-plane {
      width: 37.5rem;
      min-width: 37.5rem;
      margin: 0;
    }
  }
  .vc-hint {
    margin: 0;
    font-size: 0.875rem;
    opacity: 0.75;
  }
  .vc-picker {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    padding: 0.75rem 1rem;
    border-radius: 0.9rem;
    background: var(--color-base-200);
  }
  .vc-picker p {
    margin: 0;
    flex: 1 1 100%;
    font-weight: 600;
  }
</style>
