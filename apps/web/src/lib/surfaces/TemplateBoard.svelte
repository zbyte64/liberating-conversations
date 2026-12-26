<script lang="ts">
  // A fixed board (catalog §2, "Fixed template"; VISUAL_LIBRARIES.md §4.6): the step's cards
  // placed on a pre-drawn diagram. Ecocycle Planning, Agreement & Certainty, Critical
  // Uncertainties and the Spiral Journal draw here on an SVG board in a sandboxed frame.
  //
  // Where a card sits is its ordinary `pos`, and its zone is stored with it (ADR 0040 §7):
  // the board shows everybody's cards where their authors put them, and a zone the step
  // highlights lights up while a card sits in it. Placement is the vote — there is no separate
  // voting control.
  //
  // A step may declare several notes artifacts for its cards (the scenario and its strategies):
  // each card carries a small kind label, and a choice says which artifact a new card goes to.
  // A notes artifact with `attachTo` hangs a note on a card. On the scenario matrix a person's
  // cards stay in their group's quadrant, and the two axis titles come from the board's slots.
  //
  // A `pages` surface (the Spiral Journal, catalog §2.2) lays each person's carried cards out
  // as quarter lists on a journal page beside a small board. A prompt step's `activeZone` is
  // the one quadrant that is lit and that new cards land in. A declared status is a toggle on
  // each card.

  import { untrack } from 'svelte';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';

  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { asPlacedCard, type SurfaceProps } from './props';
  import { clamp01, type BoardCard } from './board';
  import { getUndoContext } from '../ui/undo.svelte';
  import CircleMark from './CircleMark.svelte';
  import TemplateCards from './TemplateCards.svelte';
  import TemplateFirstSteps from './TemplateFirstSteps.svelte';
  import TemplateJournal from './TemplateJournal.svelte';
  import {
    SCENARIO_QUADRANTS,
    clampToPlaneQuadrant,
    quadrantsOf,
    rankedVoteTitles,
  } from './scenario';
  import SvgBoard from './SvgBoard.svelte';
  import { boardAspect } from './svg-board';
  import { attachmentOf, briefly, type Place } from './template';
  import {
    cardCentre,
    cardPlaceAt,
    journalPageOwners,
    journalZoneOf,
    templateDisplayItems,
    templateOccupiedZones,
  } from './template-layout';
  import { createBoardApi } from './interaction/board-api.svelte';
  import { zoneAtPoint, zoneCentre, zonesAtPoint } from './interaction/hit-test';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  let { view, ownPeerId }: SurfaceProps = $props();

  const column = $derived(viewPrefs.column);
  const board = $derived(view.surface?.board);
  const highlight = $derived(new Set(view.surface?.highlight ?? []));
  const boardHighlight = $derived(view.surface?.highlight ?? []);
  const currentAspect = $derived(board ? boardAspect(board.svg) : 8 / 5);
  /** Journal pages: the definition declared one page per zone rather than a board to fill. */
  const journal = $derived(view.surface?.pages === true);
  const undo = getUndoContext();

  /**
   * Whose cards this board overlays: everybody's on a step the room shares, otherwise mine and
   * my group's (alone, my own Ecocycle; in pairs, the pair's). The view hands a person every
   * value; which neighbours a board shows is the surface's call, as on the merge ladder.
   */
  const shownOwner = (owner: string): boolean =>
    view.visibility === 'all' ||
    owner === ownPeerId ||
    owner === view.myGroup?.id ||
    (view.myGroup?.members.includes(owner) ?? false);

  const cardsOf = (artifactIds: readonly string[]): BoardCard[] =>
    view.artifacts
      .filter((artifact) => artifactIds.includes(artifact.artifactId) && shownOwner(artifact.owner))
      .map(asPlacedCard)
      .filter((card): card is BoardCard => card !== null);

  /** The notes artifacts that are cards of this board, in the order the step declares them. */
  const cardArtifacts = $derived.by(() => {
    const declared = view.surface?.artifacts;
    const labels = new SvelteMap<string, string>();
    for (const artifact of view.artifacts) {
      if (artifact.kind !== 'notes' || artifact.attachTo !== undefined) continue;
      if (declared !== undefined && !declared.includes(artifact.artifactId)) continue;
      if (!labels.has(artifact.artifactId)) {
        labels.set(artifact.artifactId, artifact.declarationLabel ?? artifact.label);
      }
    }
    return [...labels].map(([id, label]) => ({ id, label }));
  });

  /** The zones the step's notes artifacts declare (ADR 0040 §6), in declaration order. */
  const declaredZones = $derived.by(() => {
    if (!board) return [];
    const declared = view.surface?.artifacts;
    const zones = new SvelteMap<
      string,
      { id: string; label: string; prompt?: string; capacity?: number }
    >();
    for (const artifact of view.artifacts) {
      if (artifact.kind !== 'notes' || artifact.attachTo !== undefined) continue;
      if (declared !== undefined && !declared.includes(artifact.artifactId)) continue;
      for (const zone of artifact.zones ?? []) {
        if (!zones.has(zone.id)) {
          zones.set(zone.id, {
            id: zone.id,
            label: zone.label,
            ...(zone.prompt !== undefined ? { prompt: zone.prompt } : {}),
            ...(zone.capacity !== undefined ? { capacity: zone.capacity } : {}),
          });
        }
      }
    }
    return [...zones.values()];
  });
  const cappedZones = $derived(declaredZones.filter((zone) => zone.capacity !== undefined));

  /** The artifact a new card goes to: the one chosen, else the step's last-declared card artifact. */
  let chosenArtifact = $state<string | undefined>(undefined);
  const addTo = $derived(
    cardArtifacts.find((artifact) => artifact.id === chosenArtifact) ?? cardArtifacts.at(-1),
  );

  /**
   * The notes that hang on cards (`attachTo`), and the artifact whose cards they hang on.
   * The declaration naming `attachTo` is the hanging-notes artifact (first steps); its target
   * is the cards those notes attach to (strategies, activities), never the notes artifact.
   */
  const attach = $derived(attachmentOf(view.artifacts));

  /** The statuses a card of each artifact may be set to; the first is the one the toggle sets. */
  const declaredStatus = $derived(
    new Map(
      view.artifacts.flatMap((artifact) =>
        artifact.statuses === undefined
          ? []
          : [[artifact.artifactId, artifact.statuses[0]] as const],
      ),
    ),
  );

  const items = $derived(cardsOf(cardArtifacts.map((artifact) => artifact.id)));
  /** The first steps. Each renders on the card it hangs on; one whose card was torn off goes with it. */
  const firstSteps = $derived(cardsOf(attach ? [attach.notesId] : []));

  /**
   * How many board cards sit in a zone: the same visible cards the engine counts for capacity
   * (ADR 0044): the mover's own and group's cards on a group-visible step, and held cards only
   * for their author. `items` are already the visible view values plus this board's displayed
   * owners.
   */
  function occupancyOf(zoneId: string): number {
    return items.filter((card) => card.zone === zoneId).length;
  }

  /** Why a card may not join a zone right now: the zone is at its capacity. */
  function refusalFor(card: BoardCard, zoneId: string): string | null {
    if (card.zone === zoneId) return null;
    const zone = declaredZones.find((candidate) => candidate.id === zoneId);
    if (zone?.capacity === undefined) return null;
    const count = occupancyOf(zoneId);
    if (count < zone.capacity) return null;
    return `“${zone.label.replace(/\n/g, ' ')}” is full (${count} / ${zone.capacity}). Move a card out before adding another.`;
  }

  /** The last refused move hint, shown beside the board until a move succeeds. */
  let zoneNotice = $state<string | null>(null);
  let lastZoneAttempt = $state<{ readonly noteId: string; readonly zone: string } | null>(null);

  /** The SVG board's imperative API and its readiness tick. */
  const boardApi = createBoardApi();

  /** The slot words the board shows (ADR 0040 §6): fixed text or the rank-th voted card. */
  const slotTexts = $derived.by(() => {
    const texts = new SvelteMap<string, string>();
    if (!board?.slots) return texts;
    const ranked = new SvelteMap<string, string[]>();
    for (const slot of board.slots) {
      if ('text' in slot) {
        texts.set(slot.id, slot.text);
        continue;
      }
      let titles = ranked.get(slot.from.artifact);
      if (titles === undefined) {
        titles = rankedVoteTitles(view.priorRungs, slot.from.artifact);
        ranked.set(slot.from.artifact, titles);
      }
      const title = titles[slot.from.rank - 1];
      if (title !== undefined) texts.set(slot.id, title);
    }
    return texts;
  });
  const slotText = $derived.by(() => {
    const texts = slotTexts;
    return (slotId: string): string | undefined => texts.get(slotId);
  });

  /** The quadrant a prompt step fills: its cards land there, and it is the only one lit. */
  const activeId = $derived(view.surface?.activeZone);
  const activeBoardZone = $derived(declaredZones.find((zone) => zone.id === activeId));
  /** A prompt's title minus its name: "Protect — what must we protect?" titles the quadrant "What must we protect?". */
  function questionOf(title: string): string {
    const at = title.indexOf(' — ');
    const question = at < 0 ? title : title.slice(at + 3);
    return question.charAt(0).toUpperCase() + question.slice(1);
  }
  /** A quadrant is titled by the prompt of the step that fills it, else by the drawing's label. */
  const zoneTitles = $derived(
    new Map(
      view.structureSteps.flatMap((step) =>
        step.activeZone === undefined ? [] : [[step.activeZone, questionOf(step.title)] as const],
      ),
    ),
  );

  /** The share step: a journal, one page for each person, with no zone to fill and no status to set. */
  const journalPages = $derived(
    journal &&
      activeId === undefined &&
      cardArtifacts.length > 0 &&
      cardArtifacts.every((artifact) => !declaredStatus.has(artifact.id)),
  );
  const pageOwners = $derived(journalPageOwners(items));
  /** The zones a journal page lists in order: the board's declared zones. */
  const journalZones = $derived(declaredZones);

  const occupied = $derived.by(() => {
    // A hit-test for an older card with no stored zone reruns once the frame is loaded.
    void boardApi.epoch;
    return templateOccupiedZones(items, (centre) => zonesAtPoint(boardApi.api, centre));
  });

  /** Cards as drawn: a zone-only card on an SVG board sits at a deterministic spot in its zone. */
  const displayItems = $derived.by(() => {
    void boardApi.epoch;
    return templateDisplayItems(
      items,
      (zone, noteId) => boardApi.api?.zoneSpot(zone, noteId) ?? null,
    );
  });

  /**
   * The scenario matrix's quadrants (scenario.ts). Only a board that takes its axis titles from
   * earlier votes places people in quadrants; the strategies' "robust" step highlights a zone
   * and lets anyone move a card.
   */
  const scenario = $derived(
    board !== undefined &&
      board.slots?.some((slot) => 'from' in slot) === true &&
      SCENARIO_QUADRANTS.every((id) => declaredZones.some((zone) => zone.id === id)),
  );
  const agents = $derived(
    new Set(view.roster.filter((member) => member.agent).map((member) => member.peer)),
  );
  const quadrants = $derived(quadrantsOf(view.groups, (peer) => agents.has(peer)));
  const myQuadrant = $derived(
    scenario && view.surface?.highlight === undefined ? quadrants.get(ownPeerId) : undefined,
  );

  const journalZoneIds = $derived(declaredZones.map((zone) => zone.id));
  /** The quarter a card belongs to on a journal page: its stored zone, else its place. */
  function zoneOfCard(card: BoardCard): string | undefined {
    return journalZoneOf(card, journalZoneIds);
  }

  /**
   * Where my card goes: inside the prompt's quadrant, my quadrant on the matrix, and on the
   * journal clear of a quadrant's name; anywhere else otherwise.
   */
  function placedAt(x: number, y: number): Place {
    if (activeBoardZone !== undefined) {
      const centre = zoneCentre(boardApi.api, activeBoardZone.id);
      if (centre) return cardPlaceAt(centre);
    }
    if (myQuadrant !== undefined) return clampToPlaneQuadrant({ x, y }, myQuadrant);
    return { x: clamp01(x), y: clamp01(y) };
  }

  /**
   * A card written in a prompt step lands in its quadrant once, on arrival, by its author's
   * client: the add command carries no place, so this one `moveNote` puts it in a free spot.
   */
  const arrived = new SvelteSet<string>();
  $effect(() => {
    if (activeBoardZone === undefined) return;
    void boardApi.epoch;
    for (const card of items) {
      if (
        card.owner !== ownPeerId ||
        card.pos !== undefined ||
        card.zone !== undefined ||
        arrived.has(card.noteId)
      ) {
        continue;
      }
      const spot = boardApi.api?.zoneSpot(activeBoardZone.id, card.noteId);
      if (spot === undefined || spot === null) continue;
      arrived.add(card.noteId);
      queueMicrotask(() =>
        actions.dispatch(
          build.moveNote(card.artifactId, card.noteId, spot.x, spot.y, activeBoardZone.id),
        ),
      );
    }
  });

  function inHighlight(card: BoardCard): boolean {
    if (card.zone !== undefined) return highlight.has(card.zone);
    if (card.pos === undefined) return false;
    return zonesAtPoint(boardApi.api, cardCentre(card.pos)).some((zone) => highlight.has(zone));
  }

  /**
   * A first step may hang on this card when it belongs to the artifact the step declares
   * `attachTo`, and (where the step highlights zones, such as Ecocycle's traps) it sits in one.
   */
  function canAttach(card: BoardCard): boolean {
    return (
      attach !== undefined &&
      card.artifactId === attach.targetId &&
      (highlight.size === 0 || inHighlight(card))
    );
  }

  /** The zone a card's centre sits in on an SVG board: a spot wins over the region under it. */
  function zoneAtPlace(point: Place): string | undefined {
    return zoneAtPoint(boardApi.api, point, true);
  }

  function previousZoneOf(card: BoardCard): string | undefined {
    if (!board) return undefined;
    if (card.zone !== undefined) return card.zone;
    if (card.pos === undefined) return undefined;
    return zoneAtPlace(cardCentre(card.pos));
  }

  /** Whether a drag or nudge may start; a full zone refuses here and says why. */
  function canMoveCard(card: BoardCard, x: number, y: number): boolean {
    const zone = board ? zoneAtPlace(cardCentre({ x, y })) : undefined;
    if (zone === undefined) {
      zoneNotice = null;
      return true;
    }
    const refusal = refusalFor(card, zone);
    if (refusal === null) {
      zoneNotice = null;
      return true;
    }
    lastZoneAttempt = { noteId: card.noteId, zone };
    zoneNotice = refusal;
    return false;
  }

  /** Move a card on the board, storing where it sits and which zone it means. */
  function moveCard(card: BoardCard, x: number, y: number): void {
    const from = card.pos;
    const previousZone = previousZoneOf(card);
    const zone = board ? zoneAtPlace(cardCentre({ x, y })) : undefined;
    if (zone !== undefined) {
      const refusal = refusalFor(card, zone);
      if (refusal !== null) {
        lastZoneAttempt = { noteId: card.noteId, zone };
        zoneNotice = refusal;
        return;
      }
    }
    zoneNotice = null;
    if (from) {
      undo?.push({
        label: `Undo: move "${briefly(card.text)}"`,
        undo: () =>
          actions.dispatch(
            build.moveNote(card.artifactId, card.noteId, from.x, from.y, previousZone),
          ),
      });
    }
    actions.dispatch(build.moveNote(card.artifactId, card.noteId, x, y, zone));
  }

  /** Keyboard placement: move a card into a declared zone without changing its place. */
  function placeInZone(card: BoardCard, zone: string): boolean {
    const refusal = refusalFor(card, zone);
    if (refusal !== null) {
      lastZoneAttempt = { noteId: card.noteId, zone };
      zoneNotice = refusal;
      return false;
    }
    zoneNotice = null;
    const previousZone = previousZoneOf(card);
    if (previousZone !== undefined) {
      undo?.push({
        label: `Undo: move "${briefly(card.text)}" to another zone`,
        undo: () =>
          actions.dispatch(
            build.moveNote(card.artifactId, card.noteId, undefined, undefined, previousZone),
          ),
      });
    }
    actions.dispatch(build.moveNote(card.artifactId, card.noteId, undefined, undefined, zone));
    return true;
  }

  /** The zone a card belongs to in the column view, from its stored zone (or its journal quarter). */
  function columnZoneOf(card: BoardCard): string | undefined {
    if (card.zone !== undefined && declaredZones.some((zone) => zone.id === card.zone)) {
      return card.zone;
    }
    return journalPages ? zoneOfCard(card) : undefined;
  }

  /** A refused move echoes back from the engine: roll its place back and show why. */
  let moveRollback = $state<{ readonly id: number; readonly noteId?: string }>({ id: 0 });
  let seenRefusalId = untrack(() => view.refusalId);
  $effect(() => {
    const id = view.refusalId;
    if (id === seenRefusalId) return;
    seenRefusalId = id;
    const refused = view.refusedCommand;
    if (refused?.type !== 'moveNote') return;
    moveRollback = {
      id: moveRollback.id + 1,
      ...(refused.noteId !== undefined ? { noteId: refused.noteId } : {}),
    };
    if (view.refusal !== 'zone-full') {
      zoneNotice = null;
      return;
    }
    const zone = lastZoneAttempt?.zone;
    const declared =
      zone === undefined ? undefined : declaredZones.find((entry) => entry.id === zone);
    zoneNotice =
      declared?.capacity === undefined
        ? 'That zone is full. Move a card out before adding another.'
        : `“${declared.label.replace(/\n/g, ' ')}” is full (${occupancyOf(declared.id)} / ${declared.capacity}). Move a card out before adding another.`;
  });
</script>

<section
  class="template-surface"
  class:column-view={column}
  data-testid="template-board"
  data-template={board?.id}
  aria-labelledby="template-board-heading"
>
  <h2 id="template-board-heading" class="sr-only">
    {board?.title ?? 'The board'}
  </h2>

  {#if board}
    {#snippet zoneMenu(card: BoardCard)}
      {#if !journal && card.owner === ownPeerId && declaredZones.length > 0}
        <select
          class="zone-menu"
          data-testid="zone-menu"
          aria-label="Move this card to a zone"
          value={card.zone ?? ''}
          onkeydown={(event) => event.stopPropagation()}
          onclick={(event) => event.stopPropagation()}
          onchange={(event) => {
            const zone = event.currentTarget.value;
            if (zone !== '' && !placeInZone(card, zone)) {
              event.currentTarget.value = card.zone ?? '';
            }
          }}
        >
          <option value="">Move to…</option>
          {#each declaredZones as zone (zone.id)}
            <option value={zone.id}>
              {zone.capacity === undefined
                ? zone.label.replace(/\n/g, ' ')
                : `${zone.label.replace(/\n/g, ' ')} (${occupancyOf(zone.id)} / ${zone.capacity})`}
            </option>
          {/each}
        </select>
      {/if}
    {/snippet}

    {#if cappedZones.length > 0}
      <ul class="zone-caps" data-testid="zone-caps" aria-label="Zone capacities">
        {#each cappedZones as zone (zone.id)}
          {@const count = occupancyOf(zone.id)}
          {@const capacity = zone.capacity ?? 0}
          <li
            class="zone-cap"
            class:full={count >= capacity}
            data-testid="zone-cap"
            data-zone={zone.id}
            data-full={count >= capacity ? 'true' : undefined}
          >
            <span class="zone-cap-label">{zone.label.replace(/\n/g, ' ')}</span>
            <span class="zone-cap-count">{count} / {capacity}</span>
          </li>
        {/each}
      </ul>
    {/if}
    {#if zoneNotice !== null}
      <p class="zone-notice" role="status" data-testid="zone-refusal">{zoneNotice}</p>
    {/if}

    {#snippet cardMark(card: BoardCard)}
      {#if card.status !== undefined}
        <CircleMark noteId={card.noteId} />
      {/if}
    {/snippet}

    {#snippet cardStrip(card: BoardCard)}
      {@const steps = firstSteps.filter((step) => step.attachedTo === card.noteId)}
      {@const status = declaredStatus.get(card.artifactId)}
      {@render zoneMenu(card)}
      {#if cardArtifacts.length > 1}
        <span class="card-kind" data-artifact={card.artifactId}>
          {cardArtifacts.find((artifact) => artifact.id === card.artifactId)?.label ?? ''}
        </span>
      {/if}
      {#if status !== undefined && card.owner === ownPeerId}
        <button
          type="button"
          class="btn btn-sm card-status"
          class:btn-active={card.status === status}
          data-testid="status-toggle"
          data-status={status}
          aria-label={journal
            ? `${card.status === status ? 'Uncircle' : 'Circle'}: ${card.text}`
            : undefined}
          aria-pressed={card.status === status}
          onkeydown={(event) => event.stopPropagation()}
          onclick={(event) => {
            event.stopPropagation();
            undo?.push({
              label: `Undo: ${journal ? 'circle' : status} on "${briefly(card.text)}"`,
              undo: () =>
                actions.dispatch(build.markNote(card.artifactId, card.noteId, card.status ?? null)),
            });
            actions.dispatch(
              build.markNote(card.artifactId, card.noteId, card.status === status ? null : status),
            );
          }}
        >
          {journal ? (card.status === status ? 'Circled' : 'Circle') : status}
        </button>
      {/if}
      {#if attach && (steps.length > 0 || canAttach(card))}
        <TemplateFirstSteps
          {view}
          {ownPeerId}
          {attach}
          {card}
          {steps}
          canAttach={canAttach(card)}
        />
      {/if}
    {/snippet}

    {#snippet diagramBackdrop()}
      <div class="template-board-art">
        <SvgBoard
          {board}
          zones={declaredZones}
          {slotText}
          activeZone={activeId}
          highlight={boardHighlight}
          {occupied}
          onapi={boardApi.onapi}
          onready={boardApi.onready}
        />
      </div>
    {/snippet}

    {#if journalPages}
      {#if pageOwners.length === 0}
        <p class="journal-empty" data-testid="journal-empty">
          Nothing is circled yet. Circle an idea or two in the Circle step, and they appear here.
        </p>
      {:else}
        <TemplateJournal
          {view}
          {board}
          {items}
          {pageOwners}
          {declaredZones}
          {journalZones}
          {zoneTitles}
          {slotText}
          {currentAspect}
        />
      {/if}
    {:else if addTo}
      {@const cardsId = addTo.id}
      {#if cardArtifacts.length > 1}
        <div class="template-add-to" role="group" aria-label="Write new cards to">
          <span class="label-caps">Write to</span>
          <div class="join">
            {#each cardArtifacts as artifact (artifact.id)}
              <button
                type="button"
                class="btn btn-sm join-item"
                class:btn-active={artifact.id === cardsId}
                data-testid="add-to"
                data-artifact={artifact.id}
                aria-pressed={artifact.id === cardsId}
                onclick={() => (chosenArtifact = artifact.id)}
              >
                {artifact.label}
              </button>
            {/each}
          </div>
        </div>
      {/if}
      <TemplateCards
        {view}
        {ownPeerId}
        {addTo}
        {displayItems}
        {declaredZones}
        {journal}
        {column}
        aspect={currentAspect ?? 8 / 5}
        zoneOf={columnZoneOf}
        clampPlace={(_card, place) => placedAt(place.x, place.y)}
        canMove={canMoveCard}
        {moveRollback}
        onMove={moveCard}
        cardExtras={cardMark}
        {cardStrip}
        backdropArt={diagramBackdrop}
      />
    {:else}
      <!-- A journal page with no cards is the page drawn on paper alongside: following it is
           this step's part to play. -->
      <div
        class="template-frame no-notes"
        style:--board-aspect={currentAspect ?? 8 / 5}
        data-participate={journal ? '' : undefined}
      >
        <div class="template-board-art">
          <SvgBoard
            {board}
            zones={declaredZones}
            {slotText}
            activeZone={activeId}
            highlight={boardHighlight}
            {occupied}
            onapi={boardApi.onapi}
            onready={boardApi.onready}
          />
        </div>
      </div>
      {#if journal}
        <p class="template-caption" data-testid="template-caption">
          All spirals are perfect, whether neat or wobbly.
        </p>
      {/if}
    {/if}
  {:else}
    <p class="p-4 text-base-content/70" data-testid="template-missing">
      This build cannot draw this step's diagram.
    </p>
  {/if}
</section>

<style>
  /* The Circle toggle sits in the card's strip over the diagram: a solid field ground keeps
     the board's lines out of the label, and 0.75rem text in a 32px pill (44px on a phone or
     in the column view) keeps it legible and easy to hit. */
  .card-status {
    min-height: 2rem;
    padding-inline: 0.7rem;
    font-size: 0.75rem;
    line-height: 1.1;
    background-color: var(--color-base-100);
  }
  .card-status[aria-pressed='true'] {
    background-color: color-mix(in oklab, var(--color-base-content) 12%, var(--color-base-100));
    border-color: var(--color-base-content);
  }
  .template-surface.column-view .card-status {
    min-height: 2.75rem;
    padding-inline: 0.9rem;
  }
  @media (pointer: coarse) {
    .card-status {
      min-height: 2.75rem;
      padding-inline: 0.9rem;
    }
  }
</style>
