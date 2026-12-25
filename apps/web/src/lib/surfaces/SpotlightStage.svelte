<script lang="ts">
  // Wise Crowds' stage (Phase 8): one surface for the whole structure, drawn by the step it is on.
  // Reflect is one challenge card with a "ready" toggle; select is the volunteers' cards and three
  // client slots; each round is a stage (the client's chair, the consultant arc, the challenge
  // note) whose pads follow the step: consultants' advice, the client's takeaways, observers'
  // private observations, then the satellites' shared board.
  import { fly } from 'svelte/transition';
  import { Check, X } from '@lucide/svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { audienceCue } from './audience';
  import Chair from './Chair.svelte';
  import { inkOfCard, tiltOf, type BoardCard } from './board';
  import NoteBoard from './NoteBoard.svelte';
  import { carriedLabel, fishbowlQuestionOf } from './fishbowl';
  import { paper, reducedMotion } from './motion';
  import { asCard, type SurfaceProps } from './props';
  import {
    arcSeats,
    clientQueue,
    inRound,
    openSeatsState,
    ownChallengeOf,
    roundCount,
    seatCircle,
    stageOf,
  } from './spotlight';
  import { getUndoContext } from '#lib/ui/undo.svelte';
  import { longPressTip } from '#lib/ui/tip';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  let { view, ownPeerId }: SurfaceProps = $props();

  const undo = getUndoContext();

  const column = $derived(viewPrefs.column);
  const labelFor = (artifactId: string): string =>
    view.artifacts.find((value) => value.artifactId === artifactId)?.label ?? artifactId;
  const challengePlaceholder = $derived(
    column
      ? 'My challenge, in a sentence or two…'
      : 'My challenge, in a sentence or two… Enter to save',
  );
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
  const clientCandidates = $derived(volunteers.filter((card) => card.status === 'ready'));
  const ownChallenges = $derived(ownChallengeOf(cardsOf('challenge'), ownPeerId, 'reflect'));
  /** My challenge born in Reflect; a carried-in card is never edited as my answer. */
  const own = $derived(ownChallenges.mine);
  const carriedChallenges = $derived(ownChallenges.carried);
  const clientChallenge = $derived(volunteers.find((card) => card.owner === client));
  const allAdvice = $derived(cardsOf('advice'));
  const advice = $derived(inRound(allAdvice, stage.round));
  /** My own advice from earlier rounds stays with me, read-only. */
  const earlierAdvice = $derived(
    allAdvice.filter(
      (card) => card.owner === ownPeerId && !advice.some((shown) => shown.noteId === card.noteId),
    ),
  );
  const allTakeaways = $derived(cardsOf('takeaways').filter((card) => card.owner === ownPeerId));
  const takeaways = $derived(inRound(allTakeaways, stage.round));
  /** My own takeaways from earlier rounds stay private to me, read-only. */
  const earlierTakeaways = $derived(
    allTakeaways.filter((card) => !takeaways.some((shown) => shown.noteId === card.noteId)),
  );
  const allObservations = $derived(cardsOf('observations'));
  const observations = $derived(inRound(allObservations, stage.round));
  const myObservations = $derived(observations.filter((card) => card.owner === ownPeerId));
  /** My own observations from earlier rounds stay visible to me, read-only. */
  const earlierObservations = $derived(
    allObservations.filter(
      (card) =>
        card.owner === ownPeerId && !observations.some((shown) => shown.noteId === card.noteId),
    ),
  );
  /** My own challenge, shown when it is not the one on the stage for this round. */
  const ownChallenge = $derived(volunteers.find((card) => card.owner === ownPeerId));
  /** The stage table carries the client's challenge on these steps; elsewhere it is not shown. */
  const clientChallengeOnStage = $derived(
    clientChallenge !== undefined &&
      (stage.kind === 'pick' ||
        stage.kind === 'share' ||
        stage.kind === 'consult' ||
        stage.kind === 'takeaways'),
  );
  const invitable = $derived(
    view.roster.filter((entry) => !entry.agent && entry.peer !== client).map((entry) => entry.peer),
  );

  /** The open-seat circle (Fishbowl, ADR 0035 §13): shown whenever the step declares it. */
  const openSeats = $derived(view.openSeats);
  const agentPeers = $derived(
    view.roster.filter((entry) => entry.agent).map((entry) => entry.peer),
  );
  const seatState = $derived(
    openSeats === undefined
      ? undefined
      : openSeatsState({
          seats: openSeats.seats,
          seated: openSeats.seated,
          ownPeerId,
          agent: view.agent,
          canFacilitate: view.canFacilitate,
          agentPeers,
          nameOf: (peer) => nameOf(peer) || 'Someone',
        }),
  );
  const seatPoints = $derived(seatState === undefined ? [] : seatCircle(seatState.seats));

  /** The question card a Fishbowl frame or circle shows, when the step declares one. */
  const questionId = $derived(
    view.artifacts.find((value) => value.artifactId === 'question' && value.kind === 'notes')
      ?.artifactId ??
      view.artifacts.find((value) => value.kind === 'notes' && value.artifactId !== 'observations')
        ?.artifactId,
  );
  const questionCards = $derived(questionId === undefined ? [] : cardsOf(questionId));
  const observationId = $derived(
    view.artifacts.find((value) => value.artifactId === 'observations' && value.kind === 'notes')
      ?.artifactId,
  );
  const questionSteps = $derived(view.structureSteps.map((step) => step.id));
  const fishbowlQuestion = $derived(fishbowlQuestionOf(questionCards, questionSteps));
  const currentQuestion = $derived(fishbowlQuestion.current);
  const carriedQuestions = $derived(fishbowlQuestion.carried);
  const carriedQuestionsLabel = $derived(carriedLabel(carriedQuestions));
  let questionDraft = $state('');
  let questionTouched = $state(false);
  $effect(() => {
    if (questionTouched) return;
    if (currentQuestion === undefined) return;
    questionDraft = currentQuestion.text;
    questionTouched = true;
  });

  function saveQuestion(event: SubmitEvent): void {
    event.preventDefault();
    const text = questionDraft.trim();
    if (text === '' || questionId === undefined || !view.canFacilitate) return;
    // Only the current question born in this structure is edited; a carried card is never
    // rewritten by saving the question.
    if (currentQuestion?.noteId !== undefined) {
      if (currentQuestion.text !== text)
        actions.dispatch(build.editNote(questionId, currentQuestion.noteId, text));
    } else {
      actions.saveNote(questionId, text);
    }
  }

  function questionKey(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    (event.currentTarget as HTMLTextAreaElement).form?.requestSubmit();
  }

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
      actions.dispatch(build.editNote('challenge', noteId, text));
      if (previous !== text) {
        undo?.push({
          label: 'Undo: edit challenge',
          undo: () => actions.dispatch(build.editNote('challenge', noteId, previous)),
        });
      }
    } else {
      actions.saveNote('challenge', text);
    }
    draft = null;
  }

  function toggleReady(checked: boolean): void {
    if (own?.noteId === undefined) return;
    const noteId = own.noteId;
    const before = own.status === 'ready' ? 'ready' : null;
    actions.dispatch(build.markNote('challenge', noteId, checked ? 'ready' : null));
    undo?.push({
      label: 'Undo: ready',
      undo: () => actions.dispatch(build.markNote('challenge', noteId, before)),
    });
  }

  function tapSlot(round: number): void {
    if (picked === null) return;
    const before = view.spotlights.find((entry) => entry.round === round)?.client ?? null;
    actions.dispatch(build.spotlight(round, { client: picked }));
    undo?.push({
      label: `Undo: slot ${round} pick`,
      undo: () => actions.dispatch(build.spotlight(round, { client: before })),
    });
    picked = null;
  }

  function clearSlot(round: number, previous: string): void {
    actions.dispatch(build.spotlight(round, { client: null }));
    undo?.push({
      label: `Undo: slot ${round} client`,
      undo: () => actions.dispatch(build.spotlight(round, { client: previous })),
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

  /** A facilitator chooses the round's client inline when it is still missing. */
  function chooseClient(peer: string): void {
    if (!facilitating || stage.round <= 0) return;
    const before = client ?? null;
    actions.dispatch(build.spotlight(stage.round, { client: peer }));
    undo?.push({
      label: `Undo: client ${nameOf(peer)}`,
      undo: () => actions.dispatch(build.spotlight(stage.round, { client: before })),
    });
  }
</script>

{#snippet questionForm()}
  <form class="seat-question-form" onsubmit={saveQuestion}>
    <label class="spot-field">
      <span class="label-caps opacity-75">The question for the circle</span>
      <textarea
        class="textarea w-full text-base"
        data-testid="spotlight-question-input"
        data-note-composer={currentQuestion?.noteId === undefined ? questionId : undefined}
        data-note-edit={currentQuestion?.noteId === undefined ? undefined : ''}
        rows="2"
        maxlength="2000"
        placeholder="What do we want to understand about lived experience?"
        bind:value={questionDraft}
        oninput={() => (questionTouched = true)}
        onkeydown={questionKey}></textarea>
    </label>
    <button type="submit" class="btn btn-primary btn-sm" data-testid="spotlight-question-save">
      {currentQuestion?.noteId === undefined ? 'Set question' : 'Save question'}
    </button>
  </form>
{/snippet}

{#snippet clientPicker(round: number)}
  <div class="spot-picker" data-testid="spotlight-client-picker">
    <p class="spot-line">
      Choose a client{round > 1 ? ` for round ${round}` : ''}.
    </p>
    {#if clientCandidates.length === 0}
      <p class="spot-line" data-testid="spotlight-none">No volunteers yet.</p>
    {:else}
      <ul class="spot-invites">
        {#each clientCandidates as card (card.noteId)}
          <li>
            <button
              type="button"
              class="btn btn-sm btn-outline rounded-full"
              data-testid="spotlight-choose-client"
              data-peer={card.owner}
              onclick={() => chooseClient(card.owner)}
            >
              {card.ownerName}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
{/snippet}

{#snippet pad(
  artifactId: string,
  cards: readonly BoardCard[],
  testId: string,
  readOnly: boolean,
  emptyText: string,
)}
  {@const audience = readOnly ? undefined : audienceCue(view, artifactId)}
  <!-- The pad wraps the board and its composer, so the composer belongs to the pad. -->
  <section class="spot-pad" data-testid={testId}>
    <div class="prompt-stack">
      <ZonePrompt
        structureId={view.structureId}
        groupId={artifactId}
        label={labelFor(artifactId)}
        count={cards.length}
        noun="card"
        answers={!readOnly}
      />
      <NoteBoard
        {cards}
        {ownPeerId}
        roster={view.roster}
        stepId={view.stepId}
        testId="{testId}-board"
        composerArtifact={artifactId}
        {readOnly}
        audience={audience?.audience}
        audienceLabel={audience?.label}
        {emptyText}
        onAdd={readOnly ? undefined : (text) => actions.saveNote(artifactId, text)}
        onEdit={readOnly
          ? undefined
          : (card, text) => actions.dispatch(build.editNote(artifactId, card.noteId, text))}
        onMove={readOnly
          ? undefined
          : (card, x, y) => actions.dispatch(build.moveNote(artifactId, card.noteId, x, y))}
        onDelete={readOnly
          ? undefined
          : (card) => actions.dispatch(build.deleteNote(artifactId, card.noteId))}
      />
    </div>
  </section>
{/snippet}

{#snippet questionCarried()}
  {#if carriedQuestions.length > 0}
    <details class="seat-brought" data-testid="seat-brought">
      <summary>{carriedQuestionsLabel}</summary>
      <ul class="seat-brought-list">
        {#each carriedQuestions as card (card.noteId)}
          {@const cardSymbols = symbolsOf(card.text)}
          <li
            class="seat-brought-card note-face"
            data-testid="seat-brought-card"
            style:background={inkOfCard(card, view.roster)}
            style:--tilt="{tiltOf(card.noteId)}deg"
          >
            {#if cardSymbols !== null}
              <p class="note-text symbol-text">
                <span class="symbol-glyphs" aria-hidden="true">
                  {#each cardSymbols as symbol, symbolIndex (symbolIndex)}
                    <span>{symbol}</span>
                  {/each}
                </span>
                <span class="sr-only">{card.text}</span>
              </p>
            {:else}
              <p class="note-text">{card.text}</p>
            {/if}
            <footer class="note-foot">
              <span class="note-author">{card.ownerName}</span>
            </footer>
          </li>
        {/each}
      </ul>
    </details>
  {/if}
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
        >
          Open seat
        </span>
      {/if}
    {/each}
    {#if clientChallenge !== undefined}
      {@const challengeSymbols = symbolsOf(clientChallenge.text)}
      <div
        class="spot-challenge note-face placed"
        data-testid="spotlight-challenge"
        data-note={clientChallenge.noteId}
        data-note-id={clientChallenge.noteId}
        style:background={inkOfCard(clientChallenge, view.roster)}
        style:--tilt="{tiltOf(clientChallenge.noteId)}deg"
        {@attach paper(false)}
      >
        {#if challengeSymbols !== null}
          <p class="note-text symbol-text">
            <span class="symbol-glyphs" aria-hidden="true">
              {#each challengeSymbols as symbol, symbolIndex (symbolIndex)}
                <span>{symbol}</span>
              {/each}
            </span>
            <span class="sr-only">{clientChallenge.text}</span>
          </p>
        {:else}
          <p class="note-text">{clientChallenge.text}</p>
        {/if}
        <footer class="note-foot">
          <span class="note-author">{clientChallenge.ownerName}</span>
        </footer>
      </div>
    {/if}
  </div>
{/snippet}

<div
  class="spot"
  data-testid="spotlight-stage"
  data-stage={seatState ? 'open-seats' : stage.kind}
  data-column={column ? '' : undefined}
>
  {#if seatState}
    <section class="seat-mode" data-testid="seat-mode" aria-label="Open circle">
      {#if currentQuestion !== undefined}
        {@const questionSymbols = symbolsOf(currentQuestion.text)}
        <div
          class="seat-question note-face"
          data-testid="seat-question"
          data-note={currentQuestion.noteId}
          data-note-id={currentQuestion.noteId}
          style:background={inkOfCard(currentQuestion, view.roster)}
          style:--tilt="{tiltOf(currentQuestion.noteId)}deg"
        >
          {#if questionSymbols !== null}
            <p class="note-text symbol-text">
              <span class="symbol-glyphs" aria-hidden="true">
                {#each questionSymbols as symbol, symbolIndex (symbolIndex)}
                  <span>{symbol}</span>
                {/each}
              </span>
              <span class="sr-only">{currentQuestion.text}</span>
            </p>
          {:else}
            <p class="note-text">{currentQuestion.text}</p>
          {/if}
          <footer class="note-foot">
            <span class="note-author">{currentQuestion.ownerName}</span>
          </footer>
        </div>
      {:else if view.canFacilitate}
        {@render questionForm()}
      {:else}
        <p class="spot-line" data-testid="seat-question-empty">No question framed yet.</p>
      {/if}
      <p class="spot-line" data-testid="seat-count">
        {seatState.filled} of {seatState.seats} seated
      </p>
      {#if seatState.promptFree}
        <p class="seat-prompt" role="status" data-testid="seat-full-prompt">
          The circle is full. If you are seated, please free a chair when it is your turn to step
          out, so someone else can join.
        </p>
      {/if}
      <div class="seat-ring" data-testid="seat-circle">
        {#each seatState.chairs as chair, index (index)}
          {@const point = seatPoints[index] ?? { x: 0.5, y: 0.5 }}
          {#if chair.peer !== undefined}
            <div
              class="seat-chair"
              class:mine={chair.mine}
              data-testid="seat-chair"
              data-peer={chair.peer}
              data-mine={chair.mine ? 'true' : undefined}
              style:left="{point.x * 100}%"
              style:top="{point.y * 100}%"
            >
              <span class="seat-name" data-testid="seat-name">{chair.name}</span>
              {#if chair.mine}<span class="seat-you">you</span>{/if}
              {#if seatState.canFree && !chair.mine}
                <button
                  type="button"
                  class="btn btn-xs"
                  data-testid="free-seat"
                  data-peer={chair.peer}
                  onclick={() => actions.dispatch(build.leaveSeat(chair.peer))}
                >
                  Free seat
                </button>
              {/if}
            </div>
          {:else}
            <span
              class="seat-empty"
              data-testid="seat-empty"
              style:left="{point.x * 100}%"
              style:top="{point.y * 100}%"
            >
              Open seat
            </span>
          {/if}
        {/each}
      </div>
      {#if view.agent}
        <p class="spot-line" data-testid="seat-agent-note">Agents observe and never take a seat.</p>
      {:else if seatState.mine}
        <button
          type="button"
          class="btn btn-sm min-h-[2.75rem] self-center"
          data-testid="leave-seat"
          onclick={() => actions.dispatch(build.leaveSeat())}
        >
          Leave seat
        </button>
      {:else}
        <button
          type="button"
          class="btn btn-primary btn-sm min-h-[2.75rem] self-center"
          data-testid="take-seat"
          disabled={!seatState.canTake}
          onclick={() => actions.dispatch(build.takeSeat())}
        >
          Take seat
        </button>
      {/if}
      {#if observationId !== undefined}
        {@render pad(
          observationId,
          observations,
          'spotlight-observations',
          false,
          'Write what you observe…',
        )}
      {/if}
      {@render questionCarried()}
    </section>
  {:else if stage.kind === 'reflect'}
    <section class="spot-reflect" data-testid="spotlight-reflect">
      <form class="spot-form" onsubmit={saveChallenge}>
        <label class="spot-field">
          <span class="sr-only">My challenge</span>
          <textarea
            class="textarea"
            data-testid="spotlight-challenge-input"
            data-note-composer={own?.noteId === undefined ? 'challenge' : undefined}
            data-note-edit={own?.noteId === undefined ? undefined : ''}
            placeholder={challengePlaceholder}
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
      {#if carriedChallenges.length > 0}
        <div class="spot-carried" data-testid="spotlight-carried">
          <p class="label-caps opacity-75">Brought from an earlier structure</p>
          {#each carriedChallenges as card (card.noteId)}
            {@const cardSymbols = symbolsOf(card.text)}
            <article
              class="spot-carried-card note-face"
              data-testid="spotlight-carried-challenge"
              data-note={card.noteId}
              data-note-id={card.noteId}
              style:background={inkOfCard(card, view.roster)}
              style:--tilt="{tiltOf(card.noteId)}deg"
            >
              {#if cardSymbols !== null}
                <p class="note-text symbol-text">
                  <span class="symbol-glyphs" aria-hidden="true">
                    {#each cardSymbols as symbol, symbolIndex (symbolIndex)}
                      <span>{symbol}</span>
                    {/each}
                  </span>
                  <span class="sr-only">{card.text}</span>
                </p>
              {:else}
                <p class="note-text">{card.text}</p>
              {/if}
              <footer class="note-foot">
                <span class="note-author">{card.ownerName}</span>
              </footer>
            </article>
          {/each}
        </div>
      {/if}
    </section>
  {:else if stage.kind === 'select'}
    <p class="spot-line" data-testid="spotlight-select-line">
      {#if facilitating}
        {picked === null
          ? 'Tap a challenge, then a client slot.'
          : 'Now tap a client slot for that challenge.'}
      {:else}
        <span data-testid="spotlight-waiting">No client chosen yet.</span>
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
              class="btn btn-ghost btn-circle btn-sm tip"
              data-testid="spotlight-slot-clear"
              aria-label="Clear client {item.round}"
              data-tip="Clear client {item.round}"
              {@attach longPressTip}
              onclick={() => previous !== undefined && clearSlot(item.round, previous)}
            >
              <X size={16} strokeWidth={1.5} class="icon-negate" />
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
          {@const cardSymbols = symbolsOf(card.text)}
          <li>
            <button
              type="button"
              class="spot-note note-face"
              data-testid="spotlight-card"
              data-owner={card.owner}
              data-note={card.noteId}
              data-note-id={card.noteId}
              aria-pressed={picked === card.owner}
              disabled={!facilitating}
              style:background={inkOfCard(card, view.roster)}
              style:--tilt="{tiltOf(card.noteId)}deg"
              {@attach paper(picked === card.owner)}
              onclick={() => (picked = picked === card.owner ? null : card.owner)}
            >
              {#if cardSymbols !== null}
                <span class="note-text symbol-text">
                  <span class="symbol-glyphs" aria-hidden="true">
                    {#each cardSymbols as symbol, symbolIndex (symbolIndex)}
                      <span>{symbol}</span>
                    {/each}
                  </span>
                  <span class="sr-only">{card.text}</span>
                </span>
              {:else}
                <span class="note-text">{card.text}</span>
              {/if}
              <span class="note-foot">
                <span class="note-author">{card.ownerName}</span>
              </span>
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
    {:else if client === undefined}
      {#if facilitating}
        {@render clientPicker(stage.round)}
      {:else}
        <p class="spot-line" data-testid="spotlight-pick-status">No client this round.</p>
      {/if}
    {:else}
      <p class="spot-line" data-testid="spotlight-pick-status">
        {nameOf(client)} is choosing consultants.
      </p>
    {/if}
    {#if client !== undefined || consultants.length > 0}
      {@render table()}
    {/if}
  {:else if stage.kind === 'share' || stage.kind === 'consult' || stage.kind === 'takeaways'}
    {#if client !== undefined || consultants.length > 0}
      {@render table()}
    {/if}
    {#if client === undefined}
      {#if facilitating}
        {@render clientPicker(stage.round)}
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
            roster={view.roster}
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
          {nameOf(client)} is sharing their takeaways.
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
  {:else if stage.kind === 'other'}
    <section class="seat-frame" data-testid="spotlight-question-frame">
      {#if currentQuestion !== undefined}
        {@const questionSymbols = symbolsOf(currentQuestion.text)}
        <div
          class="seat-question note-face"
          data-testid="spotlight-question"
          data-note={currentQuestion.noteId}
          data-note-id={currentQuestion.noteId}
          style:background={inkOfCard(currentQuestion, view.roster)}
          style:--tilt="{tiltOf(currentQuestion.noteId)}deg"
        >
          {#if questionSymbols !== null}
            <p class="note-text symbol-text">
              <span class="symbol-glyphs" aria-hidden="true">
                {#each questionSymbols as symbol, symbolIndex (symbolIndex)}
                  <span>{symbol}</span>
                {/each}
              </span>
              <span class="sr-only">{currentQuestion.text}</span>
            </p>
          {:else}
            <p class="note-text">{currentQuestion.text}</p>
          {/if}
          <footer class="note-foot">
            <span class="note-author">{currentQuestion.ownerName}</span>
          </footer>
        </div>
      {/if}
      {#if view.canFacilitate}
        {@render questionForm()}
      {:else if currentQuestion === undefined}
        <p class="spot-line" data-testid="spotlight-question-waiting">No question framed yet.</p>
      {/if}
      {@render questionCarried()}
    </section>
  {:else if stage.kind === 'satellites'}
    {#if client === undefined}
      {#if facilitating}
        {@render clientPicker(stage.round)}
      {:else}
        <p class="spot-line" data-testid="spotlight-satellites-line">No client this round.</p>
      {/if}
    {:else if view.role === 'observer' && view.myGroup !== null}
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

  {#if stage.round > 0 || stage.kind === 'reflect'}
    {#if ownChallenge !== undefined && !(clientChallengeOnStage && ownChallenge.owner === clientChallenge?.owner)}
      {@const ownChallengeSymbols = symbolsOf(ownChallenge.text)}
      <section class="spot-pad" data-testid="spotlight-your-challenge">
        <div class="prompt-stack">
          <ZonePrompt
            structureId={view.structureId}
            groupId="challenge:mine"
            label="Your challenge"
            count={1}
            noun="card"
            answers={false}
          />
          <article
            class="note-face panel-note spot-mine"
            data-testid="spotlight-challenge-card"
            data-note={ownChallenge.noteId}
            data-note-id={ownChallenge.noteId}
            style:background={inkOfCard(ownChallenge, view.roster)}
            style:--tilt="{tiltOf(ownChallenge.noteId)}deg"
          >
            {#if ownChallengeSymbols !== null}
              <p class="note-text symbol-text">
                <span class="symbol-glyphs" aria-hidden="true">
                  {#each ownChallengeSymbols as symbol, symbolIndex (symbolIndex)}
                    <span>{symbol}</span>
                  {/each}
                </span>
                <span class="sr-only">{ownChallenge.text}</span>
              </p>
            {:else}
              <p class="note-text">{ownChallenge.text}</p>
            {/if}
            <footer class="note-foot">
              <span class="note-author">{ownChallenge.ownerName}</span>
            </footer>
          </article>
        </div>
      </section>
    {/if}
    {#if earlierAdvice.length > 0}
      <section class="spot-pad" data-testid="spotlight-earlier-advice">
        <div class="prompt-stack">
          <ZonePrompt
            structureId={view.structureId}
            groupId="advice:mine"
            label="Your earlier advice"
            count={earlierAdvice.length}
            noun="card"
            answers={false}
          />
          <NoteBoard
            cards={earlierAdvice}
            {ownPeerId}
            roster={view.roster}
            stepId={view.stepId}
            readOnly
            testId="spotlight-earlier-advice-board"
          />
        </div>
      </section>
    {/if}
    {#if earlierTakeaways.length > 0}
      <section class="spot-pad" data-testid="spotlight-earlier-takeaways">
        <div class="prompt-stack">
          <ZonePrompt
            structureId={view.structureId}
            groupId="takeaways:mine"
            label="Your earlier takeaways"
            count={earlierTakeaways.length}
            noun="card"
            answers={false}
          />
          <NoteBoard
            cards={earlierTakeaways}
            {ownPeerId}
            roster={view.roster}
            stepId={view.stepId}
            readOnly
            testId="spotlight-earlier-takeaways-board"
          />
        </div>
      </section>
    {/if}
    {#if earlierObservations.length > 0}
      <section class="spot-pad" data-testid="spotlight-earlier-observations">
        <div class="prompt-stack">
          <ZonePrompt
            structureId={view.structureId}
            groupId="observations:mine"
            label="Your earlier observations"
            count={earlierObservations.length}
            noun="card"
            answers={false}
          />
          <NoteBoard
            cards={earlierObservations}
            {ownPeerId}
            roster={view.roster}
            stepId={view.stepId}
            readOnly
            testId="spotlight-earlier-observations-board"
          />
        </div>
      </section>
    {/if}
  {/if}
</div>

<style>
  .spot {
    display: flex;
    flex-direction: column;
    gap: clamp(0.6rem, 2cqh, 1rem);
    /* Size to content so a pad or the ring never spills out of the frame; the stage scrolls. */
    height: auto;
    min-height: 100%;
    width: 100%;
    min-width: 0;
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
  .spot-carried {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    font-size: 0.875rem;
  }
  .spot-carried p {
    margin: 0;
  }
  .spot-carried-card {
    opacity: 0.95;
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
    border-radius: var(--radius-field, 0.625rem);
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
    font-size: 1.125rem;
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
  /* The list item owns the note's width, so the button's 100% never collapses to its text. */
  .spot-cards > li {
    width: min(100%, var(--note-w));
    max-width: 100%;
  }
  /* A volunteer's challenge as a shared paper note. */
  .spot-note {
    width: 100%;
    max-width: none;
    min-height: var(--note-min-h);
    border: 0;
    font: inherit;
    text-align: left;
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
  .spot-picker {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.4rem;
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
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 4.5rem;
    padding: 0.35rem 0.6rem;
    border: 1.5px dashed color-mix(in oklab, var(--color-base-content) 45%, transparent);
    border-radius: var(--radius-field, 0.625rem);
    color: color-mix(in oklab, var(--color-base-content) 75%, transparent);
    font-size: 0.75rem;
    white-space: nowrap;
  }
  .spot-challenge {
    position: absolute;
    left: 50%;
    top: 46%;
    translate: -50% -50%;
    width: min(16rem, 60%);
  }
  .spot-mine {
    width: min(100%, var(--note-w));
    min-height: var(--note-min-h);
  }
  .spot-pad {
    display: flex;
    flex: none;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }
  /* A pad's board holds at least one note plus its composer; a pad never collapses or spills. */
  .spot-pad :global(.board-frame) {
    flex: none;
    height: auto;
    min-height: var(--note-min-h);
  }
  .spot-pad :global(.board-frame) :global(.board-wrap) {
    flex: none;
  }
  .spot-pad :global(.board-frame) :global(.note-board) {
    flex: none;
    min-height: var(--note-min-h);
    overflow: visible;
  }
  .spot-pad > .prompt-stack {
    flex: none;
    min-height: 0;
  }
  .spot[data-column] {
    height: auto;
  }
  .spot[data-column] .spot-cards > li,
  .spot[data-column] .spot-note,
  .spot[data-column] .spot-mine {
    width: min(100%, var(--note-col-w));
    min-height: var(--note-col-min-h);
  }
  .spot[data-column] .spot-note {
    width: 100%;
  }
  .spot[data-column] .spot-pad {
    flex: none;
    min-height: 0;
  }
  .spot-observers {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
  }
  .seat-mode,
  .seat-frame {
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
  }
  .seat-question {
    align-self: center;
    max-width: 34rem;
  }
  .seat-question p {
    margin: 0;
  }
  .seat-brought {
    align-self: center;
    width: min(100%, 34rem);
    font-size: 0.875rem;
  }
  .seat-brought summary {
    cursor: pointer;
    padding: 0.35rem 0.65rem;
    border-radius: var(--radius-field, 0.625rem);
    background: color-mix(in oklab, var(--color-base-content) 8%, transparent);
    color: color-mix(in oklab, var(--color-base-content) 80%, transparent);
  }
  .seat-brought-list {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    margin: 0.35rem 0 0;
    padding: 0;
    list-style: none;
  }
  .seat-brought-card {
    opacity: 0.95;
  }
  .seat-prompt {
    margin: 0;
    align-self: center;
    max-width: 42rem;
    padding: 0.4rem 0.8rem;
    border-radius: var(--radius-field, 0.625rem);
    background: color-mix(in oklab, var(--color-accent) 18%, var(--color-base-200));
    text-align: center;
    font-size: 0.875rem;
  }
  .seat-ring {
    position: relative;
    flex: 1 1 16rem;
    width: min(100%, 44rem);
    min-height: 15rem;
    margin-inline: auto;
  }
  .seat-chair,
  .seat-empty {
    position: absolute;
    translate: -50% -50%;
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    gap: 0.15rem;
    max-width: 11rem;
    padding: 0.45rem 0.7rem;
    border-radius: var(--radius-field, 0.625rem);
    text-align: center;
    font-size: 0.875rem;
    font-weight: 600;
  }
  .seat-chair {
    border: 1.5px solid var(--color-base-content);
    background: var(--color-base-200);
  }
  .seat-chair.mine {
    background: var(--color-base-content);
    color: var(--color-base-100);
  }
  .seat-chair.mine .btn {
    color: var(--color-base-100);
  }
  .seat-empty {
    border: 1.5px dashed color-mix(in oklab, var(--color-base-content) 45%, transparent);
    color: color-mix(in oklab, var(--color-base-content) 65%, transparent);
    font-weight: 400;
  }
  .seat-name {
    overflow-wrap: anywhere;
  }
  .seat-you {
    font-size: 0.75rem;
    font-weight: 700;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    opacity: 0.8;
  }
  .seat-question-form {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.5rem;
    width: min(100%, 40rem);
    margin-inline: auto;
  }
  /* On a phone the open circle is compact and the observations board takes its natural height,
     so the stage scrolls as one region and the notes are readable above the dock. */
  @media (max-width: 47.99rem) {
    .spot[data-stage='open-seats'] {
      height: auto;
      min-height: 100%;
    }
    .spot[data-stage='open-seats'] .seat-mode {
      flex: none;
      min-height: 0;
    }
    .spot[data-stage='open-seats'] .seat-ring {
      flex: none;
      height: clamp(9rem, 30cqh, 15rem);
      min-height: 0;
    }
    .spot[data-stage='open-seats'] .spot-pad {
      flex: none;
      min-height: 0;
    }
    .spot[data-stage='open-seats'] .spot-pad :global(.board-frame) {
      flex: none;
      height: auto;
    }
    .spot[data-stage='open-seats'] .spot-pad :global(.board-wrap) {
      flex: none;
    }
    .spot[data-stage='open-seats'] .spot-pad :global(.note-board) {
      flex: none;
      min-height: 7rem;
      overflow: visible;
    }
  }
</style>
