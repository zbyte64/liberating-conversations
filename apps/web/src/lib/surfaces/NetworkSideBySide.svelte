<script lang="ts">
  // The room step's small maps: each author's own links over their group's people, side by side
  // with the role legend and the room's agreed first introductions. The maps are laid out with
  // the same ring rules as the big map (`network.ts`), scaled to their square box.
  import type { FlowView } from '@libcon/agent-peer';
  import { untrack } from 'svelte';

  import RelayedBy from '#lib/RelayedBy.svelte';
  import { longPressTip } from '#lib/ui/tip';
  import { inkOfCard, type BoardCard } from './board';
  import {
    chipBox,
    INTRODUCTIONS_ARTIFACT,
    MINI_CHIP,
    MINI_MAP_SIDE,
    type MiniMap,
    RING_RADIUS,
    tipSide,
    topLeftOf,
    type Box,
    type Place,
  } from './network';

  interface Props {
    readonly view: FlowView;
    readonly roleCards: readonly BoardCard[];
    readonly miniMaps: readonly MiniMap<BoardCard>[];
    readonly introductions: readonly BoardCard[];
    readonly stepKey: string;
    readonly colourOfRole: (roleId: string | undefined) => string;
    readonly nameOf: (noteId: string) => string;
    readonly commitmentsOn: (linkId: string) => readonly BoardCard[];
    readonly onAddIntroduction: (text: string) => void;
  }

  let {
    view,
    roleCards,
    miniMaps,
    introductions,
    stepKey,
    colourOfRole,
    nameOf,
    commitmentsOn,
    onAddIntroduction,
  }: Props = $props();

  let introductionDraft = $state('');
  let previousStep = untrack(() => stepKey);
  $effect(() => {
    if (stepKey === previousStep) return;
    previousStep = stepKey;
    introductionDraft = '';
  });

  function miniPercent(value: number): string {
    return `${((value / MINI_MAP_SIDE) * 100).toFixed(2)}%`;
  }

  function submitIntroduction(event: SubmitEvent): void {
    event.preventDefault();
    const text = introductionDraft.trim();
    if (text === '') return;
    onAddIntroduction(text);
    introductionDraft = '';
  }
</script>

{#snippet rings()}
  <svg
    class="template-art"
    viewBox="0 0 1000 1000"
    preserveAspectRatio="none"
    aria-hidden="true"
    data-testid="template-art"
    data-drawn="true"
  >
    <ellipse
      cx="500"
      cy="500"
      rx={RING_RADIUS.core * 1000}
      ry={RING_RADIUS.core * 1000}
      stroke-width="2.5"
    />
    <ellipse
      cx="500"
      cy="500"
      rx={RING_RADIUS.immediate * 1000}
      ry={RING_RADIUS.immediate * 1000}
      stroke-width="2.5"
      stroke-dasharray="10 8"
    />
  </svg>
{/snippet}

<section class="nm-side-by-side" data-testid="network-side-by-side">
  {#if roleCards.length > 0}
    <ul class="nm-legend" data-testid="role-legend">
      {#each roleCards as role (role.noteId)}
        <li
          class="nm-legend-item"
          data-testid="role-legend-item"
          data-note={role.noteId}
          data-note-id={role.noteId}
          style:--swatch={inkOfCard(role, view.roster)}
        >
          {role.text}
        </li>
      {/each}
    </ul>
  {/if}

  {#if view.surface?.artifacts?.includes(INTRODUCTIONS_ARTIFACT) ?? false}
    <section class="nm-introductions" data-testid="introductions">
      <h3 class="nm-mini-title">The first introduction</h3>
      <form class="nm-composer" onsubmit={submitIntroduction}>
        <input
          class="input input-sm"
          data-testid="introduction-input"
          data-note-composer={INTRODUCTIONS_ARTIFACT}
          data-participate
          bind:value={introductionDraft}
          placeholder="Who will introduce whom, and by when?"
          aria-label="The first introduction"
        />
        <button type="submit" class="btn btn-sm btn-primary" data-testid="introduction-add">
          Add introduction
        </button>
      </form>
      {#if introductions.length > 0}
        <ul class="nm-list nm-intro-list">
          {#each introductions as card (card.noteId)}
            <li
              class="nm-row"
              data-testid="introduction-text"
              data-note={card.noteId}
              data-note-id={card.noteId}
            >
              <span class="nm-row-name">{card.text}</span>
              <span class="nm-intro-by">
                {card.ownerName}
                <RelayedBy name={card.relayedBy} />
              </span>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {/if}

  <div class="nm-mini-grid">
    {#if miniMaps.length === 0}
      <p class="nm-mini-empty" data-testid="network-mini-empty">
        No maps yet. They appear here as people add people and links.
      </p>
    {/if}
    {#each miniMaps as map (map.owner)}
      <section class="nm-mini" data-testid="network-mini-map" data-owner={map.owner}>
        <h3 class="nm-mini-title">{map.ownerName}’s map</h3>
        <div class="nm-mini-square">
          {@render rings()}
          <svg
            class="nm-mini-edges"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {#each map.mapLinks as link (link.noteId)}
              {@const from = map.spots.get(link.a)}
              {@const to = map.spots.get(link.b)}
              {#if from !== undefined && to !== undefined}
                <line x1={from.x * 100} y1={from.y * 100} x2={to.x * 100} y2={to.y * 100} />
              {/if}
            {/each}
          </svg>
          {#each map.nodes as person (person.noteId)}
            {@const place: Place = map.spots.get(person.noteId) ?? { x: 0.5, y: 0.5 }}
            {@const box: Box = map.boxes.get(person.noteId) ?? chipBox(person.text, MINI_CHIP)}
            {@const topLeft = topLeftOf(place, map.square, box)}
            {@const tip = tipSide(place)}
            <span
              class="nm-mini-node tip"
              data-testid="network-mini-node"
              data-tip={person.text}
              data-tip-side={tip.side}
              data-tip-align={tip.align}
              {@attach longPressTip}
              style:left={miniPercent(topLeft.x)}
              style:top={miniPercent(topLeft.y)}
              style:width={miniPercent(box.width)}
              style:height={miniPercent(box.height)}
              style:background={colourOfRole(person.attachedTo)}
            >
              <span class="nm-mini-name">{person.text}</span>
            </span>
          {/each}
        </div>
        {#if map.mapLinks.length > 0}
          <ul class="nm-mini-links" data-testid="network-mini-links">
            {#each map.mapLinks as link (link.noteId)}
              <li data-testid="mini-link">
                <span>{nameOf(link.a)} {link.relation} {nameOf(link.b)}</span>
                {#if commitmentsOn(link.noteId).length > 0}
                  <ul class="nm-commitments">
                    {#each commitmentsOn(link.noteId) as commitment (commitment.noteId)}
                      <li data-testid="commitment-text">{commitment.text}</li>
                    {/each}
                  </ul>
                {/if}
              </li>
            {/each}
          </ul>
        {:else}
          <p class="nm-mini-empty">No links drawn yet.</p>
        {/if}
      </section>
    {/each}
  </div>
</section>
