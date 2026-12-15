<script lang="ts">
  // Wise Crowds' stage (Phase 8): one surface for the whole structure, drawn by the step it is on.
  // Reflect is one challenge card with a "ready" toggle; select is the volunteers' cards and three
  // client slots; each round is a stage (the client's chair, the consultant arc, the challenge
  // note) whose pads follow the step: consultants' advice, the client's takeaways, observers'
  // private observations, then the satellites' shared board.
  import { fly } from 'svelte/transition';
  import { Check, X } from '@lucide/svelte';
  import Chair from './Chair.svelte';
  import { colorIndexOf, NOTE_COLORS, tiltOf, type BoardCard } from './board';
  import NoteBoard from './NoteBoard.svelte';
  import { paper, reducedMotion } from './motion';
  import { asCard, type SurfaceProps } from './props';
  import { arcSeats, clientQueue, roundCount, stageOf } from './spotlight';
  import { getUndoContext } from '#lib/ui/undo.svelte';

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

  const undo = getUndoContext();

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
    if (own?.noteId !== undefined) {
      const previous = own.text;
      const noteId = own.noteId;
      onEditNote('challenge', noteId, text);
      if (previous !== text) {
        undo?.push({
          label: 'Undo: edit challenge',
          undo: () => onEditNote('challenge', noteId, previous),
        });
      }
    } else {
      onSaveNote('challenge', text);
    }
    draft = null;
  }

  function toggleReady(checked: boolean): void {
    if (own?.noteId === undefined) return;
    const noteId = own.noteId;
    const before = own.status === 'ready' ? 'ready' : null;
    onMarkNote('challenge', noteId, checked ? 'ready' : null);
    undo?.push({
      label: 'Undo: ready',
      undo: () => onMarkNote('challenge', noteId, before),
    });
  }

  function tapSlot(round: number): void {
    if (picked === null) return;
    const before = view.spotlights.find((entry) => entry.round === round)?.client ?? null;
    onSpotlight(round, { client: picked });
    undo?.push({
      label: `Undo: slot ${round} pick`,
      undo: () => onSpotlight(round, { client: before }),
    });
    picked = null;
  }

  function clearSlot(round: number, previous: string): void {
    onSpotlight(round, { client: null });
    undo?.push({
      label: `Undo: slot ${round} client`,
      undo: () => onSpotlight(round, { client: previous }),
    });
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
    const before = chosen;
    const next = before.includes(peer)
      ? before.filter((candidate) => candidate !== peer)
      : [...before, peer];
    if (next.length === 0 || next.length > 3) return;
    sent = next;
    const round = stage.round;
    onSpotlight(round, { consultants: next });
    if (before.length > 0) {
      undo?.push({
        label: `Undo: consultant ${nameOf(peer)}`,
        undo: () => onSpotlight(round, { consultants: [...before] }),
      });
    }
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
  <section class="spot-pad" data-testid={testId}>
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
  <div class="spot-table" data-testid="spotlight-table">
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
          class="spot-empty-chair"
          data-testid="spotlight-empty-chair"
          style:left="{seat.x * 100}%"
          style:top="{seat.y * 100}%"
        ></span>
      {/if}
    {/each}
    {#if clientChallenge !== undefined}
      <div
        class="spot-challenge"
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

<div class="spot" data-testid="spotlight-stage" data-stage={stage.kind}>
  {#if stage.kind === 'reflect'}
    <section class="spot-reflect" data-testid="spotlight-reflect">
      <form class="spot-form" onsubmit={saveChallenge}>
        <label class="spot-field">
          <span class="sr-only">My challenge</span>
          <textarea
            class="textarea"
            data-testid="spotlight-challenge-input"
            placeholder="My challenge, in a sentence or two… Enter to save"
            value={draft ?? own?.text ?? ''}
            oninput={(event) => (draft = event.currentTarget.value)}
            onkeydown={(event) => {
              if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }}
            maxlength="2000"
            rows="1"></textarea>
        </label>
        <button
          type="submit"
          class="btn btn-primary btn-circle"
          aria-label="Save my challenge"
          data-testid="spotlight-challenge-save"
        >
          <Check size={20} aria-hidden="true" />
        </button>
      </form>
      {#if own?.noteId !== undefined}
        <label class="spot-ready">
          <input
            type="checkbox"
            class="checkbox"
            data-testid="spotlight-ready"
            checked={own.status === 'ready'}
            onchange={(event) => toggleReady(event.currentTarget.checked)}
          />
          Ready to be a client
        </label>
      {/if}
    </section>
  {:else if stage.kind === 'select'}
    <p class="spot-line" data-testid="spotlight-select-line">
      {#if facilitating}
        {picked === null
          ? 'Tap a challenge, then a client slot.'
          : 'Now tap a client slot for that challenge.'}
      {:else}
        <span data-testid="spotlight-waiting">The facilitator is choosing who goes first.</span>
      {/if}
    </p>
    <ol class="spot-slots" data-testid="spotlight-slots">
      {#each queue as item (item.round)}
        <li class="spot-slot-wrap">
          <button
            type="button"
            class="spot-slot"
            data-testid="spotlight-slot"
            data-round={item.round}
            data-filled={item.name !== null}
            disabled={!facilitating || picked === null}
            onclick={() => tapSlot(item.round)}
          >
            <span class="spot-slot-number tabular">{item.round}</span>
            <span class="spot-slot-name">{item.name ?? 'Empty'}</span>
          </button>
          {#if facilitating && item.name !== null}
            {@const previous = view.spotlights.find((entry) => entry.round === item.round)?.client}
            <button
              type="button"
              class="btn btn-ghost btn-circle btn-sm"
              data-testid="spotlight-slot-clear"
              aria-label="Clear client {item.round}"
              onclick={() => previous !== undefined && clearSlot(item.round, previous)}
            >
              <X size={16} strokeWidth={1.5} />
            </button>
          {/if}
        </li>
      {/each}
    </ol>
    {#if volunteers.length === 0}
      <p class="spot-line" data-testid="spotlight-none">No volunteers yet.</p>
    {:else}
      <ul class="spot-cards" data-testid="spotlight-cards">
        {#each volunteers as card (card.noteId)}
          <li>
            <button
              type="button"
              class="spot-note"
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
      <p class="spot-line" data-testid="spotlight-pick-status">
        Choose up to three consultants. At least one.
      </p>
      <ul class="spot-invites" data-testid="spotlight-invites">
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
    {:else}
      <p class="spot-line" data-testid="spotlight-pick-status">
        {client === undefined
          ? 'The facilitator has not chosen a client for this round.'
          : `${nameOf(client)} is choosing consultants.`}
      </p>
    {/if}
    {@render table()}
  {:else if stage.kind === 'share' || stage.kind === 'consult' || stage.kind === 'takeaways'}
    {@render table()}
    {#if stage.kind === 'share'}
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
        <p class="spot-line">Only you see these until the satellites.</p>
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
          class="spot-pad"
          data-testid="spotlight-advice-released"
          in:fly={{ y: 24, duration: reducedMotion() ? 0 : 400 }}
        >
          <p class="spot-line">Keep what matters. Your consultants' advice is yours now.</p>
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
        <p class="spot-line" data-testid="spotlight-takeaways-line">
          {client === undefined
            ? 'The takeaways are being written.'
            : `${nameOf(client)} is sharing their takeaways.`}
        </p>
      {/if}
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
  {:else if stage.kind === 'satellites'}
    {#if view.role === 'observer' && view.myGroup !== null}
      <p class="spot-line">Share what you noticed in your small group.</p>
      {@render pad(
        'observations',
        observations,
        'spotlight-satellite',
        false,
        'Your group’s observations appear here.',
      )}
    {:else}
      <p class="spot-line" data-testid="spotlight-satellites-line">
        The observers are sharing in small groups.
      </p>
    {/if}
  {/if}
</div>

<style>
  .spot {
    display: flex;
    flex-direction: column;
    gap: clamp(0.6rem, 2cqh, 1rem);
    height: 100%;
    width: 100%;
    min-width: 0;
    min-height: 0;
    color: var(--color-base-content);
  }
  .spot-line {
    margin: 0;
    text-align: center;
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
  /* Reflect is one sentence: the composer sits in the middle of the board, nothing else. */
  .spot-reflect {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 0.9rem;
    flex: 1;
    width: min(100%, 42rem);
    margin-inline: auto;
  }
  .spot-form {
    display: flex;
    align-items: flex-end;
    gap: 0.5rem;
  }
  .spot-field {
    flex: 1;
    min-width: 0;
  }
  .spot-field .textarea {
    width: 100%;
    min-height: 3rem;
    max-height: 10rem;
    field-sizing: content;
    font-size: 1.125rem;
    resize: none;
  }
  .spot-ready {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    align-self: flex-start;
  }
  .spot-slots {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .spot-slot-wrap {
    display: inline-flex;
    align-items: center;
  }
  .spot-slot {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 2.75rem;
    padding: 0.4rem 0.9rem;
    border: 1.5px solid var(--color-base-content);
    border-radius: 0.75rem;
    background: var(--color-base-200);
    color: var(--color-base-content);
    font-weight: 600;
    cursor: pointer;
  }
  .spot-slot:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .spot-slot[data-filled='true'] {
    background: var(--color-base-content);
    color: var(--color-base-100);
  }
  .spot-slot-number {
    font-family: var(--font-display);
    font-size: 1.1rem;
  }
  .spot-cards {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.75rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  /* A volunteer's challenge as a paper note: the ink colour, the ink-text, a slight tilt. */
  .spot-note {
    max-width: 16rem;
    padding: 0.75rem 0.9rem;
    border: 0;
    border-radius: 0.8rem;
    color: var(--color-ink-text);
    font-size: 0.98rem;
    text-align: left;
    overflow-wrap: anywhere;
    rotate: var(--tilt, 0deg);
    box-shadow: var(--shadow-paper);
    cursor: pointer;
  }
  .spot-note[aria-pressed='true'] {
    outline: 3px solid var(--color-base-content);
    outline-offset: 2px;
  }
  .spot-note:disabled {
    cursor: default;
  }
  .spot-invites {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .spot-table {
    position: relative;
    flex: 1 1 14rem;
    width: 100%;
    min-height: 14rem;
  }
  .spot-empty-chair {
    position: absolute;
    translate: -50% -50%;
    width: 4.5rem;
    height: 2.2rem;
    border: 1.5px dashed color-mix(in oklab, var(--color-base-content) 45%, transparent);
    border-radius: 0.6rem;
  }
  .spot-challenge {
    position: absolute;
    left: 50%;
    top: 46%;
    translate: -50% -50%;
    rotate: var(--tilt, 0deg);
    width: min(16rem, 60%);
    padding: 0.75rem 0.9rem;
    border-radius: 0.8rem;
    color: var(--color-ink-text);
    font-size: clamp(0.95rem, 2.4cqw, 1.2rem);
    overflow-wrap: anywhere;
    box-shadow: var(--shadow-paper);
  }
  .spot-pad {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 12rem;
    min-width: 0;
  }
  .spot-observers {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
  }
</style>
