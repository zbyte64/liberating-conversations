<script lang="ts">
  // The Spiral Journal's share step: one page per author, the carried cards laid out as
  // quarters by their stored zone (or the quarter under their place), a small board beside the
  // page, and cards that fall in no quarter listed loose below. The pure journal rules live
  // in `template-layout.ts`.
  import type { FlowView } from '@libcon/agent-peer';
  import type { Board, Zone } from '@libcon/protocol';

  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import CardSource from '#lib/notes/CardSource.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import SvgBoard from './SvgBoard.svelte';
  import { inkOfCard, tiltOf, type BoardCard } from './board';
  import { journalZoneOf } from './template-layout';

  interface Props {
    readonly view: FlowView;
    readonly board: Board;
    readonly items: readonly BoardCard[];
    readonly pageOwners: readonly { readonly owner: string; readonly ownerName: string }[];
    readonly declaredZones: readonly Zone[];
    readonly journalZones: readonly Zone[];
    readonly zoneTitles: ReadonlyMap<string, string>;
    readonly slotText: (slotId: string) => string | undefined;
    readonly currentAspect: number;
  }

  let {
    view,
    board,
    items,
    pageOwners,
    declaredZones,
    journalZones,
    zoneTitles,
    slotText,
    currentAspect,
  }: Props = $props();

  const zoneIds = $derived(declaredZones.map((zone) => zone.id));
</script>

<div class="journal-pages" data-testid="journal-pages">
  {#each pageOwners as { owner, ownerName } (owner)}
    {@const mine = items.filter((card) => card.owner === owner)}
    <section class="journal-page" data-testid="journal-page" data-owner={owner}>
      <header class="journal-page-head">
        <h3 class="journal-page-title">{ownerName}</h3>
        <div class="journal-page-art" style:--board-aspect={currentAspect}>
          <SvgBoard {board} zones={declaredZones} {slotText} />
        </div>
      </header>
      <div class="journal-quarters">
        {#each journalZones as zone (zone.id)}
          {@const title = zoneTitles.get(zone.id) ?? zone.label}
          {@const cards = mine.filter((card) => journalZoneOf(card, zoneIds) === zone.id)}
          <section class="journal-quarter" data-testid="journal-quarter" data-zone={zone.id}>
            <div class="prompt-stack">
              <ZonePrompt
                structureId={view.structureId}
                groupId="{owner}:{zone.id}"
                label={title}
                prompt={zone.prompt}
                count={cards.length}
                level={4}
              />
              {#if cards.length > 0}
                <ul class="journal-quarter-cards">
                  {#each cards as card (card.noteId)}
                    {@const symbols = symbolsOf(card.text)}
                    <li
                      class="journal-card note-face"
                      class:circled={card.status !== undefined}
                      data-testid="journal-card"
                      data-circled={card.status !== undefined}
                      data-note-id={card.noteId}
                      style:background={inkOfCard(card, view.roster)}
                      style:--tilt="{tiltOf(card.noteId)}deg"
                    >
                      <p class="note-text">
                        {#if symbols}
                          <span class="note-symbol" aria-hidden="true">{symbols.join(' ')}</span>
                          <span class="sr-only">{card.text}</span>
                        {:else}
                          {card.text}
                        {/if}
                      </p>
                      {#if card.source !== undefined}
                        <CardSource source={card.source} />
                      {/if}
                    </li>
                  {/each}
                </ul>
              {:else}
                <p class="journal-quarter-empty">Nothing circled</p>
              {/if}
            </div>
          </section>
        {/each}
      </div>
      {#each mine.filter((card) => journalZoneOf(card, zoneIds) === undefined) as card (card.noteId)}
        {@const looseSymbols = symbolsOf(card.text)}
        <article
          class="journal-loose note-face"
          data-testid="journal-card"
          data-note-id={card.noteId}
          style:background={inkOfCard(card, view.roster)}
          style:--tilt="{tiltOf(card.noteId)}deg"
        >
          <p class="note-text">
            {#if looseSymbols}
              <span class="note-symbol" aria-hidden="true">{looseSymbols.join(' ')}</span>
              <span class="sr-only">{card.text}</span>
            {:else}
              {card.text}
            {/if}
          </p>
          {#if card.source !== undefined}
            <CardSource source={card.source} />
          {/if}
        </article>
      {/each}
    </section>
  {/each}
</div>
