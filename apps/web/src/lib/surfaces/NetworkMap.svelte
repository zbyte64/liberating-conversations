<script lang="ts">
  // The network map (Social Network Webbing, catalog §2.1; VISUAL_LIBRARIES.md §6.2). People sit
  // on three rings around the room's centre; links are drawn between them, and once the weave
  // begins the open triangles show as ghost lines with an introduction to make.
  //
  // Svelte Flow is loaded on mount, with the node component, so the page stays SSR-safe. The map
  // is locked to its square: nodes drag, the canvas does not pan or zoom. Every control lives in
  // the list beside the map (keyboard and touch reach), and a drag on the map is a `moveNote`.

  import type * as FlowLib from '@xyflow/svelte';
  import type { Connection, Edge, Node, NodeTypes } from '@xyflow/svelte';
  import type { FlowView } from '@libcon/agent-peer';
  import { onDestroy, onMount } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';

  import type { BoardCard } from './board';
  import { inkOfCard } from './board';
  import RelayedBy from '#lib/RelayedBy.svelte';
  import { asPlacedCard, type SurfaceProps } from './props';
  import ValueChainMap from './ValueChainMap.svelte';
  import {
    bandOfStep,
    type Box,
    chipBox,
    closingTriangles,
    isArrowed,
    isNewLink,
    type Link,
    type MapNodeData,
    nudged,
    ownerMaps,
    type Place,
    placeOfTopLeft,
    placePeople,
    RING_RADIUS,
    relationsBetween,
    ringLabelRects,
    ringOf,
    squareIn,
    topLeftOf,
  } from './network';
  import { getUndoContext, type UndoEntry } from '#lib/ui/undo.svelte';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  type FlowModule = typeof FlowLib;
  type Artifact = FlowView['artifacts'][number];

  let { view, ownPeerId }: SurfaceProps = $props();

  const undoStack = getUndoContext();

  const PEOPLE = 'people';
  const ROLES = 'roles';
  const LINKS = 'links';
  const COMMITMENTS = 'commitments';
  const INTRODUCTIONS = 'introductions';
  const UNDO_MS = 5000;
  const NEUTRAL = 'var(--color-base-200)';
  /** Nominal square for the room step's small multiples (pixels, scaled to each map box). */
  const MINI_SIDE = 320;

  let flow = $state<FlowModule | null>(null);
  let nodeTypes = $state<NodeTypes | null>(null);
  let width = $state(0);
  let height = $state(0);
  /** What a keyboard move just did, read out to a screen reader. */
  let announce = $state('');

  /** The group the room step's switcher shows; falls back to mine. */
  let viewedGroup = $state<string | null>(null);
  /** Optimistic places of people I just moved, until the room's echo carries the same place. */
  const localPos = new SvelteMap<string, Place>();
  /** An item torn off locally; it is deleted for real after the undo window. */
  let torn = $state<{ artifactId: string; noteId: string } | null>(null);
  let tornEntry: UndoEntry | null = null;
  let tornTimer: ReturnType<typeof setTimeout> | undefined;

  /** A command whose new card's id only comes back by echo; its undo deletes that card. */
  interface Watch {
    readonly artifactId: string;
    readonly label: string;
    readonly before: ReadonlySet<string>;
    readonly matches: (artifact: Artifact) => boolean;
  }
  let watching = $state<Watch[]>([]);

  /** An own person whose link target is being chosen. */
  let choosing = $state<string | null>(null);
  /** A pair waiting for its relation (from a handle drag, a target choice or an introduction). */
  let connecting = $state<{ from: string; to: string } | null>(null);
  let editing = $state<string | null>(null);
  let draft = $state('');
  let roleDraft = $state('');
  let personDraft = $state('');
  let personRole = $state<string | null>(null);
  /** The link whose commitment is being written. */
  let commitTo = $state<string | null>(null);
  let commitDraft = $state('');
  let introductionDraft = $state('');

  /** A placement board on the network map is a value chain map, not the ring of people. */
  const planeBoard = $derived(view.surface?.board !== undefined && view.placements.length > 0);

  const steps = $derived(view.structureSteps.map((step) => step.id));
  const declares = (artifactId: string): boolean =>
    view.surface?.artifacts?.includes(artifactId) ?? false;
  /** Editing is for the step's own group; the room step is read-only. */
  const writable = $derived(view.visibility !== 'all');
  /** The room step lays every person's map side by side instead of one shared map. */
  const sideBySide = $derived(view.visibility === 'all');
  /** From the weave step on, a new link and the closing triangles appear. */
  const weaving = $derived(isNewLink(view.stepId, view.surface?.weaveFrom, steps));

  const activeGroup = $derived(
    view.groups.find((group) => group.id === viewedGroup) ?? view.myGroup,
  );
  const members = $derived(activeGroup?.members ?? [ownPeerId]);

  const cards = (artifactId: string): BoardCard[] =>
    view.artifacts.flatMap((artifact) => {
      if (artifact.artifactId !== artifactId) return [];
      const card = asPlacedCard(artifact);
      return card === null ? [] : [card];
    });

  const roleCards = $derived(cards(ROLES));
  const chosenRole = $derived(personRole ?? roleCards[0]?.noteId ?? '');
  const roleInk = $derived(
    new Map(roleCards.map((role) => [role.noteId, inkOfCard(role, view.roster)])),
  );
  const colourOfRole = (roleId: string | undefined): string =>
    roleId === undefined ? NEUTRAL : (roleInk.get(roleId) ?? NEUTRAL);

  const canEdit = (card: BoardCard): boolean => writable && card.owner === ownPeerId;

  const allPeople = $derived(cards(PEOPLE).filter((card) => card.noteId !== torn?.noteId));
  const people = $derived(
    sideBySide ? allPeople : allPeople.filter((card) => members.includes(card.owner)),
  );
  const personById = $derived(new Map(people.map((card) => [card.noteId, card])));
  const nameOf = (noteId: string): string => personById.get(noteId)?.text ?? '';
  const square = $derived(squareIn(width, height));
  /**
   * Every person's place and chip. A person with a place keeps it unless another chip or a label is
   * in the way; a person with no place yet goes on the step's band (see `placePeople`).
   */
  const placed = $derived.by(() => {
    const known: { id: string; box: Box; at: Place }[] = [];
    const unplaced: { id: string; box: Box }[] = [];
    for (const p of people) {
      const box = chipBox(p.text);
      const at = localPos.get(p.noteId) ?? p.pos;
      if (at === undefined) unplaced.push({ id: p.noteId, box });
      else known.push({ id: p.noteId, box, at });
    }
    const spots = placePeople(
      square,
      bandOfStep(view.stepId),
      ringLabelRects(square),
      known,
      unplaced,
    );
    return people.map((p) => ({
      card: p,
      box: chipBox(p.text),
      place: spots.get(p.noteId) ?? { x: 0.5, y: 0.5 },
    }));
  });

  const linkRelations = $derived(
    view.artifacts.find((a) => a.artifactId === LINKS)?.relations ?? [],
  );
  const canLink = $derived(writable && declares(LINKS) && linkRelations.length > 0);

  const links = $derived(
    view.artifacts.flatMap((artifact) => {
      if (
        artifact.artifactId !== LINKS ||
        artifact.noteId === undefined ||
        artifact.ends === undefined ||
        artifact.relation === undefined ||
        artifact.noteId === torn?.noteId
      ) {
        return [];
      }
      const [a, b] = artifact.ends;
      if (!personById.has(a) || !personById.has(b)) return [];
      const row: Link & { noteId: string; owner: string; mine: boolean; isNew: boolean } = {
        a,
        b,
        relation: artifact.relation,
        noteId: artifact.noteId,
        owner: artifact.owner,
        mine: artifact.owner === ownPeerId,
        isNew: isNewLink(artifact.bornStepId ?? artifact.stepId, view.surface?.weaveFrom, steps),
      };
      return [row];
    }),
  );
  type LinkRow = (typeof links)[number];

  const triangles = $derived(
    weaving
      ? closingTriangles(
          people.map((c) => c.noteId),
          links,
        )
      : [],
  );
  const commitments = $derived(declares(COMMITMENTS) ? cards(COMMITMENTS) : []);
  const commitmentsOn = (linkId: string): BoardCard[] =>
    commitments.filter((card) => card.attachedTo === linkId);
  const introductions = $derived(declares(INTRODUCTIONS) ? cards(INTRODUCTIONS) : []);
  const taken = $derived(
    connecting === null
      ? new Set<string>()
      : relationsBetween(links, connecting.from, connecting.to),
  );

  /** Who has a map in the room step: anyone who put a person on one or drew a link. */
  const mapOwners = $derived.by(() => {
    const owners: string[] = [];
    for (const person of people) {
      if (!owners.includes(person.owner)) owners.push(person.owner);
    }
    for (const link of links) {
      if (!owners.includes(link.owner)) owners.push(link.owner);
    }
    return owners;
  });

  /**
   * The room step's small maps: each author's own links over their group's people, laid out
   * with the same ring rules (`placePeople`) and committed at the same nominal size.
   */
  const miniMaps = $derived.by(() => {
    const maps = ownerMaps(
      mapOwners,
      view.groups.map((group) => ({ members: group.members })),
      links.map((link) => ({ id: link.noteId, owner: link.owner })),
    );
    const square = { side: MINI_SIDE, left: 0, top: 0 };
    return maps.map((map) => {
      const linkIds = new Set(map.linkIds);
      const mapLinks = links.filter((link) => linkIds.has(link.noteId));
      const endpoints = new Set(mapLinks.flatMap((link) => [link.a, link.b]));
      const nodes = people.filter(
        (person) => map.members.includes(person.owner) || endpoints.has(person.noteId),
      );
      const boxes = new Map(nodes.map((person) => [person.noteId, chipBox(person.text)]));
      const known = nodes.flatMap((person) => {
        const at = localPos.get(person.noteId) ?? person.pos;
        const box = boxes.get(person.noteId);
        return at === undefined || box === undefined ? [] : [{ id: person.noteId, box, at }];
      });
      const placedIds = new Set(known.map((entry) => entry.id));
      const unplaced = nodes.flatMap((person) => {
        if (placedIds.has(person.noteId)) return [];
        const box = boxes.get(person.noteId);
        return box === undefined ? [] : [{ id: person.noteId, box }];
      });
      const spots = placePeople(square, bandOfStep(view.stepId), [], known, unplaced);
      const ownerName =
        nodes.find((person) => person.owner === map.owner)?.ownerName ??
        view.roster.find((member) => member.peer === map.owner)?.name ??
        'Someone';
      return { ...map, mapLinks, nodes, boxes, spots, square, ownerName };
    });
  });

  function miniPercent(value: number): string {
    return `${((value / MINI_SIDE) * 100).toFixed(2)}%`;
  }

  const nodes = $derived<Node<MapNodeData>[]>(
    placed.map(({ card: person, box, place }) => ({
      id: person.noteId,
      type: 'map',
      position: topLeftOf(place, square, box),
      width: box.width,
      height: box.height,
      data: {
        kind: 'person' as const,
        name: person.text,
        colour: colourOfRole(person.attachedTo),
        ring: ringOf(place),
        own: person.owner === ownPeerId,
        movable: canEdit(person),
        nudge: (dx: number, dy: number) => nudge(person.noteId, dx, dy),
      },
      draggable: canEdit(person),
      connectable: canLink,
      selectable: false,
      deletable: false,
      zIndex: 1,
    })),
  );

  const edges = $derived.by((): Edge[] => {
    if (flow === null) return [];
    const { MarkerType } = flow;
    const drawn: Edge[] = links.map((link: LinkRow) => ({
      id: link.noteId,
      source: link.a,
      target: link.b,
      label: link.relation,
      class: `nm-link nm-${link.relation}${link.isNew ? ' nm-new' : ''}`,
      markerEnd: isArrowed(link.relation) ? { type: MarkerType.ArrowClosed } : undefined,
      selectable: false,
      deletable: false,
    }));
    const ghosts: Edge[] = triangles.map((triangle) => ({
      id: `closing:${triangle.a}:${triangle.b}`,
      source: triangle.a,
      target: triangle.b,
      class: 'nm-closing',
      selectable: false,
      deletable: false,
    }));
    return [...ghosts, ...drawn];
  });

  // A sitting change (step or round) drops what the last step held: optimistic places, pickers,
  // unsent drafts, watches and an open undo. The key is a primitive so view echoes that keep
  // the same sitting leave in-progress typing alone.
  const stepKey = $derived(`${view.stepId}\u0000${view.round}`);
  let shownStepKey: string | null = null;
  $effect(() => {
    const key = stepKey;
    const changed = shownStepKey !== null && shownStepKey !== key;
    shownStepKey = key;
    if (!changed) return;
    localPos.clear();
    connecting = null;
    choosing = null;
    editing = null;
    draft = '';
    roleDraft = '';
    personDraft = '';
    personRole = null;
    commitTo = null;
    commitDraft = '';
    introductionDraft = '';
    watching = [];
    commitTorn();
  });

  // A local place is kept until the room's echo of the same place arrives.
  $effect(() => {
    for (const card of people) {
      const at = localPos.get(card.noteId);
      if (at !== undefined && card.pos?.x === at.x && card.pos?.y === at.y) {
        localPos.delete(card.noteId);
      }
    }
  });

  // A watched command lands as a card of mine: its undo deletes that card.
  $effect(() => {
    for (const watch of watching) {
      const made = view.artifacts.find(
        (a) =>
          a.artifactId === watch.artifactId &&
          a.noteId !== undefined &&
          a.owner === ownPeerId &&
          !watch.before.has(a.noteId) &&
          watch.matches(a),
      );
      if (made === undefined || made.noteId === undefined) continue;
      const { artifactId } = watch;
      const noteId = made.noteId;
      watching = watching.filter((candidate) => candidate !== watch);
      undoStack?.push({
        label: watch.label,
        undo: () => actions.dispatch(build.deleteNote(artifactId, noteId)),
      });
    }
  });

  function watchNew(
    artifactId: string,
    label: string,
    matches: (artifact: Artifact) => boolean,
  ): void {
    const before = new Set(
      view.artifacts.flatMap((a) =>
        a.artifactId === artifactId && a.noteId !== undefined ? [a.noteId] : [],
      ),
    );
    watching = [...watching, { artifactId, label, before, matches }];
  }

  /** Moves a person to a place: the drag and the arrow keys both end here, and both can be undone. */
  function moveTo(id: string, place: Place): void {
    const before = placed.find((entry) => entry.card.noteId === id)?.place;
    localPos.set(id, place);
    actions.dispatch(build.moveNote(PEOPLE, id, place.x, place.y));
    if (before === undefined) return;
    undoStack?.push({
      label: `Undo: move "${nameOf(id)}"`,
      undo: () => {
        localPos.set(id, before);
        actions.dispatch(build.moveNote(PEOPLE, id, before.x, before.y));
      },
    });
  }

  function dropped(node: Node<MapNodeData>): void {
    const box = { width: node.width ?? 0, height: node.height ?? 0 };
    moveTo(node.id, placeOfTopLeft(node.position, square, box));
  }

  /** An arrow key on a card: the same move as a drag, read out for a screen reader. */
  function nudge(id: string, dx: number, dy: number): void {
    const from = placed.find((entry) => entry.card.noteId === id)?.place;
    if (from === undefined) return;
    const to = nudged(from, dx, dy);
    moveTo(id, to);
    announce = `${nameOf(id)} moved to the ${ringOf(to)} ring.`;
  }

  function connect(connection: Connection): void {
    if (!canLink || connection.source === connection.target) return;
    connecting = { from: connection.source, to: connection.target };
  }

  function relate(relation: string): void {
    if (connecting === null) return;
    const { from, to } = connecting;
    watchNew(
      LINKS,
      `Undo: link "${nameOf(from)} ${relation} ${nameOf(to)}"`,
      (a) => a.ends?.[0] === from && a.ends?.[1] === to && a.relation === relation,
    );
    actions.dispatch(build.link(LINKS, from, to, relation));
    connecting = null;
  }

  function pickTarget(from: string, to: string): void {
    choosing = null;
    if (to === '' || to === from) return;
    connecting = { from, to };
  }

  /** Tear an item off: it stays for the undo window, then it is deleted for real. */
  function tear(artifactId: string, noteId: string, label: string): void {
    commitTorn();
    torn = { artifactId, noteId };
    tornEntry = { label: `Undo: take "${label}" off the map`, undo: restore };
    undoStack?.push(tornEntry);
    tornTimer = setTimeout(commitTorn, UNDO_MS);
  }

  function forgetTornEntry(): void {
    if (tornEntry !== null) undoStack?.remove(tornEntry);
    tornEntry = null;
  }

  function commitTorn(): void {
    if (tornTimer !== undefined) clearTimeout(tornTimer);
    tornTimer = undefined;
    forgetTornEntry();
    if (torn !== null) actions.dispatch(build.deleteNote(torn.artifactId, torn.noteId));
    torn = null;
  }

  function restore(): void {
    if (tornTimer !== undefined) clearTimeout(tornTimer);
    tornTimer = undefined;
    forgetTornEntry();
    torn = null;
  }

  function saveEdit(card: BoardCard): void {
    const text = draft.trim();
    if (text !== '') {
      const previous = card.text;
      const role = card.attachedTo;
      actions.dispatch(build.editNote(PEOPLE, card.noteId, text, role));
      if (text !== previous) {
        undoStack?.push({
          label: `Undo: rename "${previous}"`,
          undo: () => actions.dispatch(build.editNote(PEOPLE, card.noteId, previous, role)),
        });
      }
    }
    editing = null;
  }

  function reRole(card: BoardCard, roleId: string): void {
    if (roleId === '') return;
    const previous = card.attachedTo;
    actions.dispatch(build.editNote(PEOPLE, card.noteId, card.text, roleId));
    if (previous === undefined) return;
    undoStack?.push({
      label: `Undo: role of "${card.text}"`,
      undo: () => actions.dispatch(build.editNote(PEOPLE, card.noteId, card.text, previous)),
    });
  }

  function addRole(event: SubmitEvent): void {
    event.preventDefault();
    const text = roleDraft.trim();
    if (text === '') return;
    watchNew(ROLES, `Undo: role "${text}"`, (a) => a.text === text);
    actions.saveNote(ROLES, text);
    roleDraft = '';
  }

  function addPerson(event: SubmitEvent): void {
    event.preventDefault();
    const text = personDraft.trim();
    if (text === '') return;
    watchNew(PEOPLE, `Undo: add "${text}"`, (a) => a.text === text);
    actions.saveNote(PEOPLE, text, chosenRole === '' ? undefined : chosenRole);
    personDraft = '';
  }

  function addCommitment(event: SubmitEvent, linkId: string): void {
    event.preventDefault();
    const text = commitDraft.trim();
    if (text === '') return;
    watchNew(COMMITMENTS, `Undo: commitment "${text}"`, (a) => a.text === text);
    actions.saveNote(COMMITMENTS, text, linkId);
    commitTo = null;
    commitDraft = '';
  }

  /** The room's agreed first introduction, recorded as a note of the room step's own board. */
  function addIntroduction(event: SubmitEvent): void {
    event.preventDefault();
    const text = introductionDraft.trim();
    if (text === '' || !declares(INTRODUCTIONS)) return;
    watchNew(INTRODUCTIONS, `Undo: introduction "${text}"`, (a) => a.text === text);
    actions.saveNote(INTRODUCTIONS, text);
    introductionDraft = '';
  }

  onMount(() => {
    let alive = true;
    void Promise.all([
      import('@xyflow/svelte'),
      import('./NetworkNode.svelte'),
      import('@xyflow/svelte/style.css'),
    ]).then(([lib, node]) => {
      if (!alive) return;
      flow = lib;
      nodeTypes = { map: node.default };
    });
    return () => {
      alive = false;
    };
  });

  onDestroy(commitTorn);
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

{#if planeBoard}
  <ValueChainMap {view} {ownPeerId} />
{:else}
  <section class="surface network-map" class:nm-room={sideBySide} data-testid="network-map">
    <h3 class="sr-only">Network map</h3>

    {#if sideBySide}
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

        <div class="nm-mini-grid">
          {#if miniMaps.length === 0}
            <p class="nm-mini-empty" data-testid="network-mini-empty">
              No maps yet. They appear here as people add people and links.
            </p>
          {/if}
          {#each miniMaps as map (map.owner)}
            <section class="nm-mini" data-testid="network-mini-map" data-owner={map.owner}>
              <h4 class="nm-mini-title">{map.ownerName}’s map</h4>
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
                  {@const place = map.spots.get(person.noteId) ?? { x: 0.5, y: 0.5 }}
                  {@const box = map.boxes.get(person.noteId) ?? chipBox(person.text)}
                  {@const topLeft = topLeftOf(place, map.square, box)}
                  <span
                    class="nm-mini-node"
                    data-testid="network-mini-node"
                    title={person.text}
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

        {#if declares(INTRODUCTIONS)}
          <section class="nm-introductions" data-testid="introductions">
            <h4 class="nm-mini-title">The first introduction</h4>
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
            <form class="nm-composer" onsubmit={addIntroduction}>
              <input
                class="input input-sm"
                data-testid="introduction-input"
                data-note-composer={INTRODUCTIONS}
                bind:value={introductionDraft}
                placeholder="Who will introduce whom, and by when?"
                aria-label="The first introduction"
              />
              <button type="submit" class="btn btn-sm btn-primary" data-testid="introduction-add">
                Add introduction
              </button>
            </form>
          </section>
        {/if}
      </section>
    {:else}
      <div class="nm-map">
        <div
          class="nm-flow"
          bind:clientWidth={width}
          bind:clientHeight={height}
          data-testid="network-flow"
        >
          {#if square.side > 0}
            <div
              class="nm-rings"
              aria-hidden="true"
              style:left="{square.left}px"
              style:top="{square.top}px"
              style:width="{square.side}px"
              style:height="{square.side}px"
            >
              {@render rings()}
              <span class="nm-ring-label nm-label-core">Core</span>
              <span class="nm-ring-label nm-label-immediate">Immediate</span>
              <span class="nm-ring-label nm-label-periphery">Periphery</span>
            </div>
          {/if}
          {#if flow !== null && nodeTypes !== null}
            {@const Canvas = flow.SvelteFlow}
            <Canvas
              {nodes}
              {edges}
              {nodeTypes}
              nodeExtent={[
                [0, 0],
                [width, height],
              ]}
              panOnDrag={false}
              zoomOnScroll={false}
              zoomOnPinch={false}
              zoomOnDoubleClick={false}
              elementsSelectable={false}
              deleteKey={null}
              nodesConnectable={canLink}
              proOptions={{ hideAttribution: true }}
              onconnect={connect}
              onnodedragstop={({ targetNode }) => {
                if (targetNode !== null) dropped(targetNode);
              }}
            />
          {/if}
          <p class="sr-only" role="status" data-testid="network-announce">{announce}</p>
        </div>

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

        {#if torn !== null}
          <p class="nm-undo" role="status" data-testid="note-undo">
            Taken off the map.
            <button
              type="button"
              class="btn btn-sm"
              data-testid="note-undo-button"
              onclick={restore}
            >
              Undo
            </button>
          </p>
        {/if}
      </div>

      <div class="nm-ledger">
        <ul class="nm-list nm-people" data-testid="people-list">
          {#each placed as { card } (card.noteId)}
            <li
              class="nm-row"
              data-testid="person-row"
              data-own={card.owner === ownPeerId}
              data-note={card.noteId}
              data-note-id={card.noteId}
            >
              {#if editing === card.noteId}
                <input
                  class="input input-sm"
                  data-testid="person-edit-input"
                  data-note-edit
                  bind:value={draft}
                  aria-label="Name"
                />
                <button
                  type="button"
                  class="btn btn-sm btn-primary"
                  data-testid="person-save"
                  onclick={() => saveEdit(card)}
                >
                  Save
                </button>
              {:else}
                <span class="nm-row-name" data-testid="person-name">{card.text}</span>
                {#if canEdit(card)}
                  <button
                    type="button"
                    class="btn btn-sm"
                    data-testid="person-edit"
                    onclick={() => {
                      editing = card.noteId;
                      draft = card.text;
                    }}
                  >
                    Rename
                  </button>
                  <select
                    class="select select-sm"
                    data-testid="person-role"
                    aria-label="Role"
                    value={card.attachedTo ?? ''}
                    onchange={(event) => reRole(card, event.currentTarget.value)}
                  >
                    {#each roleCards as role (role.noteId)}
                      <option value={role.noteId}>{role.text}</option>
                    {/each}
                  </select>
                  {#if canLink}
                    <button
                      type="button"
                      class="btn btn-sm"
                      data-testid="person-link"
                      aria-expanded={choosing === card.noteId}
                      onclick={() => (choosing = choosing === card.noteId ? null : card.noteId)}
                    >
                      Link to…
                    </button>
                  {/if}
                  <button
                    type="button"
                    class="btn btn-sm"
                    data-testid="person-tear"
                    onclick={() => tear(PEOPLE, card.noteId, card.text)}
                  >
                    Take off the map
                  </button>
                {/if}
              {/if}
              {#if choosing === card.noteId}
                <select
                  class="select select-sm"
                  data-testid="link-target"
                  aria-label="Link {card.text} to"
                  onchange={(event) => pickTarget(card.noteId, event.currentTarget.value)}
                >
                  <option value="">Choose a person</option>
                  {#each placed.filter((entry) => entry.card.noteId !== card.noteId) as entry (entry.card.noteId)}
                    <option value={entry.card.noteId}>{entry.card.text}</option>
                  {/each}
                </select>
              {/if}
            </li>
          {/each}
        </ul>

        {#if links.length > 0}
          <ul class="nm-list nm-links" data-testid="link-list">
            {#each links as link (link.noteId)}
              <li
                class="nm-row nm-link-row"
                data-testid="link-row"
                data-note={link.noteId}
                data-note-id={link.noteId}
                data-relation={link.relation}
                data-new={link.isNew}
              >
                <span class="nm-row-name">{nameOf(link.a)} {link.relation} {nameOf(link.b)}</span>
                {#if link.mine && writable}
                  <button
                    type="button"
                    class="btn btn-sm"
                    data-testid="link-remove"
                    onclick={() =>
                      tear(
                        LINKS,
                        link.noteId,
                        `${nameOf(link.a)} ${link.relation} ${nameOf(link.b)}`,
                      )}
                  >
                    Remove
                  </button>
                {/if}
                {#if commitmentsOn(link.noteId).length > 0}
                  <ul class="nm-commitments">
                    {#each commitmentsOn(link.noteId) as commitment (commitment.noteId)}
                      <li data-testid="commitment-text">{commitment.text}</li>
                    {/each}
                  </ul>
                {:else if writable && declares(COMMITMENTS)}
                  {#if commitTo === link.noteId}
                    <form
                      class="nm-composer"
                      onsubmit={(event) => addCommitment(event, link.noteId)}
                    >
                      <input
                        class="input input-sm"
                        data-testid="commit-input"
                        data-note-composer={COMMITMENTS}
                        bind:value={commitDraft}
                        placeholder="What will you do to make the introduction?"
                        aria-label="Commitment"
                      />
                      <button type="submit" class="btn btn-sm" data-testid="commit-add">
                        Commit
                      </button>
                    </form>
                  {:else}
                    <button
                      type="button"
                      class="btn btn-sm"
                      data-testid="commit-open"
                      onclick={() => (commitTo = link.noteId)}
                    >
                      Write a commitment
                    </button>
                  {/if}
                {/if}
              </li>
            {/each}
          </ul>
        {/if}

        {#if triangles.length > 0}
          <ul class="nm-list nm-closing-list" data-testid="closing-list">
            {#each triangles as triangle (`${triangle.a}:${triangle.b}`)}
              <li class="nm-row" data-testid="closing-hint">
                <span class="nm-row-name">
                  Introduce {nameOf(triangle.a)} and {nameOf(triangle.b)}: both are linked to
                  {nameOf(triangle.via)}.
                </span>
                {#if canLink}
                  <button
                    type="button"
                    class="btn btn-sm"
                    data-testid="closing-introduce"
                    onclick={() => (connecting = { from: triangle.a, to: triangle.b })}
                  >
                    Introduce
                  </button>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}

        {#if connecting !== null}
          <div
            class="nm-picker"
            role="group"
            aria-label="How they are linked"
            data-testid="link-picker"
          >
            <p>{nameOf(connecting.from)} and {nameOf(connecting.to)}:</p>
            {#each linkRelations as relation (relation)}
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
              class="btn btn-sm"
              data-testid="link-cancel"
              onclick={() => (connecting = null)}
            >
              Cancel
            </button>
          </div>
        {/if}
      </div>

      {#if writable && (declares(ROLES) || declares(PEOPLE))}
        <!-- One dock: a board-composer, so it stays pinned at the board's lower edge on a phone. -->
        <div class="board-composer nm-dock">
          {#if declares(ROLES)}
            <form class="nm-composer" onsubmit={addRole}>
              <input
                class="input input-sm"
                data-testid="role-input"
                data-note-composer={ROLES}
                bind:value={roleDraft}
                placeholder="A role in your network"
                aria-label="A role in your network"
              />
              <button type="submit" class="btn btn-sm" data-testid="role-add">Add role</button>
            </form>
          {/if}

          {#if declares(PEOPLE)}
            <form class="nm-composer" onsubmit={addPerson}>
              <input
                class="input input-sm"
                data-testid="person-input"
                data-note-composer={PEOPLE}
                bind:value={personDraft}
                placeholder="A person"
                aria-label="A person"
              />
              <select
                class="select select-sm"
                data-testid="person-role-new"
                aria-label="Role"
                value={chosenRole}
                onchange={(event) => (personRole = event.currentTarget.value)}
              >
                {#each roleCards as role (role.noteId)}
                  <option value={role.noteId}>{role.text}</option>
                {/each}
              </select>
              <button type="submit" class="btn btn-sm btn-primary" data-testid="person-add">
                Add person
              </button>
            </form>
          {/if}
        </div>
      {/if}
    {/if}
  </section>
{/if}
