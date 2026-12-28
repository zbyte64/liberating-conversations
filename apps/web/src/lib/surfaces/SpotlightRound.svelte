<script lang="ts">
  // A Wise Crowds round's stage: pick (the client chooses consultants), share, consult and
  // takeaways (the pads follow the step) and satellites (observers share in small groups).
  // The client picker and chair table are shared by each stage; my sent picks stay optimistic
  // until the room's echo arrives.
  import type { FlowView } from '@libcon/agent-peer';
  import { fly } from 'svelte/transition';

  import { getUndoContext } from '#lib/ui/undo.svelte';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';
  import type { BoardCard } from './board';
  import { reducedMotion } from './motion';
  import NoteBoard from './NoteBoard.svelte';
  import type { StageStep } from './spotlight';
  import SpotlightClientPicker from './SpotlightClientPicker.svelte';
  import SpotlightPad from './SpotlightPad.svelte';
  import SpotlightTable from './SpotlightTable.svelte';

  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly stage: StageStep;
    readonly client: string | undefined;
    readonly consultants: readonly string[];
    readonly nameOf: (peer: string) => string;
    readonly observers: readonly string[];
    readonly amClient: boolean;
    readonly facilitating: boolean;
    readonly clientCandidates: readonly BoardCard[];
    readonly clientChallenge: BoardCard | undefined;
    readonly advice: readonly BoardCard[];
    readonly takeaways: readonly BoardCard[];
    readonly myObservations: readonly BoardCard[];
    readonly observations: readonly BoardCard[];
  }

  let {
    view,
    ownPeerId,
    stage,
    client,
    consultants,
    nameOf,
    observers,
    amClient,
    facilitating,
    clientCandidates,
    clientChallenge,
    advice,
    takeaways,
    myObservations,
    observations,
  }: Props = $props();

  const actions = useRoomActions();
  const undo = getUndoContext();

  const invitable = $derived(
    view.roster.filter((entry) => !entry.agent && entry.peer !== client).map((entry) => entry.peer),
  );

  // The last list this client sent, until the room echoes it back: a second tap builds on the
  // first one, not on the stale echo, so a quick run of picks keeps every pick.
  let sent = $state<readonly string[] | null>(null);
  const chosen = $derived(sent ?? consultants);
  $effect(() => {
    if (
      sent !== null &&
      sent.length === consultants.length &&
      sent.every((peer) => consultants.includes(peer))
    ) {
      sent = null;
    }
  });

  function invite(peer: string): void {
    const before = chosen;
    const next = before.includes(peer)
      ? before.filter((candidate) => candidate !== peer)
      : [...before, peer];
    if (next.length === 0 || next.length > 3) return;
    sent = next;
    const round = stage.round;
    actions.dispatch(build.spotlight(round, { consultants: next }));
    if (before.length > 0) {
      undo?.push({
        label: `Undo: consultant ${nameOf(peer)}`,
        undo: () => actions.dispatch(build.spotlight(round, { consultants: [...before] })),
      });
    }
  }

  function inviteDisabled(peer: string): boolean {
    if (chosen.includes(peer)) return chosen.length === 1;
    return chosen.length >= 3;
  }
</script>

{#if stage.kind === 'pick'}
  {#if amClient}
    <p class="spot-line" data-testid="spotlight-pick-status">
      Choose up to three consultants. At least one.
    </p>
    <ul class="spot-invites" data-testid="spotlight-invites" data-participate>
      {#each invitable as peer (peer)}
        <li>
          <button
            type="button"
            class="btn btn-sm btn-outline rounded-full aria-pressed:bg-base-content aria-pressed:text-base-100"
            data-testid="spotlight-invite"
            data-peer={peer}
            aria-pressed={consultants.includes(peer)}
            disabled={inviteDisabled(peer)}
            onclick={() => invite(peer)}
          >
            {nameOf(peer)}
          </button>
        </li>
      {/each}
    </ul>
  {:else if client === undefined}
    {#if facilitating}
      <SpotlightClientPicker {view} round={stage.round} candidates={clientCandidates} />
    {:else}
      <p class="spot-line" data-testid="spotlight-pick-status">No client this round.</p>
    {/if}
  {:else}
    <p class="spot-line" data-testid="spotlight-pick-status">
      {nameOf(client)} is choosing consultants.
    </p>
  {/if}
  {#if client !== undefined || consultants.length > 0}
    <SpotlightTable {view} {client} {consultants} {clientChallenge} clientTurned={false} />
  {/if}
{:else if stage.kind === 'share' || stage.kind === 'consult' || stage.kind === 'takeaways'}
  <!-- The table and what it reads (scene-main), the pad this person writes on (scene-side):
       side by side on a wide board (surfaces-core.css `.scene-split`). -->
  <div class="scene-split">
    <div class="scene-main">
      {#if client !== undefined || consultants.length > 0}
        <SpotlightTable
          {view}
          {client}
          {consultants}
          {clientChallenge}
          clientTurned={stage.kind === 'consult'}
        />
      {/if}
      {#if client === undefined}
        {#if facilitating}
          <SpotlightClientPicker {view} round={stage.round} candidates={clientCandidates} />
        {:else if stage.kind === 'share'}
          <p class="spot-line" data-testid="spotlight-share-line">No client this round.</p>
        {:else if stage.kind === 'consult'}
          <p class="spot-line" data-testid="spotlight-no-client">No client this round.</p>
        {:else}
          <p class="spot-line" data-testid="spotlight-takeaways-line">No client this round.</p>
        {/if}
      {:else if stage.kind === 'share'}
        <p class="spot-line" data-testid="spotlight-share-line">
          {#if amClient}
            Describe your challenge. Your consultants will ask questions.
          {:else if view.role === 'consultant'}
            Ask to understand. No advice yet.
          {:else}
            Listen. Your notes come later.
          {/if}
        </p>
      {:else if stage.kind === 'consult'}
        {#if amClient}
          <p class="spot-line" data-testid="spotlight-listening">
            Turn around — camera off. Your consultants are talking about your challenge.
          </p>
        {:else if view.role !== 'consultant'}
          <p class="spot-line">Only you see these until the satellites.</p>
        {/if}
      {:else if amClient}
        <section
          class="spot-pad"
          data-testid="spotlight-advice-released"
          in:fly={{ y: 24, duration: reducedMotion() ? 0 : 400 }}
        >
          <p class="spot-line">Keep what matters. Your consultants' advice is yours now.</p>
          <NoteBoard
            cards={advice}
            {ownPeerId}
            roster={view.roster}
            stepId={view.stepId}
            testId="spotlight-advice-board"
            readOnly
            emptyText="No advice was given."
          />
        </section>
      {:else}
        <p class="spot-line" data-testid="spotlight-takeaways-line">
          {nameOf(client)} is sharing their takeaways.
        </p>
      {/if}
      {#if observers.length > 0}
        <div class="spot-observers" data-testid="spotlight-observers">
          <span class="label-caps">Observers</span>
          {#each observers as peer (peer)}
            <span
              class="badge badge-outline"
              data-testid="spotlight-observer"
              data-name={nameOf(peer)}
            >
              {nameOf(peer)}
            </span>
          {/each}
        </div>
      {/if}
    </div>
    <div class="scene-side">
      {#if client !== undefined && stage.kind === 'consult'}
        {#if amClient}
          <SpotlightPad
            {view}
            {ownPeerId}
            artifactId="takeaways"
            cards={takeaways}
            testId="spotlight-takeaways"
            readOnly={false}
            emptyText="Your takeaways will be yours alone."
          />
        {:else if view.role === 'consultant'}
          <SpotlightPad
            {view}
            {ownPeerId}
            artifactId="advice"
            cards={advice}
            testId="spotlight-advice"
            readOnly={false}
            emptyText="Offer your best advice, building on the others."
          />
        {:else}
          <SpotlightPad
            {view}
            {ownPeerId}
            artifactId="observations"
            cards={myObservations}
            testId="spotlight-observations"
            readOnly={false}
            emptyText="Notice what the consultants do."
          />
        {/if}
      {:else if client !== undefined && stage.kind === 'takeaways' && amClient}
        <SpotlightPad
          {view}
          {ownPeerId}
          artifactId="takeaways"
          cards={takeaways}
          testId="spotlight-takeaways"
          readOnly={false}
          emptyText="Write what you take away."
        />
      {/if}
    </div>
  </div>
{:else if stage.kind === 'satellites'}
  {#if client === undefined}
    {#if facilitating}
      <SpotlightClientPicker {view} round={stage.round} candidates={clientCandidates} />
    {:else}
      <p class="spot-line" data-testid="spotlight-satellites-line">No client this round.</p>
    {/if}
  {:else if view.role === 'observer' && view.myGroup !== null}
    <p class="spot-line">Share what you noticed in your small group.</p>
    <SpotlightPad
      {view}
      {ownPeerId}
      artifactId="observations"
      cards={observations}
      testId="spotlight-satellite"
      readOnly={false}
      emptyText="Your group’s observations appear here."
    />
  {:else}
    <p class="spot-line" data-testid="spotlight-satellites-line">
      The observers are sharing in small groups.
    </p>
  {/if}
{/if}

<style>
  /* A full room offers dozens of names: they scroll inside the list, not off the screen. */
  .spot-invites {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.5rem;
    max-height: min(14rem, 35dvh);
    margin: 0;
    padding: 0.125rem;
    overflow-y: auto;
    list-style: none;
  }
  .spot-observers {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
  }
  .spot-line {
    margin: 0;
    text-align: center;
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
  .spot-pad {
    display: flex;
    flex: none;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }
</style>
