<script lang="ts">
  // The value chain map (ADR 0035 §14): components placed by the group on a plane of evolution
  // against visibility, and the depends-on links between them. The `network-map` surface names
  // this view when its layout is a plane (social network webbing keeps the ring map).
  import { boardTemplateOf } from './layout';
  import { axisPairOf, dotPoint } from './placement';
  import TemplateArt from './TemplateArt.svelte';
  import { briefly } from './template';
  import type { SurfaceProps } from './props';

  let { view, ownPeerId, onLink }: Pick<SurfaceProps, 'view' | 'ownPeerId' | 'onLink'> = $props();

  const layout = $derived(view.surface?.layout?.kind === 'plane' ? view.surface.layout : undefined);
  const template = $derived(boardTemplateOf(layout));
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
  const axes = $derived(
    layout === undefined || placement === undefined
      ? undefined
      : axisPairOf(layout, placement.axes),
  );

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
            },
          ];
        }),
  );
  const nameOf = (noteId: string): string =>
    cards.find((card) => card.noteId === noteId)?.text ?? noteId;

  /** Where each component sits on the plane, as screen fractions from its top-left. */
  const positions = $derived.by((): Readonly<Record<string, { x: number; y: number }>> => {
    const spots: Record<string, { x: number; y: number }> = {};
    if (placement === undefined || axes === undefined) return spots;
    for (const card of placement.cards) {
      const values = card.mine ?? card.placements[0]?.values;
      if (values === undefined) continue;
      spots[card.noteId] = dotPoint(values, axes);
    }
    return spots;
  });

  const links = $derived(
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
    onLink(linksId, from, to, relation);
  }
</script>

<section class="value-chain-map" data-testid="value-chain-map" aria-label="Value chain map">
  {#if layout === undefined || template === undefined}
    <p class="text-base-content/70" data-testid="value-chain-missing">
      This build cannot draw this step's map.
    </p>
  {:else}
    <div class="vc-plane-wrap">
      <div
        class="vc-plane"
        data-plane-frame={placement?.artifactId ?? 'value-chain'}
        data-testid="value-chain-plane"
        style:--board-aspect={template.aspect}
      >
        <TemplateArt drawing={template} layer="strokes" />
        <svg class="vc-edges" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {#each links as link (link.noteId)}
            {@const from = positions[link.from]}
            {@const to = positions[link.to]}
            {#if from !== undefined && to !== undefined}
              <line
                x1={from.x * 100}
                y1={from.y * 100}
                x2={to.x * 100}
                y2={to.y * 100}
                marker-end="url(#vc-arrow)"
              />
            {/if}
          {/each}
          <defs>
            <marker
              id="vc-arrow"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 0 L 10 5 L 0 10 z" />
            </marker>
          </defs>
        </svg>
        {#each cards.filter((candidate) => positions[candidate.noteId] !== undefined) as card (card.noteId)}
          {@const point = positions[card.noteId] as { x: number; y: number }}
          <div
            class="vc-node"
            data-testid="value-chain-node"
            data-note={card.noteId}
            data-owner={card.owner}
            style:left="{point.x * 100}%"
            style:top="{point.y * 100}%"
            style:--vc-tx={point.x < 0.15 ? '0%' : point.x > 0.85 ? '-100%' : '-50%'}
            style:--vc-ty={point.y < 0.15 ? '0%' : point.y > 0.85 ? '-100%' : '-50%'}
            title={card.text}
          >
            <span class="vc-node-mark" aria-hidden="true">{briefly(card.text).slice(0, 2)}</span>
            <span class="vc-node-name">{briefly(card.text)}</span>
          </div>
        {/each}
        <TemplateArt drawing={template} layer="labels" />
      </div>
    </div>

    {#if cards.length === 0}
      <p class="vc-hint" data-testid="value-chain-empty">No components on the map yet.</p>
    {:else}
      <div class="vc-ledger">
        <ul class="vc-components" data-testid="value-chain-components">
          {#each cards as card (card.noteId)}
            {@const point = positions[card.noteId]}
            <li class="vc-row" data-testid="value-chain-component" data-note={card.noteId}>
              <span class="vc-name">
                {card.text}
                {#if card.owner === ownPeerId}<span class="opacity-60">(you)</span>{/if}
              </span>
              <span class="vc-where" data-testid="value-chain-position">
                {point === undefined ? 'Not placed yet' : 'Placed'}
              </span>
              {#if relations.length > 0}
                <select
                  class="select select-sm vc-link-target"
                  data-testid="value-chain-link-target"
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
                {#if link.owner === ownPeerId}<span class="opacity-60">(you)</span>{/if}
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
  }
  .vc-plane-wrap {
    display: flex;
    flex: 1 1 auto;
    min-height: 14rem;
    container-type: size;
  }
  .vc-plane {
    position: relative;
    width: min(100cqw, calc(100cqh * var(--board-aspect, 1.6)));
    margin: auto;
    aspect-ratio: var(--board-aspect, 8 / 5);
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
    stroke-width: 0.6;
    stroke-dasharray: 2 1.2;
  }
  .vc-edges marker path {
    fill: var(--color-base-content);
  }
  .vc-node {
    position: absolute;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 0.3rem;
    width: max-content;
    max-width: min(14rem, 55vw);
    padding: 0.25rem 0.5rem 0.25rem 0.3rem;
    border: 1.5px solid var(--color-base-content);
    border-radius: 999px;
    background: var(--color-base-100);
    color: var(--color-base-content);
    transform: translate(var(--vc-tx, -50%), var(--vc-ty, -50%));
    box-shadow: var(--shadow-paper);
    overflow-wrap: anywhere;
  }
  .vc-node-mark {
    display: grid;
    flex: none;
    place-items: center;
    width: 1.35rem;
    height: 1.35rem;
    border-radius: 50%;
    background: var(--color-base-content);
    color: var(--color-base-100);
    font-size: 0.7rem;
    font-weight: 700;
    text-transform: uppercase;
  }
  .vc-node-name {
    font-size: 0.8rem;
    font-weight: 600;
    line-height: 1.2;
  }
  .vc-ledger {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
  }
  @media (min-width: 64rem) {
    .vc-ledger {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      gap: 1.5rem;
    }
    .vc-picker {
      grid-column: 1 / -1;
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
  .vc-row,
  .vc-link-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    padding: 0.5rem 0.75rem;
    border-radius: 0.75rem;
    background: var(--color-base-200);
  }
  .vc-name {
    flex: 1 1 10rem;
    min-width: 0;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .vc-where {
    font-size: 0.75rem;
    opacity: 0.7;
  }
  .vc-link-target {
    max-width: 100%;
  }
  .vc-link-name {
    flex: 1 1 100%;
    overflow-wrap: anywhere;
  }
  .vc-hint {
    margin: 0;
    font-size: 0.9rem;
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
