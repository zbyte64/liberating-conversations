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
  import { asPlacedCard, type SurfaceProps } from './props';
  import { setNudgeContext } from './network-nudge';
  import NetworkLedger from './NetworkLedger.svelte';
  import NetworkSideBySide from './NetworkSideBySide.svelte';
  import ValueChainMap from './ValueChainMap.svelte';
  import {
    clearRelationLabels,
    closingTriangles,
    COMMITMENTS_ARTIFACT as COMMITMENTS,
    INTRODUCTIONS_ARTIFACT as INTRODUCTIONS,
    isArrowed,
    isNewLink,
    LINKS_ARTIFACT as LINKS,
    liveLinks,
    type Link,
    type MapNodeData,
    miniMaps as buildMiniMaps,
    nudged,
    PEOPLE_ARTIFACT as PEOPLE,
    type Place,
    placeChips,
    placeOfTopLeft,
    relationsBetween,
    rectAt,
    RING_RADIUS,
    ringLabelRects,
    ringOf,
    ROLES_ARTIFACT as ROLES,
    squareFloor,
    squareIn,
    tipSide,
    topLeftOf,
  } from './network';
  import { getUndoContext } from '#lib/ui/undo.svelte';
  import { createAnnouncer } from './interaction/announce.svelte';
  import { createTearWindow } from './interaction/tear.svelte';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  type FlowModule = typeof FlowLib;
  type Artifact = FlowView['artifacts'][number];

  let { view, ownPeerId }: SurfaceProps = $props();

  const undoStack = getUndoContext();

  const NEUTRAL = 'var(--color-base-200)';
  /** Half a handle's width (the library's 6px dot): where a line leaves a chip. */
  const HANDLE_REACH = 3;
  /** The strip under the rings' square kept for Svelte Flow's credit (its attribution). */
  const ATTRIBUTION_STRIP = 24;

  let flow = $state<FlowModule | null>(null);
  let nodeTypes = $state<NodeTypes | null>(null);
  let width = $state(0);
  let height = $state(0);
  /** What a keyboard move just did, read out to a screen reader. */
  const announcer = createAnnouncer();

  /** The group the room step's switcher shows; falls back to mine. */
  let viewedGroup = $state<string | null>(null);
  /** Optimistic places of people I just moved, until the room's echo carries the same place. */
  const localPos = new SvelteMap<string, Place>();
  /** An item torn off locally; it is deleted for real after the undo window. */
  const tearWindow = createTearWindow<{
    readonly artifactId: string;
    readonly noteId: string;
    readonly label: string;
  }>({
    undo: undoStack,
    ms: 5_000,
    label: (item) => `Undo: take "${item.label}" off the map`,
    commit: (item) => actions.dispatch(build.deleteNote(item.artifactId, item.noteId)),
    restore: () => undefined,
  });
  function tear(artifactId: string, noteId: string, label: string): void {
    tearWindow.tear({ artifactId, noteId, label });
  }

  /** A command whose new card's id only comes back by echo; its undo deletes that card. */
  interface Watch {
    readonly artifactId: string;
    readonly label: string;
    readonly before: ReadonlySet<string>;
    readonly matches: (artifact: Artifact) => boolean;
  }
  let watching = $state<Watch[]>([]);

  /** A pair waiting for its relation (from a handle drag, a target choice or an introduction). */
  let connecting = $state<{ from: string; to: string } | null>(null);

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
  const roleInk = $derived(
    new Map(roleCards.map((role) => [role.noteId, inkOfCard(role, view.roster)])),
  );
  const colourOfRole = (roleId: string | undefined): string =>
    roleId === undefined ? NEUTRAL : (roleInk.get(roleId) ?? NEUTRAL);

  const canEdit = (card: BoardCard): boolean => writable && card.owner === ownPeerId;

  const allPeople = $derived(
    cards(PEOPLE).filter((card) => card.noteId !== tearWindow.torn?.noteId),
  );
  const people = $derived(
    sideBySide ? allPeople : allPeople.filter((card) => members.includes(card.owner)),
  );
  const personById = $derived(new Map(people.map((card) => [card.noteId, card])));
  const nameOf = (noteId: string): string => personById.get(noteId)?.text ?? '';
  const square = $derived(squareIn(width, Math.max(0, height - ATTRIBUTION_STRIP)));
  /**
   * Every person's place and chip. A person with a place keeps it unless another chip or a label is
   * in the way; a person with no place yet goes on the step's band (see `placeChips`).
   */
  const placed = $derived(placeChips(people, localPos, view.stepId, square));

  const linkRelations = $derived(
    view.artifacts.find((a) => a.artifactId === LINKS)?.relations ?? [],
  );
  const canLink = $derived(writable && declares(LINKS) && linkRelations.length > 0);

  const rawLinks = $derived(
    view.artifacts.flatMap((artifact) => {
      if (
        artifact.artifactId !== LINKS ||
        artifact.noteId === undefined ||
        artifact.ends === undefined ||
        artifact.relation === undefined ||
        artifact.noteId === tearWindow.torn?.noteId
      ) {
        return [];
      }
      const [a, b] = artifact.ends;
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
  /** A link whose end was torn off or is not a live person on this map is skipped (ADR 0074 §2). */
  const links = $derived(
    liveLinks(rawLinks, (link) => [link.a, link.b], new Set(personById.keys())),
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
  const miniMaps = $derived(
    buildMiniMaps({
      people,
      groups: view.groups.map((group) => ({ members: group.members })),
      links,
      mapOwners,
      localPos,
      stepId: view.stepId,
      roster: view.roster,
    }),
  );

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
        tip: tipSide(place),
        colour: colourOfRole(person.attachedTo),
        ring: ringOf(place),
        own: person.owner === ownPeerId,
        movable: canEdit(person),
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
    const { MarkerType, getBezierPath, Position } = flow;
    const chipRects = new Map(
      placed.map(({ card, box, place }) => [
        card.noteId,
        rectAt(topLeftOf(place, square, box), box),
      ]),
    );
    // A line runs from the source chip's right handle to the target chip's left one; its
    // relation word sits at the curve's middle, printed only where it is clear.
    const labelled = clearRelationLabels(links, chipRects, ringLabelRects(square), (from, to) => {
      const [, x, y] = getBezierPath({
        sourceX: from.x + from.width + HANDLE_REACH,
        sourceY: from.y + from.height / 2,
        sourcePosition: Position.Right,
        targetX: to.x - HANDLE_REACH,
        targetY: to.y + to.height / 2,
        targetPosition: Position.Left,
      });
      return { x, y };
    });
    const drawn: Edge[] = links.map((link: LinkRow) => ({
      id: link.noteId,
      source: link.a,
      target: link.b,
      label: labelled.has(link.noteId) ? link.relation : undefined,
      ariaLabel: `${nameOf(link.a)} ${link.relation} ${nameOf(link.b)}`,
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
    watching = [];
    tearWindow.flush();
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
    announcer.say(`${nameOf(id)} moved to the ${ringOf(to)} ring.`);
  }
  setNudgeContext(nudge);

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
    if (to === '' || to === from) return;
    connecting = { from, to };
  }

  function introduce(from: string, to: string): void {
    connecting = { from, to };
  }

  function rename(card: BoardCard, text: string): void {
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

  function addRole(text: string): void {
    watchNew(ROLES, `Undo: role "${text}"`, (a) => a.text === text);
    actions.saveNote(ROLES, text);
  }

  function addPerson(text: string, roleId: string): void {
    watchNew(PEOPLE, `Undo: add "${text}"`, (a) => a.text === text);
    actions.saveNote(PEOPLE, text, roleId === '' ? undefined : roleId);
  }

  function addCommitment(linkId: string, text: string): void {
    watchNew(COMMITMENTS, `Undo: commitment "${text}"`, (a) => a.text === text);
    actions.saveNote(COMMITMENTS, text, linkId);
  }

  /** The room's agreed first introduction, recorded as a note of the room step's own board. */
  function addIntroduction(text: string): void {
    if (!declares(INTRODUCTIONS)) return;
    watchNew(INTRODUCTIONS, `Undo: introduction "${text}"`, (a) => a.text === text);
    actions.saveNote(INTRODUCTIONS, text);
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

  onDestroy(() => tearWindow.flush());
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
    <h2 class="sr-only">Network map</h2>

    {#if sideBySide}
      <NetworkSideBySide
        {view}
        {roleCards}
        {miniMaps}
        {introductions}
        {stepKey}
        {colourOfRole}
        {nameOf}
        {commitmentsOn}
        onAddIntroduction={addIntroduction}
      />
    {:else}
      <div class="nm-map">
        <div
          class="nm-flow"
          style:--nm-floor="{squareFloor(people.length) + ATTRIBUTION_STRIP}px"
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
              deleteKey={[]}
              nodesConnectable={canLink}
              onconnect={connect}
              onnodedragstop={({ targetNode }) => {
                if (targetNode !== null) dropped(targetNode);
              }}
            />
          {/if}
          <p class="sr-only" role="status" data-testid="network-announce">
            {announcer.message}
          </p>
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

        {#if tearWindow.torn !== null}
          <p class="nm-undo" role="status" data-testid="note-undo">
            Taken off the map.
            <button
              type="button"
              class="btn btn-sm"
              data-testid="note-undo-button"
              onclick={() => tearWindow.undo()}
            >
              Undo
            </button>
          </p>
        {/if}
      </div>

      <NetworkLedger
        {stepKey}
        {ownPeerId}
        {placed}
        {links}
        {triangles}
        {roleCards}
        {linkRelations}
        {writable}
        {canLink}
        {canEdit}
        {declares}
        {nameOf}
        {commitmentsOn}
        {connecting}
        {taken}
        onRename={rename}
        onReRole={reRole}
        onTear={tear}
        onPickTarget={pickTarget}
        onIntroduce={introduce}
        onRelate={relate}
        onCancelConnect={() => (connecting = null)}
        onAddRole={addRole}
        onAddPerson={addPerson}
        onAddCommitment={addCommitment}
      />
    {/if}
  </section>
{/if}
