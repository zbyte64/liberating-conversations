<script lang="ts">
  // Wise Crowds' stage (Phase 8): one surface for the whole structure, drawn by the step it is on.
  // Reflect is one challenge card with a "ready" toggle; select is the volunteers' cards and three
  // client slots; each round is a stage (the client's chair, the consultant arc, the challenge
  // sticky) whose pads follow the step: consultants' advice, the client's takeaways, observers'
  // private observations, then the satellites' shared board.
  import { fly } from 'svelte/transition';
  import Chair from './Chair.svelte';
  import { colorIndexOf, NOTE_COLORS, tiltOf, type BoardCard } from './board';
  import NoteBoard from './NoteBoard.svelte';
  import { paper, reducedMotion } from './motion';
  import { asCard, type SurfaceProps } from './props';
  import { arcSeats, clientQueue, roundCount, stageOf } from './spotlight';

  let {
    view,
    ownPeerId,
    onSaveNote,
    onEditNote,
    onMoveNote,
    onDeleteNote,
    onMarkNote,
    onSpotlight,
  }: SurfaceProps = $props();

  const stage = $derived(stageOf(view.stepId));
  const rounds = $derived(roundCount(view.structureSteps.map((step) => step.id)));
  const nameOf = (peer: string): string =>
    view.roster.find((entry) => entry.peer === peer)?.name ?? '';

  const spotlight = $derived(view.spotlights.find((entry) => entry.round === stage.round));
  const client = $derived(spotlight?.client);
  const consultants = $derived(spotlight?.consultants ?? []);
  const members = $derived(view.myGroup?.members ?? []);
  const observers = $derived(
    members.filter((peer) => peer !== client && !consultants.includes(peer)),
  );
  const amClient = $derived(view.role === 'client');
  const facilitating = $derived(view.canFacilitate);
  const seats = arcSeats(3);
  const queue = $derived(clientQueue(rounds, view.spotlights, stage.round, nameOf));

  /** Cards of one artifact as board cards, in the order the view gives them. */
  const cardsOf = (artifactId: string): BoardCard[] =>
    view.artifacts.flatMap((value) => {
      const card = value.artifactId === artifactId ? asCard(value) : null;
      return card === null ? [] : [card];
    });

  const volunteers = $derived(cardsOf('challenge'));
  const own = $derived(
    view.artifacts.find((value) => value.artifactId === 'challenge' && value.owner === ownPeerId),
  );
  const clientChallenge = $derived(volunteers.find((card) => card.owner === client));
  const advice = $derived(cardsOf('advice'));
  const takeaways = $derived(cardsOf('takeaways').filter((card) => card.owner === ownPeerId));
  const observations = $derived(cardsOf('observations'));
  const myObservations = $derived(observations.filter((card) => card.owner === ownPeerId));
  const invitable = $derived(
    view.roster.filter((entry) => !entry.agent && entry.peer !== client).map((entry) => entry.peer),
  );

  let draft = $state<string | null>(null);
  /** The volunteer card the facilitator has picked, waiting for a client slot. */
  let picked = $state<string | null>(null);

  function saveChallenge(event: SubmitEvent): void {
    event.preventDefault();
    const text = (draft ?? own?.text ?? '').trim();
    if (text === '') return;
    if (own?.noteId !== undefined) onEditNote('challenge', own.noteId, text);
    else onSaveNote('challenge', text);
    draft = null;
  }

  function tapSlot(round: number): void {
    if (picked === null) return;
    onSpotlight(round, { client: picked });
    picked = null;
  }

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
    const next = chosen.includes(peer)
      ? chosen.filter((candidate) => candidate !== peer)
      : [...chosen, peer];
    if (next.length === 0 || next.length > 3) return;
    sent = next;
    onSpotlight(stage.round, { consultants: next });
  }

  function inviteDisabled(peer: string): boolean {
    if (chosen.includes(peer)) return chosen.length === 1;
    return chosen.length >= 3;
  }
</script>

{#snippet pad(
  artifactId: string,
  cards: readonly BoardCard[],
  testId: string,
  readOnly: boolean,
  emptyText: string,
)}
  <!-- The pad wraps the board and its composer, so the composer belongs to the pad. -->
  <section class="pad" data-testid={testId}>
    <NoteBoard
      {cards}
      {ownPeerId}
      stepId={view.stepId}
      testId="{testId}-board"
      {readOnly}
      {emptyText}
      onAdd={readOnly ? undefined : (text) => onSaveNote(artifactId, text)}
      onEdit={readOnly ? undefined : (card, text) => onEditNote(artifactId, card.noteId, text)}
      onMove={readOnly ? undefined : (card, x, y) => onMoveNote(artifactId, card.noteId, x, y)}
      onDelete={readOnly ? undefined : (card) => onDeleteNote(artifactId, card.noteId)}
    />
  </section>
{/snippet}

{#snippet table()}
  <div class="stage" data-testid="spotlight-table">
    {#if client !== undefined}
      <Chair
        label={nameOf(client)}
        isClient
        turned={stage.kind === 'consult'}
        x={0.5}
        y={0.14}
        testId="spotlight-chair"
      />
    {/if}
    {#each seats as seat, index (index)}
      {@const peer = consultants[index]}
      {#if peer !== undefined}
        <Chair
          label={nameOf(peer)}
          isClient={false}
          x={seat.x}
          y={seat.y}
          testId="spotlight-chair"
        />
      {:else}
        <span
          class="chair empty"
          data-testid="spotlight-empty-chair"
          style:left="{seat.x * 100}%"
          style:top="{seat.y * 100}%"
        ></span>
      {/if}
    {/each}
    {#if clientChallenge !== undefined}
      <div
        class="sticky"
        data-testid="spotlight-challenge"
        style:background={NOTE_COLORS[colorIndexOf(clientChallenge.owner)]}
        style:--tilt="{tiltOf(clientChallenge.owner)}deg"
        {@attach paper(false)}
      >
        {clientChallenge.text}
      </div>
    {/if}
  </div>
{/snippet}

<div class="spotlight" data-testid="spotlight-stage" data-stage={stage.kind}>
  {#if stage.kind === 'reflect'}
    <section class="pad" data-testid="spotlight-reflect">
      <form class="challenge-form" onsubmit={saveChallenge}>
        <label>
          <span class="muted">My challenge</span>
          <textarea
            data-testid="spotlight-challenge-input"
            value={draft ?? own?.text ?? ''}
            oninput={(event) => (draft = event.currentTarget.value)}
            maxlength="2000"
            rows="3"></textarea>
        </label>
        <button type="submit" data-testid="spotlight-challenge-save">Save</button>
      </form>
      {#if own?.noteId !== undefined}
        <label class="ready">
          <input
            type="checkbox"
            data-testid="spotlight-ready"
            checked={own.status === 'ready'}
            onchange={(event) =>
              onMarkNote(
                'challenge',
                own?.noteId ?? '',
                event.currentTarget.checked ? 'ready' : null,
              )}
          />
          Ready to be a client
        </label>
      {/if}
    </section>
  {:else if stage.kind === 'select'}
    <p class="calm" data-testid="spotlight-select-line">
      {#if facilitating}
        {picked === null
          ? 'Tap a challenge, then a client slot.'
          : 'Now tap a client slot for that challenge.'}
      {:else}
        <span data-testid="spotlight-waiting">The facilitator is choosing who goes first.</span>
      {/if}
    </p>
    <ol class="slots" data-testid="spotlight-slots">
      {#each queue as item (item.round)}
        <li>
          <button
            type="button"
            class="slot"
            data-testid="spotlight-slot"
            data-round={item.round}
            data-filled={item.name !== null}
            disabled={!facilitating || picked === null}
            onclick={() => tapSlot(item.round)}
          >
            <span class="number">{item.round}</span>
            <span>{item.name ?? 'Empty'}</span>
          </button>
          {#if facilitating && item.name !== null}
            <button
              type="button"
              class="clear"
              data-testid="spotlight-slot-clear"
              aria-label="Clear client {item.round}"
              onclick={() => onSpotlight(item.round, { client: null })}
            >
              ✕
            </button>
          {/if}
        </li>
      {/each}
    </ol>
    {#if volunteers.length === 0}
      <p class="calm" data-testid="spotlight-none">No volunteers yet.</p>
    {:else}
      <ul class="volunteers" data-testid="spotlight-cards">
        {#each volunteers as card (card.noteId)}
          <li>
            <button
              type="button"
              class="sticky card-pick"
              data-testid="spotlight-card"
              data-owner={card.owner}
              aria-pressed={picked === card.owner}
              disabled={!facilitating}
              style:background={NOTE_COLORS[colorIndexOf(card.owner)]}
              style:--tilt="{tiltOf(card.owner)}deg"
              {@attach paper(picked === card.owner)}
              onclick={() => (picked = picked === card.owner ? null : card.owner)}
            >
              {card.text}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  {:else if stage.kind === 'pick'}
    {#if amClient}
      <p class="calm" data-testid="spotlight-pick-status">
        Choose up to three consultants. At least one.
      </p>
      <ul class="invites" data-testid="spotlight-invites">
        {#each invitable as peer (peer)}
          <li>
            <button
              type="button"
              class="invite"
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
    {:else}
      <p class="calm" data-testid="spotlight-pick-status">
        {client === undefined
          ? 'The facilitator has not chosen a client for this round.'
          : `${nameOf(client)} is choosing consultants.`}
      </p>
    {/if}
    {@render table()}
  {:else if stage.kind === 'share' || stage.kind === 'consult' || stage.kind === 'takeaways'}
    {@render table()}
    {#if stage.kind === 'share'}
      <p class="calm" data-testid="spotlight-share-line">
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
        <p class="calm" data-testid="spotlight-listening">
          Turn around — camera off. Your consultants are talking about your challenge.
        </p>
        {@render pad(
          'takeaways',
          takeaways,
          'spotlight-takeaways',
          false,
          'Your takeaways will be yours alone.',
        )}
      {:else if view.role === 'consultant'}
        {@render pad(
          'advice',
          advice,
          'spotlight-advice',
          false,
          'Offer your best advice, building on the others.',
        )}
      {:else}
        <p class="calm">Only you see these until the satellites.</p>
        {@render pad(
          'observations',
          myObservations,
          'spotlight-observations',
          false,
          'Notice what the consultants do.',
        )}
      {/if}
    {:else}
      {#if amClient}
        <section
          class="pad"
          data-testid="spotlight-advice-released"
          in:fly={{ y: 24, duration: reducedMotion() ? 0 : 400 }}
        >
          <p class="calm">Keep what matters. Your consultants' advice is yours now.</p>
          <NoteBoard
            cards={advice}
            {ownPeerId}
            stepId={view.stepId}
            testId="spotlight-advice-board"
            readOnly
            emptyText="No advice was given."
          />
        </section>
        {@render pad(
          'takeaways',
          takeaways,
          'spotlight-takeaways',
          false,
          'Write what you take away.',
        )}
      {:else}
        <p class="calm" data-testid="spotlight-takeaways-line">
          {client === undefined
            ? 'The takeaways are being written.'
            : `${nameOf(client)} is sharing their takeaways.`}
        </p>
      {/if}
    {/if}
    {#if observers.length > 0}
      <div class="observers" data-testid="spotlight-observers">
        <span class="muted">Observers</span>
        {#each observers as peer (peer)}
          <span class="observer" data-testid="spotlight-observer" data-name={nameOf(peer)}>
            {nameOf(peer)}
          </span>
        {/each}
      </div>
    {/if}
  {:else if stage.kind === 'satellites'}
    {#if view.role === 'observer' && view.myGroup !== null}
      <p class="calm">Share what you noticed in your small group.</p>
      {@render pad(
        'observations',
        observations,
        'spotlight-satellite',
        false,
        'Your group’s observations appear here.',
      )}
    {:else}
      <p class="calm" data-testid="spotlight-satellites-line">
        The observers are sharing in small groups.
      </p>
    {/if}
  {/if}
</div>

<style>
  .spotlight {
    display: grid;
    gap: 0.9rem;
    min-width: 0;
  }
  .calm {
    margin: 0;
    text-align: center;
    color: var(--muted);
  }
  .muted {
    color: var(--muted);
  }
  .pad {
    display: grid;
    gap: 0.5rem;
    min-width: 0;
  }
  .challenge-form {
    display: grid;
    gap: 0.4rem;
  }
  .challenge-form textarea {
    width: 100%;
  }
  .ready {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  .stage {
    position: relative;
    width: min(100%, 26rem);
    aspect-ratio: 4 / 3;
    margin-inline: auto;
  }
  .chair.empty {
    position: absolute;
    translate: -50% -50%;
    width: 4.5rem;
    height: 1.8rem;
    border: 1px dashed var(--muted);
    border-radius: 0.5rem;
  }
  .sticky {
    position: absolute;
    left: 50%;
    top: 50%;
    translate: -50% -50%;
    rotate: var(--tilt, 0deg);
    width: min(60%, 14rem);
    padding: 0.6rem 0.7rem;
    border-radius: 2px;
    color: #1d1b20;
    font-size: 0.95rem;
    overflow-wrap: anywhere;
  }
  .slots,
  .volunteers,
  .invites,
  .observers {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    justify-content: center;
    padding: 0;
    margin: 0;
    list-style: none;
  }
  .slots li {
    display: flex;
    align-items: center;
    gap: 0.2rem;
  }
  .slot,
  .invite,
  .clear {
    min-height: 2.4rem;
    padding: 0.3rem 0.7rem;
    border: 1px solid var(--muted);
    border-radius: 0.5rem;
    background: var(--surface);
    color: inherit;
  }
  .slot[data-filled='true'] {
    border-color: var(--accent);
  }
  .slot .number {
    font-weight: 700;
    margin-right: 0.3rem;
  }
  .invite[aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--accent-soft, var(--surface));
  }
  .card-pick {
    border: none;
    cursor: pointer;
    color: #1d1b20;
    max-width: 12rem;
    overflow-wrap: anywhere;
    text-align: left;
  }
  .card-pick[aria-pressed='true'] {
    outline: 3px solid var(--accent);
    outline-offset: 2px;
  }
  /* The note canvas places .sticky absolutely; in this list the cards sit in flow. */
  .volunteers .card-pick {
    position: static;
    translate: none;
    width: min(100%, 12rem);
  }
  .observer {
    padding: 0.1rem 0.6rem;
    border: 1px dotted var(--muted);
    border-radius: 999px;
    opacity: 0.6;
    font-size: 0.85rem;
  }
</style>
