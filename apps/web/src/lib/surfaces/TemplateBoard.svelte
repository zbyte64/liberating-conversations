<script lang="ts">
  // A fixed template (catalog §2, "Fixed template"; VISUAL_LIBRARIES.md §4.6): the step's
  // cards placed on a pre-drawn diagram. Ecocycle Planning, Agreement & Certainty, the
  // Critical Uncertainties scenario matrix and the Spiral Journal all draw here.
  //
  // The diagram is drawn by rough.js under the template's fixed seed (`TemplateArt`), so every
  // peer sees the same hand-drawn wobble; it is loaded with this surface, not with the app.
  // Zones are invisible dnd-kit drop targets laid over the drawing. Where a card sits is its ordinary
  // `pos`, and which zones it is in is derived from it (`template.ts`), never stored: the
  // board shows everybody's cards where their authors put them, so placement disagreement is
  // visible, and a zone the step highlights lights up while a card sits in it. Placement is
  // the vote — there is no separate voting control.
  //
  // A step may declare several notes artifacts for its cards (the scenario and its strategies):
  // each card carries a small kind label, and a choice says which artifact a new card goes to.
  // A notes artifact with `attachTo` (Ecocycle's first steps, A&C's current approach, the
  // strategies' first steps) hangs a note on a card. On the scenario matrix a person's cards
  // stay in their group's quadrant, and the two axis titles come from the dots the group cast.
  //
  // The Spiral Journal (catalog §2.2) adds three things. A prompt step's `activeZone` is the one
  // quadrant that is lit and that new cards land in (once, on arrival; the author's client
  // places them). A declared status (`circled`) is a toggle on each card, drawn as a hand-drawn
  // circle. The share step lays each person's carried cards out as four quarter lists on a
  // journal page beside a small spiral.

  import type { Attachment } from 'svelte/attachments';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';

  import { SPIRAL_JOURNAL_ID } from '@libcon/structures';

  import RelayedBy from '#lib/RelayedBy.svelte';
  import { asPlacedCard, type SurfaceProps } from './props';
  import { clamp01, type BoardCard } from './board';
  import { getUndoContext } from '../ui/undo.svelte';
  import CircleMark from './CircleMark.svelte';
  import DropZone from './DropZone.svelte';
  import { rungMark } from './ladder';
  import { autoList, reducedMotion } from './motion';
  import NoteBoard from './NoteBoard.svelte';
  import { boardTemplateOf } from './layout';
  import {
    axisTitles,
    SCENARIO_QUADRANTS,
    clampToPlaneQuadrant,
    clampToQuadrant,
    quadrantsOf,
    rankedVoteTitles,
  } from './scenario';
  import SvgBoard from './SvgBoard.svelte';
  import { boardAspect, type SvgBoardApi } from './svg-board';
  import TemplateArt from './TemplateArt.svelte';
  import {
    attachmentOf,
    briefly,
    CARD_CENTRE,
    cardZones,
    clampToZone,
    inkOf,
    clearOfTitles,
    freeSpot,
    occupiedZones,
    zoneBox,
    type BoardTemplate,
    type Place,
  } from './template';

  let {
    view,
    ownPeerId,
    onSaveNote,
    onEditNote,
    onMoveNote,
    onMarkNote,
    onDeleteNote,
  }: SurfaceProps = $props();

  const layout = $derived(view.surface?.layout);
  const board = $derived(view.surface?.board);
  const template = $derived(board ? undefined : boardTemplateOf(layout));
  const highlight = $derived(new Set(view.surface?.highlight ?? []));
  const boardHighlight = $derived(view.surface?.highlight ?? []);
  const currentAspect = $derived(board ? boardAspect(board.svg) : template?.aspect);
  /** The Spiral Journal: a journal of circled cards, not a diagram people fill (catalog §2.2). */
  const journal = $derived(view.structureId === SPIRAL_JOURNAL_ID);
  const undo = getUndoContext();

  /**
   * Whose cards this board overlays: everybody's on a step the room shares, otherwise mine and
   * my group's (alone, my own Ecocycle; in pairs, the pair's). The view hands a person every
   * value; which neighbours a board shows is the surface's call, as on the merge ladder.
   */
  const shownOwner = (owner: string): boolean =>
    view.visibility === 'all' ||
    owner === ownPeerId ||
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

  /** The artifact a new card goes to: the one chosen, else the step's last-declared card artifact. */
  let chosenArtifact = $state<string | undefined>(undefined);
  /** On a phone the diagram fits the screen; zoomed, it keeps its readable size and scrolls. */
  let zoomed = $state(false);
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

  /** The SVG board's imperative API, and a tick that changes when its frame document loads. */
  let svgBoard = $state<SvgBoardApi | null>(null);
  let boardEpoch = $state(0);
  function receiveBoard(api: SvgBoardApi): void {
    svgBoard = api;
  }
  function boardReady(): void {
    boardEpoch += 1;
  }

  function boardZonesAtCentre(x: number, y: number): string[] {
    return svgBoard === null ? [] : svgBoard.zonesAtPlace({ x, y });
  }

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
  const activeZone = $derived(template?.zones.find((zone) => zone.id === activeId));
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
  const pageOwners = $derived([
    ...new Map(items.map((card) => [card.owner, card.ownerName] as const)),
  ]);
  /** The zones a journal page lists in order: the board's declared zones, or the layout's. */
  const journalZones = $derived(
    template ? template.zones.map(({ id, label }) => ({ id, label })) : declaredZones,
  );

  const occupied = $derived.by(() => {
    if (board) {
      // A hit-test for an older card with no stored zone reruns once the frame is loaded.
      void boardEpoch;
      const zones = new SvelteSet<string>();
      for (const card of items) {
        if (card.zone !== undefined) {
          zones.add(card.zone);
          continue;
        }
        if (card.pos === undefined) continue;
        for (const id of boardZonesAtCentre(
          card.pos.x + CARD_CENTRE.x,
          card.pos.y + CARD_CENTRE.y,
        )) {
          zones.add(id);
        }
      }
      return zones;
    }
    return template
      ? occupiedZones(
          template,
          items.flatMap((card) => (card.pos ? [card.pos] : [])),
        )
      : new Set<string>();
  });

  /** Cards as drawn: a zone-only card on an SVG board sits at a deterministic spot in its zone. */
  const displayItems = $derived.by(() => {
    if (!board) return items;
    void boardEpoch;
    return items.map((card) => {
      if (card.pos !== undefined || card.zone === undefined) return card;
      const spot = svgBoard?.zoneSpot(card.zone, card.noteId);
      return spot === undefined || spot === null ? card : { ...card, pos: spot };
    });
  });

  /** The two axis titles of a scenario matrix, from the votes the group cast. */
  const axesFrom = $derived(layout?.kind === 'plane' ? layout.axesFrom : undefined);
  const titles = $derived(axesFrom === undefined ? {} : axisTitles(view.priorRungs, axesFrom));

  /**
   * The scenario matrix's quadrants (scenario.ts). Only a plane (or board) that takes its axis
   * titles from earlier votes places people in quadrants; the strategies' "robust" step
   * highlights a zone and lets anyone move a card.
   */
  const scenario = $derived(
    (layout?.kind === 'plane' && layout.axesFrom !== undefined && layout.quadrants !== undefined) ||
      (board !== undefined &&
        board.slots?.some((slot) => 'from' in slot) === true &&
        SCENARIO_QUADRANTS.every((id) => declaredZones.some((zone) => zone.id === id))),
  );
  const agents = $derived(
    new Set(view.roster.filter((member) => member.agent).map((member) => member.peer)),
  );
  const quadrants = $derived(quadrantsOf(view.groups, (peer) => agents.has(peer)));
  const myQuadrant = $derived(
    scenario && view.surface?.highlight === undefined ? quadrants.get(ownPeerId) : undefined,
  );

  /** The names of the people writing in a quadrant, for the quiet label beside its letter. */
  function namesIn(zoneId: string): string {
    return view.groups
      .filter((group) => group.members.some((peer) => quadrants.get(peer) === zoneId))
      .flatMap((group) => group.names)
      .map((name) => name.trim())
      .filter((name) => name !== '')
      .join(', ');
  }

  /**
   * The quarter a share-page card belongs to: the zone whose rectangle holds the card's
   * centre (a card on the centre line counts for the first quarter).
   */
  function quarterOf(template: BoardTemplate, pos: Place | undefined): string | undefined {
    if (pos === undefined) return undefined;
    const centre = { x: pos.x + CARD_CENTRE.x, y: pos.y + CARD_CENTRE.y };
    const zone = template.zones.find(
      (candidate) =>
        candidate.shape.kind === 'rect' &&
        centre.x >= candidate.shape.x &&
        centre.x <= candidate.shape.x + candidate.shape.w &&
        centre.y >= candidate.shape.y &&
        centre.y <= candidate.shape.y + candidate.shape.h,
    );
    return zone?.id ?? cardZones(template, pos)[0];
  }

  /** The quarter a card belongs to on a journal page: its stored zone, else its place. */
  function zoneOfCard(card: BoardCard): string | undefined {
    if (template) return quarterOf(template, card.pos);
    if (card.zone !== undefined && declaredZones.some((zone) => zone.id === card.zone)) {
      return card.zone;
    }
    if (card.pos === undefined) return undefined;
    const centre = { x: card.pos.x + CARD_CENTRE.x, y: card.pos.y + CARD_CENTRE.y };
    const id = `${centre.y < 0.5 ? 'top' : 'bottom'}-${centre.x < 0.5 ? 'left' : 'right'}`;
    return declaredZones.some((zone) => zone.id === id) ? id : undefined;
  }

  /**
   * Where my card goes: inside the prompt's quadrant, my quadrant on the matrix, and on the
   * journal clear of a quadrant's name; anywhere else otherwise.
   */
  function placedAt(x: number, y: number): Place {
    if (board) {
      if (activeBoardZone !== undefined) {
        const centre = svgBoard?.zoneCentre(activeBoardZone.id);
        if (centre) {
          return { x: clamp01(centre.x - CARD_CENTRE.x), y: clamp01(centre.y - CARD_CENTRE.y) };
        }
      }
      if (myQuadrant !== undefined) return clampToPlaneQuadrant({ x, y }, myQuadrant);
      return { x: clamp01(x), y: clamp01(y) };
    }
    if (activeZone !== undefined) return clampToZone({ x, y }, activeZone);
    if (myQuadrant !== undefined && template !== undefined) {
      return clampToQuadrant({ x, y }, myQuadrant, template);
    }
    return template ? clearOfTitles(template, { x, y }) : { x, y };
  }

  /**
   * A card written in a prompt step lands in its quadrant once, on arrival, by its author's
   * client: the add command carries no place, so this one `moveNote` puts it in a free spot.
   */
  const arrived = new SvelteSet<string>();
  $effect(() => {
    if (board) {
      if (activeBoardZone === undefined) return;
      void boardEpoch;
      for (const card of items) {
        if (
          card.owner !== ownPeerId ||
          card.pos !== undefined ||
          card.zone !== undefined ||
          arrived.has(card.noteId)
        ) {
          continue;
        }
        const spot = svgBoard?.zoneSpot(activeBoardZone.id, card.noteId);
        if (spot === undefined || spot === null) continue;
        arrived.add(card.noteId);
        queueMicrotask(() =>
          onMoveNote(card.artifactId, card.noteId, spot.x, spot.y, activeBoardZone.id),
        );
      }
      return;
    }
    if (activeZone === undefined) return;
    const taken = items.flatMap((card) => (card.pos ? [card.pos] : []));
    for (const card of items) {
      if (card.owner !== ownPeerId || card.pos !== undefined || arrived.has(card.noteId)) continue;
      arrived.add(card.noteId);
      const spot = freeSpot(activeZone, taken);
      taken.push(spot);
      queueMicrotask(() => onMoveNote(card.artifactId, card.noteId, spot.x, spot.y));
    }
  });

  function inHighlight(card: BoardCard): boolean {
    if (board) {
      if (card.zone !== undefined) return highlight.has(card.zone);
      if (card.pos === undefined) return false;
      return boardZonesAtCentre(card.pos.x + CARD_CENTRE.x, card.pos.y + CARD_CENTRE.y).some(
        (zone) => highlight.has(zone),
      );
    }
    if (!template || !card.pos) return false;
    return cardZones(template, card.pos).some((zone) => highlight.has(zone));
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

  /** The card a first step is being written for, and its draft. */
  let attachingTo = $state<string | null>(null);
  let stepDraft = $state('');

  function postStep(card: BoardCard): void {
    const text = stepDraft.trim();
    if (text === '' || !attach || !canAttach(card)) return;
    onSaveNote(attach.notesId, text, card.noteId);
    stepDraft = '';
    attachingTo = null;
  }

  function stepKey(event: KeyboardEvent, card: BoardCard): void {
    // The card's own keys (Enter edits, arrows move, Delete tears) stay off this field.
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      postStep(card);
    } else if (event.key === 'Escape') {
      attachingTo = null;
    }
  }

  const focusOnMount: Attachment<HTMLInputElement> = (node) => {
    node.focus();
  };

  /** The zone a card's centre sits in on an SVG board: a spot wins over the region under it. */
  function zoneAtPlace(point: Place): string | undefined {
    if (svgBoard === null) return undefined;
    const hits = svgBoard.zonesAtPlace(point);
    const spot = hits.find((id) => svgBoard?.zoneRole(id) === 'spot');
    return spot ?? hits[0];
  }

  function previousZoneOf(card: BoardCard): string | undefined {
    if (!board) return undefined;
    if (card.zone !== undefined) return card.zone;
    if (card.pos === undefined) return undefined;
    return zoneAtPlace({ x: card.pos.x + CARD_CENTRE.x, y: card.pos.y + CARD_CENTRE.y });
  }

  /** Move a card on the board, storing where it sits and which zone it means. */
  function moveCard(card: BoardCard, x: number, y: number): void {
    const from = card.pos;
    const previousZone = previousZoneOf(card);
    if (from) {
      undo?.push({
        label: `Undo: move "${briefly(card.text)}"`,
        undo: () => onMoveNote(card.artifactId, card.noteId, from.x, from.y, previousZone),
      });
    }
    const zone = board ? zoneAtPlace({ x: x + CARD_CENTRE.x, y: y + CARD_CENTRE.y }) : undefined;
    onMoveNote(card.artifactId, card.noteId, x, y, zone);
  }

  /** Keyboard placement: move a card into a declared zone without changing its place. */
  function placeInZone(card: BoardCard, zone: string): void {
    const previousZone = previousZoneOf(card);
    if (previousZone !== undefined) {
      undo?.push({
        label: `Undo: move "${briefly(card.text)}" to another zone`,
        undo: () => onMoveNote(card.artifactId, card.noteId, undefined, undefined, previousZone),
      });
    }
    onMoveNote(card.artifactId, card.noteId, undefined, undefined, zone);
  }
</script>

<section
  class="template-surface"
  data-testid="template-board"
  data-template={board?.id ?? template?.id}
  aria-labelledby="template-board-heading"
>
  <h3 id="template-board-heading" class="sr-only">
    {template?.title ?? board?.title ?? 'The board'}
  </h3>

  {#if board || template}
    {#snippet zoneLabels()}
      {#if template}
        {@const current = template}
        {#each current.zones as zone (zone.id)}
          {@const lines = (zoneTitles.get(zone.id) ?? zone.label).split('\n')}
          {@const anchor = zone.labelAnchor ?? 'middle'}
          <text
            class="template-label"
            class:spot={zone.role === 'spot'}
            x={zone.labelAt.x * 1000}
            y={(zone.labelAt.y * 1000) / current.aspect}
            text-anchor={anchor}
          >
            {#each lines as line, index (index)}
              <tspan x={zone.labelAt.x * 1000} dy={index === 0 ? 0 : '1.1em'}>{line}</tspan>
            {/each}
          </text>
          {#if !journal && namesIn(zone.id) !== ''}
            <text
              class="template-members"
              x={zone.labelAt.x * 1000}
              y={((zone.labelAt.y + (zone.labelAt.y < 0.5 ? 0.06 * lines.length : -0.06)) * 1000) /
                current.aspect}
              text-anchor={anchor}
            >
              {namesIn(zone.id)}
            </text>
          {/if}
        {/each}
      {/if}
    {/snippet}

    {#snippet zoneMenu(card: BoardCard)}
      {#if board && !journal && card.owner === ownPeerId && declaredZones.length > 0}
        <select
          class="zone-menu"
          data-testid="zone-menu"
          aria-label="Place card in a zone"
          value={card.zone ?? ''}
          onkeydown={(event) => event.stopPropagation()}
          onclick={(event) => event.stopPropagation()}
          onchange={(event) => {
            const zone = event.currentTarget.value;
            if (zone !== '') placeInZone(card, zone);
          }}
        >
          <option value="">Zone…</option>
          {#each declaredZones as zone (zone.id)}
            <option value={zone.id}>{zone.label.replace(/\n/g, ' ')}</option>
          {/each}
        </select>
      {/if}
    {/snippet}

    {#if journalPages && (board || template)}
      <div class="journal-pages" data-testid="journal-pages">
        {#each pageOwners as [owner, ownerName] (owner)}
          {@const mine = items.filter((card) => card.owner === owner)}
          <section class="journal-page" data-testid="journal-page" data-owner={owner}>
            <header class="journal-page-head">
              <h4 class="journal-page-title">{ownerName}</h4>
              <div class="journal-page-art" style:--board-aspect={currentAspect ?? 8 / 5}>
                {#if board}
                  <SvgBoard {board} zones={declaredZones} {slotText} />
                {:else if template}
                  <TemplateArt drawing={template} />
                {/if}
              </div>
            </header>
            <div class="journal-quarters">
              {#each journalZones as zone (zone.id)}
                {@const title = zoneTitles.get(zone.id) ?? zone.label}
                {@const cards = mine.filter((card) => zoneOfCard(card) === zone.id)}
                <section class="journal-quarter" data-testid="journal-quarter" data-zone={zone.id}>
                  <h5 class="journal-quarter-title">{title}</h5>
                  {#if cards.length > 0}
                    <ul class="journal-quarter-cards">
                      {#each cards as card (card.noteId)}
                        <li
                          class="journal-card"
                          class:circled={card.status !== undefined}
                          data-testid="journal-card"
                          data-circled={card.status !== undefined}
                          style:background={inkOf(card.owner, view.roster)}
                        >
                          <p>{card.text}</p>
                        </li>
                      {/each}
                    </ul>
                  {:else}
                    <p class="journal-quarter-empty">Nothing circled</p>
                  {/if}
                </section>
              {/each}
            </div>
            {#each mine.filter((card) => zoneOfCard(card) === undefined) as card (card.noteId)}
              <p class="journal-loose" data-testid="journal-card">{card.text}</p>
            {/each}
          </section>
        {/each}
      </div>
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
      <div class="template-frame" class:zoomed style:--board-aspect={currentAspect ?? 8 / 5}>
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
        <NoteBoard
          cards={displayItems}
          {ownPeerId}
          roster={view.roster}
          stepId={view.stepId}
          rungLabel={journal ? undefined : (stepId) => rungMark(view.structureSteps, stepId)}
          testId="template-cards"
          emptyText="Write your first card, then drag it to where it sits on the diagram."
          trayHint="Drag each card to where it sits on the diagram."
          composerPlaceholder="Write to {addTo.label}…"
          onAdd={(text) => onSaveNote(cardsId, text)}
          onEdit={(card, text) => {
            undo?.push({
              label: `Undo: edit "${briefly(card.text)}"`,
              undo: () => onEditNote(card.artifactId, card.noteId, card.text),
            });
            onEditNote(card.artifactId, card.noteId, text);
          }}
          clampPlace={(_card, place) => placedAt(place.x, place.y)}
          onMove={moveCard}
          onDelete={(card) => onDeleteNote(card.artifactId, card.noteId)}
          cardExtras={zoneMenu}
        >
          {#snippet backdrop()}
            {#if board}
              <div class="template-board-art">
                <SvgBoard
                  {board}
                  zones={declaredZones}
                  {slotText}
                  activeZone={activeId}
                  highlight={boardHighlight}
                  occupied={[...occupied]}
                  onapi={receiveBoard}
                  onready={boardReady}
                />
              </div>
            {:else if template}
              {@const current = template}
              <TemplateArt drawing={current} slots={titles} layer="strokes" />
              <TemplateArt drawing={current} slots={titles} layer="labels">
                {@render zoneLabels()}
              </TemplateArt>
              {#each current.zones as zone (zone.id)}
                {@const box = zoneBox(zone.shape)}
                {@const watched = highlight.has(zone.id)}
                {@const lit = watched && occupied.has(zone.id)}
                {@const active = zone.id === activeId}
                {@const away = activeId !== undefined && !active}
                <DropZone
                  id="zone:{zone.id}"
                  priority={zone.layer ?? (zone.role === 'spot' ? 2 : 1)}
                  class="template-zone {zone.role}{zone.shape.kind === 'ellipse'
                    ? ' round'
                    : ''}{watched ? ' watched' : ''}{lit ? ' lit' : ''}{active
                    ? ' active'
                    : ''}{away ? ' away' : ''}{zone.id === myQuadrant ? ' mine' : ''}"
                  style="left: {box.left}%; top: {box.top}%; width: {box.width}%; height: {box.height}%"
                  data-testid="template-zone"
                  data-zone={zone.id}
                  data-lit={lit}
                  aria-hidden="true"
                />
              {/each}
            {/if}
          {/snippet}
          {#snippet cardAttachments(card)}
            {@const steps = firstSteps.filter((step) => step.attachedTo === card.noteId)}
            {@const status = declaredStatus.get(card.artifactId)}
            {#if cardArtifacts.length > 1}
              <span class="card-kind" data-artifact={card.artifactId}>
                {cardArtifacts.find((artifact) => artifact.id === card.artifactId)?.label ?? ''}
              </span>
            {/if}
            {#if status !== undefined && card.owner === ownPeerId}
              <button
                type="button"
                class={journal ? 'card-circle' : 'btn btn-xs btn-outline'}
                class:btn-active={!journal && card.status === status}
                data-testid="status-toggle"
                data-status={status}
                aria-label={journal ? `Circle: ${card.text}` : undefined}
                aria-pressed={card.status === status}
                onkeydown={(event) => event.stopPropagation()}
                onclick={(event) => {
                  event.stopPropagation();
                  undo?.push({
                    label: `Undo: ${journal ? 'circle' : status} on "${briefly(card.text)}"`,
                    undo: () => onMarkNote(card.artifactId, card.noteId, card.status ?? null),
                  });
                  onMarkNote(card.artifactId, card.noteId, card.status === status ? null : status);
                }}
              >
                {journal ? '' : status}
              </button>
            {/if}
            {#if card.status !== undefined}
              <CircleMark noteId={card.noteId} />
            {/if}
            {#if attach && (steps.length > 0 || canAttach(card))}
              <ul class="first-steps" aria-label={attach.label} {@attach autoList}>
                {#each steps as step (step.noteId)}
                  <li class="first-step" data-testid="first-step" data-note={step.noteId}>
                    <span class="first-step-text">{step.text}</span>
                    <span class="first-step-by">
                      {step.ownerName}
                      <RelayedBy name={step.relayedBy} />
                    </span>
                    {#if step.owner === ownPeerId}
                      <button
                        type="button"
                        class="btn btn-ghost btn-xs btn-circle"
                        data-testid="first-step-remove"
                        aria-label="Remove this {attach.label.toLowerCase()}"
                        onkeydown={(event) => event.stopPropagation()}
                        onclick={(event) => {
                          event.stopPropagation();
                          onDeleteNote(step.artifactId, step.noteId);
                        }}
                      >
                        <svg
                          viewBox="0 0 24 24"
                          class="size-3"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="2"
                          stroke-linecap="round"
                          aria-hidden="true"
                        >
                          <path d="M6 6l12 12M18 6 6 18" />
                        </svg>
                      </button>
                    {/if}
                  </li>
                {/each}
              </ul>
              {#if canAttach(card)}
                {#if attachingTo === card.noteId}
                  <input
                    class="input input-sm mt-1 w-full"
                    data-testid="first-step-input"
                    placeholder="{attach.label}… Enter adds it"
                    maxlength="2000"
                    bind:value={stepDraft}
                    onkeydown={(event) => stepKey(event, card)}
                    onclick={(event) => event.stopPropagation()}
                    onblur={() => {
                      if (stepDraft.trim() === '') attachingTo = null;
                    }}
                    {@attach focusOnMount}
                  />
                {:else}
                  <button
                    type="button"
                    class="btn btn-xs btn-outline mt-1"
                    data-testid="first-step-add"
                    onkeydown={(event) => event.stopPropagation()}
                    onclick={(event) => {
                      event.stopPropagation();
                      attachingTo = card.noteId;
                      stepDraft = '';
                    }}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      class="size-3"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      aria-hidden="true"
                    >
                      <path d="M12 5v14M5 12h14" />
                    </svg>
                    {attach.label}
                  </button>
                {/if}
              {/if}
            {/if}
          {/snippet}
        </NoteBoard>
      </div>
    {:else if template}
      {@const current = template}
      <div class="template-frame" style:--board-aspect={current.aspect}>
        <div class="template-page">
          <TemplateArt drawing={current} drawOn={!reducedMotion()}>
            {@render zoneLabels()}
          </TemplateArt>
        </div>
      </div>
      <p class="template-caption" data-testid="template-caption">
        All spirals are perfect, whether neat or wobbly.
      </p>
    {:else if board}
      <div class="template-frame" style:--board-aspect={currentAspect ?? 8 / 5}>
        <div class="template-board-art">
          <SvgBoard
            {board}
            zones={declaredZones}
            {slotText}
            activeZone={activeId}
            highlight={boardHighlight}
            occupied={[...occupied]}
            onapi={receiveBoard}
            onready={boardReady}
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
