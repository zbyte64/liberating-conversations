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
  import { onDestroy, onMount } from 'svelte';
  import { MediaQuery, SvelteMap } from 'svelte/reactivity';

  import type { BoardCard } from './board';
  import { flowPosition, NOTE_COLORS } from './board';
  import { asPlacedCard, type SurfaceProps } from './props';
  import {
    CARD_SIZE,
    closingTriangles,
    DOT_SIZE,
    isArrowed,
    isNewLink,
    MAP_SIZE,
    type Link,
    type MapNodeData,
    type Place,
    placeOfTopLeft,
    relationsBetween,
    ringOf,
    topLeftOf,
  } from './network';

  type FlowModule = typeof FlowLib;

  let { view, ownPeerId, onSaveNote, onEditNote, onMoveNote, onDeleteNote, onLink }: SurfaceProps =
    $props();

  const PEOPLE = 'people';
  const ROLES = 'roles';
  const LINKS = 'links';
  const COMMITMENTS = 'commitments';
  const UNDO_MS = 5000;
  const NEUTRAL = '#ece8df';

  const narrow = new MediaQuery('(max-width: 40rem)');

  let flow = $state<FlowModule | null>(null);
  let nodeTypes = $state<NodeTypes | null>(null);
  let width = $state(0);

  /** The group the room step's switcher shows; falls back to mine. */
  let viewedGroup = $state<string | null>(null);
  /** Optimistic places of people I just moved, until the room's echo carries the same place. */
  const localPos = new SvelteMap<string, Place>();
  /** An item torn off locally; it is deleted for real after the undo window. */
  let torn = $state<{ artifactId: string; noteId: string } | null>(null);
  let tornTimer: ReturnType<typeof setTimeout> | undefined;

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

  const steps = $derived(view.structureSteps.map((step) => step.id));
  const declares = (artifactId: string): boolean =>
    view.surface?.artifacts?.includes(artifactId) ?? false;
  /** Editing is for the step's own group; the room step is read-only. */
  const writable = $derived(view.visibility !== 'all');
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
  const roleIndex = $derived(new Map(roleCards.map((role, index) => [role.noteId, index])));
  const colourOfRole = (roleId: string | undefined): string => {
    const index = roleId === undefined ? undefined : roleIndex.get(roleId);
    return index === undefined ? NEUTRAL : (NOTE_COLORS[index % NOTE_COLORS.length] ?? NEUTRAL);
  };

  const canEdit = (card: BoardCard): boolean => writable && card.owner === ownPeerId;

  const people = $derived(
    cards(PEOPLE).filter((card) => members.includes(card.owner) && card.noteId !== torn?.noteId),
  );
  const personById = $derived(new Map(people.map((card) => [card.noteId, card])));
  const nameOf = (noteId: string): string => personById.get(noteId)?.text ?? '';
  const placed = $derived(
    people.map((card, index) => ({
      card,
      place: localPos.get(card.noteId) ?? card.pos ?? flowPosition(index),
    })),
  );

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
      const row: Link & { noteId: string; mine: boolean; isNew: boolean } = {
        a,
        b,
        relation: artifact.relation,
        noteId: artifact.noteId,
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
  const taken = $derived(
    connecting === null
      ? new Set<string>()
      : relationsBetween(links, connecting.from, connecting.to),
  );

  const compact = $derived(narrow.current);
  const size = $derived(compact ? DOT_SIZE : CARD_SIZE);

  const RINGS_NODE: Node<MapNodeData> = {
    id: 'network-rings',
    type: 'map',
    position: { x: 0, y: 0 },
    width: MAP_SIZE,
    height: MAP_SIZE,
    data: { kind: 'rings' },
    draggable: false,
    connectable: false,
    selectable: false,
    deletable: false,
    zIndex: 0,
  };

  const nodes = $derived<Node<MapNodeData>[]>([
    RINGS_NODE,
    ...placed.map(({ card, place }) => ({
      id: card.noteId,
      type: 'map',
      position: topLeftOf(place, size),
      width: size,
      height: size,
      data: {
        kind: 'person' as const,
        name: card.text,
        colour: colourOfRole(card.attachedTo),
        ring: ringOf(place),
        compact,
        own: card.owner === ownPeerId,
      },
      draggable: canEdit(card),
      connectable: canLink,
      selectable: false,
      deletable: false,
      zIndex: 1,
    })),
  ]);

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

  // Step changes drop what the last step held: optimistic places, pickers and an open undo.
  let shownStep: string | null = null;
  $effect(() => {
    const step = view.stepId;
    const changed = shownStep !== null && shownStep !== step;
    shownStep = step;
    if (!changed) return;
    localPos.clear();
    connecting = null;
    choosing = null;
    editing = null;
    commitTo = null;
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

  function dropped(node: Node<MapNodeData>): void {
    if (node.data.kind !== 'person') return;
    const place = placeOfTopLeft(node.position, node.width ?? size);
    localPos.set(node.id, place);
    onMoveNote(PEOPLE, node.id, place.x, place.y);
  }

  function connect(connection: Connection): void {
    if (!canLink || connection.source === connection.target) return;
    connecting = { from: connection.source, to: connection.target };
  }

  function relate(relation: string): void {
    if (connecting === null) return;
    onLink(LINKS, connecting.from, connecting.to, relation);
    connecting = null;
  }

  function pickTarget(from: string, to: string): void {
    choosing = null;
    if (to === '' || to === from) return;
    connecting = { from, to };
  }

  function tear(artifactId: string, noteId: string): void {
    commitTorn();
    torn = { artifactId, noteId };
    tornTimer = setTimeout(commitTorn, UNDO_MS);
  }

  function commitTorn(): void {
    if (tornTimer !== undefined) clearTimeout(tornTimer);
    tornTimer = undefined;
    if (torn !== null) onDeleteNote(torn.artifactId, torn.noteId);
    torn = null;
  }

  function undo(): void {
    if (tornTimer !== undefined) clearTimeout(tornTimer);
    tornTimer = undefined;
    torn = null;
  }

  function saveEdit(card: BoardCard): void {
    const text = draft.trim();
    if (text !== '') onEditNote(PEOPLE, card.noteId, text, card.attachedTo);
    editing = null;
  }

  function reRole(card: BoardCard, roleId: string): void {
    if (roleId !== '') onEditNote(PEOPLE, card.noteId, card.text, roleId);
  }

  function addRole(event: SubmitEvent): void {
    event.preventDefault();
    const text = roleDraft.trim();
    if (text === '') return;
    onSaveNote(ROLES, text);
    roleDraft = '';
  }

  function addPerson(event: SubmitEvent): void {
    event.preventDefault();
    const text = personDraft.trim();
    if (text === '') return;
    onSaveNote(PEOPLE, text, chosenRole === '' ? undefined : chosenRole);
    personDraft = '';
  }

  function addCommitment(event: SubmitEvent, linkId: string): void {
    event.preventDefault();
    const text = commitDraft.trim();
    if (text === '') return;
    onSaveNote(COMMITMENTS, text, linkId);
    commitTo = null;
    commitDraft = '';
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

<svelte:window
  onkeydown={(event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && torn !== null) {
      event.preventDefault();
      undo();
    }
  }}
/>

<section class="surface network-map" data-testid="network-map">
  <h3 class="sr-only">Network map</h3>

  {#if view.visibility === 'all' && view.groups.length > 1}
    <div class="nm-groups" role="group" aria-label="Groups" data-testid="group-switch">
      {#each view.groups as group (group.id)}
        <button
          type="button"
          data-testid="group-tab"
          aria-pressed={group.id === activeGroup?.id}
          onclick={() => (viewedGroup = group.id)}
        >
          {group.names.join(', ')}
        </button>
      {/each}
    </div>
  {/if}

  <div class="nm-flow" bind:clientWidth={width} data-testid="network-flow">
    {#if flow !== null && nodeTypes !== null}
      {@const Canvas = flow.SvelteFlow}
      {#key Math.round(width / 40)}
        <Canvas
          {nodes}
          {edges}
          {nodeTypes}
          fitView
          fitViewOptions={{ padding: 0 }}
          minZoom={0.1}
          maxZoom={2}
          nodeExtent={[
            [0, 0],
            [MAP_SIZE, MAP_SIZE],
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
      {/key}
    {/if}
  </div>

  {#if roleCards.length > 0}
    <ul class="nm-legend" data-testid="role-legend">
      {#each roleCards as role, index (role.noteId)}
        <li data-testid="role-legend-item" style:--swatch={NOTE_COLORS[index % NOTE_COLORS.length]}>
          {role.text}
        </li>
      {/each}
    </ul>
  {/if}

  {#if writable && declares(ROLES)}
    <form class="nm-composer" onsubmit={addRole}>
      <input
        data-testid="role-input"
        bind:value={roleDraft}
        placeholder="A role in your network"
        aria-label="A role in your network"
      />
      <button type="submit" data-testid="role-add">Add role</button>
    </form>
  {/if}

  <ul class="nm-people" data-testid="people-list">
    {#each placed as { card } (card.noteId)}
      <li class="nm-person" data-testid="person-row" data-own={card.owner === ownPeerId}>
        {#if editing === card.noteId}
          <input data-testid="person-edit-input" bind:value={draft} aria-label="Name" />
          <button type="button" data-testid="person-save" onclick={() => saveEdit(card)}>
            Save
          </button>
        {:else}
          <span class="nm-row-name" data-testid="person-name">{card.text}</span>
          {#if canEdit(card)}
            <button
              type="button"
              data-testid="person-edit"
              onclick={() => {
                editing = card.noteId;
                draft = card.text;
              }}
            >
              Rename
            </button>
            <select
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
                data-testid="person-link"
                aria-expanded={choosing === card.noteId}
                onclick={() => (choosing = choosing === card.noteId ? null : card.noteId)}
              >
                Link to…
              </button>
            {/if}
            <button
              type="button"
              data-testid="person-tear"
              onclick={() => tear(PEOPLE, card.noteId)}
            >
              Tear off
            </button>
          {/if}
        {/if}
        {#if choosing === card.noteId}
          <select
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

  {#if writable && declares(PEOPLE)}
    <form class="nm-composer" onsubmit={addPerson}>
      <input
        data-testid="person-input"
        bind:value={personDraft}
        placeholder="A person"
        aria-label="A person"
      />
      <select
        data-testid="person-role-new"
        aria-label="Role"
        value={chosenRole}
        onchange={(event) => (personRole = event.currentTarget.value)}
      >
        {#each roleCards as role (role.noteId)}
          <option value={role.noteId}>{role.text}</option>
        {/each}
      </select>
      <button type="submit" data-testid="person-add">Add person</button>
    </form>
  {/if}

  {#if links.length > 0}
    <ul class="nm-links" data-testid="link-list">
      {#each links as link (link.noteId)}
        <li
          class="nm-link-row"
          data-testid="link-row"
          data-relation={link.relation}
          data-new={link.isNew}
        >
          <span>{nameOf(link.a)} {link.relation} {nameOf(link.b)}</span>
          {#if link.mine && writable}
            <button
              type="button"
              data-testid="link-remove"
              onclick={() => tear(LINKS, link.noteId)}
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
          {:else if link.isNew && writable && declares(COMMITMENTS)}
            {#if commitTo === link.noteId}
              <form class="nm-composer" onsubmit={(event) => addCommitment(event, link.noteId)}>
                <input
                  data-testid="commit-input"
                  bind:value={commitDraft}
                  placeholder="What will you do for them?"
                  aria-label="Commitment"
                />
                <button type="submit" data-testid="commit-add">Commit</button>
              </form>
            {:else}
              <button
                type="button"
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
    <ul class="nm-closing-list" data-testid="closing-list">
      {#each triangles as triangle (`${triangle.a}:${triangle.b}`)}
        <li data-testid="closing-hint">
          Introduce {nameOf(triangle.a)} and {nameOf(triangle.b)}: both are linked to
          {nameOf(triangle.via)}.
          {#if canLink}
            <button
              type="button"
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
    <div class="nm-picker" role="group" aria-label="How they are linked" data-testid="link-picker">
      <p>{nameOf(connecting.from)} and {nameOf(connecting.to)}:</p>
      {#each linkRelations as relation (relation)}
        <button
          type="button"
          data-testid="link-pick-{relation}"
          disabled={taken.has(relation)}
          onclick={() => relate(relation)}
        >
          {relation}
        </button>
      {/each}
      <button type="button" data-testid="link-cancel" onclick={() => (connecting = null)}>
        Cancel
      </button>
    </div>
  {/if}

  {#if torn !== null}
    <p class="undo-toast" role="status" data-testid="note-undo">
      Torn off. <button type="button" data-testid="note-undo-button" onclick={undo}>Undo</button>
    </p>
  {/if}
</section>
