<script lang="ts">
  // The network map's ledger: the people list (rename, role, link, take off), the links list
  // (remove, commitments), the closing triangles to introduce, the relation picker for a pair
  // waiting to be linked, and the dock that adds a role or a person. The map owns the shared
  // view and undo watchers; this list owns the open editor, picker and drafts beside it.
  import { untrack } from 'svelte';

  import type { BoardCard } from './board';
  import {
    COMMITMENTS_ARTIFACT as COMMITMENTS,
    LINKS_ARTIFACT as LINKS,
    PEOPLE_ARTIFACT as PEOPLE,
    ROLES_ARTIFACT as ROLES,
    type Triangle,
  } from './network';

  interface LedgerLink {
    readonly a: string;
    readonly b: string;
    readonly relation: string;
    readonly noteId: string;
    readonly owner: string;
    readonly mine: boolean;
    readonly isNew: boolean;
  }

  interface Props {
    readonly stepKey: string;
    readonly ownPeerId: string;
    readonly placed: readonly { readonly card: BoardCard }[];
    readonly links: readonly LedgerLink[];
    readonly triangles: readonly Triangle[];
    readonly roleCards: readonly BoardCard[];
    readonly linkRelations: readonly string[];
    readonly writable: boolean;
    readonly canLink: boolean;
    readonly canEdit: (card: BoardCard) => boolean;
    readonly declares: (artifactId: string) => boolean;
    readonly nameOf: (noteId: string) => string;
    readonly commitmentsOn: (linkId: string) => readonly BoardCard[];
    readonly connecting: { readonly from: string; readonly to: string } | null;
    readonly taken: ReadonlySet<string>;
    readonly onRename: (card: BoardCard, text: string) => void;
    readonly onReRole: (card: BoardCard, roleId: string) => void;
    readonly onTear: (artifactId: string, noteId: string, label: string) => void;
    readonly onPickTarget: (from: string, to: string) => void;
    readonly onIntroduce: (from: string, to: string) => void;
    readonly onRelate: (relation: string) => void;
    readonly onCancelConnect: () => void;
    readonly onAddRole: (text: string) => void;
    readonly onAddPerson: (text: string, roleId: string) => void;
    readonly onAddCommitment: (linkId: string, text: string) => void;
  }

  let {
    stepKey,
    ownPeerId,
    placed,
    links,
    triangles,
    roleCards,
    linkRelations,
    writable,
    canLink,
    canEdit,
    declares,
    nameOf,
    commitmentsOn,
    connecting,
    taken,
    onRename,
    onReRole,
    onTear,
    onPickTarget,
    onIntroduce,
    onRelate,
    onCancelConnect,
    onAddRole,
    onAddPerson,
    onAddCommitment,
  }: Props = $props();

  let editing = $state<string | null>(null);
  let draft = $state('');
  let choosing = $state<string | null>(null);
  let commitTo = $state<string | null>(null);
  let commitDraft = $state('');
  let roleDraft = $state('');
  let personDraft = $state('');
  let personRole = $state<string | null>(null);
  const chosenRole = $derived(personRole ?? roleCards[0]?.noteId ?? '');

  let previousStep = untrack(() => stepKey);
  $effect(() => {
    if (stepKey === previousStep) return;
    previousStep = stepKey;
    editing = null;
    draft = '';
    choosing = null;
    commitTo = null;
    commitDraft = '';
    roleDraft = '';
    personDraft = '';
    personRole = null;
  });

  function saveEdit(card: BoardCard): void {
    const text = draft.trim();
    if (text !== '') onRename(card, text);
    editing = null;
  }

  function pickTarget(from: string, to: string): void {
    choosing = null;
    if (to === '' || to === from) return;
    onPickTarget(from, to);
  }

  function addRole(event: SubmitEvent): void {
    event.preventDefault();
    const text = roleDraft.trim();
    if (text === '') return;
    onAddRole(text);
    roleDraft = '';
  }

  function addPerson(event: SubmitEvent): void {
    event.preventDefault();
    const text = personDraft.trim();
    if (text === '') return;
    onAddPerson(text, chosenRole);
    personDraft = '';
  }

  function addCommitment(event: SubmitEvent, linkId: string): void {
    event.preventDefault();
    const text = commitDraft.trim();
    if (text === '') return;
    onAddCommitment(linkId, text);
    commitTo = null;
    commitDraft = '';
  }
</script>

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
              onchange={(event) => onReRole(card, event.currentTarget.value)}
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
              data-testid="person-remove"
              onclick={() => onTear(PEOPLE, card.noteId, card.text)}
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
                onTear(LINKS, link.noteId, `${nameOf(link.a)} ${link.relation} ${nameOf(link.b)}`)}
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
              <form class="nm-composer" onsubmit={(event) => addCommitment(event, link.noteId)}>
                <input
                  class="input input-sm"
                  data-testid="commit-input"
                  data-note-composer={COMMITMENTS}
                  bind:value={commitDraft}
                  placeholder="What will you do to make the introduction?"
                  aria-label="Commitment"
                />
                <button type="submit" class="btn btn-sm" data-testid="commit-add">Commit</button>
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
              onclick={() => onIntroduce(triangle.a, triangle.b)}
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
          class="btn btn-sm"
          data-testid="link-pick-{relation}"
          disabled={taken.has(relation)}
          onclick={() => onRelate(relation)}
        >
          {relation}
        </button>
      {/each}
      <button type="button" class="btn btn-sm" data-testid="link-cancel" onclick={onCancelConnect}>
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
          data-participate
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
          data-participate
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
