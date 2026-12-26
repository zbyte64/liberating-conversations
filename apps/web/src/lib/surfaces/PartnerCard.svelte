<script lang="ts">
  // The partner card (Phase 7 reopen): sitting down with someone.
  //
  // The pair, as what each of them brought: my answer from the step before and my partner's,
  // two stickies in our own inks joined by a line, each with its author's name in the foot (a
  // note-size name card for somebody who wrote nothing). The round's notes board sits under
  // them in the same frame, and the connection trail is a thread of partner chips that grows
  // each round. Between rounds, a brief shuffle: the new partner's sticky slides in beside
  // mine (Motion), and the trail eases its new chip in (auto-animate).

  import type { SurfaceProps } from '#lib/surfaces/props';
  import NoteBoard from '#lib/surfaces/NoteBoard.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import NoteText from '#lib/artifact-panels/NoteText.svelte';
  import NoteReactions from '#lib/notes/NoteReactions.svelte';
  import { noteTarget } from '#lib/prompt-answers';
  import { NoteExpansion } from '#lib/artifact-panels/note-expansion';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { audienceCue } from '#lib/surfaces/audience';
  import { colorIndexOf, inkOfCard, NOTE_COLORS, tiltOf } from '#lib/surfaces/board';
  import { autoList, shuffle } from '#lib/surfaces/motion';
  import { arrivals } from '#lib/surfaces/motion-kind';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  type Props = SurfaceProps;

  let { view, ownPeerId }: Props = $props();

  /** The people this person is with in this round. */
  const partners = $derived(
    view.roster.filter(
      (member) =>
        member.peer !== ownPeerId && (view.myGroup?.members.includes(member.peer) ?? false),
    ),
  );

  const ownName = $derived(view.roster.find((member) => member.peer === ownPeerId)?.name ?? 'You');

  /** The pairing for this round is not known yet (for example, a late arrival not yet seated). */
  const finding = $derived(view.rounds > 1 && view.myGroup === null);

  /** With an odd count the pairing makes one trio: say so plainly. */
  const trio = $derived(partners.length === 2);

  /** One person's latest answer from an earlier step, the card they bring to the pair. */
  function answerOf(peer: string) {
    for (const rung of [...view.priorRungs].reverse()) {
      if (rung.stepId === view.stepId) continue;
      const entry = rung.entries.findLast(
        (candidate) => candidate.owner === peer && candidate.text.trim() !== '',
      );
      if (entry !== undefined) return entry;
    }
    return undefined;
  }

  const myAnswer = $derived(answerOf(ownPeerId));
  const partnerAnswers = $derived(partners.map((partner) => answerOf(partner.peer)));
  /** The pair's answers, so the round's board does not draw the same note a second time. */
  const pairNotes = $derived(
    new Set(
      [myAnswer, ...partnerAnswers].flatMap((entry) =>
        entry?.noteId !== undefined ? [entry.noteId] : [],
      ),
    ),
  );
  const expansion = new NoteExpansion();

  /** The step's participant notes, when it collects any (speech-first otherwise). */
  const notesId = $derived(
    view.artifacts.find((artifact) => artifact.kind === 'notes' && artifact.scope === 'participant')
      ?.artifactId,
  );
  const cards = $derived(
    view.myNotesBoard.filter(
      (card) => notesId !== undefined && card.artifactId === notesId && !pairNotes.has(card.noteId),
    ),
  );
  const column = $derived(viewPrefs.column);
  /** The step's own label: a card carried in keeps the label of the step it was born in. */
  const notesLabel = $derived(
    view.artifacts.find(
      (artifact) =>
        artifact.artifactId === notesId && (artifact.bornStepId ?? artifact.stepId) === view.stepId,
    )?.declarationLabel ?? 'What partners told me',
  );
  /** Phones and the column view have no Enter habit; keep the hint to the artifact. */
  const notesPlaceholder = $derived(
    column ? 'What partners told me…' : 'What partners told me… Enter to post',
  );

  let stage = $state<HTMLDivElement | null>(null);
  const partnersSeen = arrivals();

  // A new partner is the state change: their sticky slides in and settles beside mine.
  $effect(() => {
    const fresh = new Set(partnersSeen(partners.map((partner) => partner.peer)));
    if (fresh.size === 0 || stage === null) return;
    shuffle(
      stage.querySelector<HTMLElement>('[data-seat="me"]'),
      [...stage.querySelectorAll<HTMLElement>('[data-seat="them"]')].filter((seat) =>
        fresh.has(seat.dataset['peer'] ?? ''),
      ),
    );
  });
</script>

{#snippet seat(
  peer: string,
  name: string,
  answer: ReturnType<typeof answerOf>,
  side: 'me' | 'them',
)}
  <article
    class="note-face panel-note pair-note"
    class:pair-name-card={answer === undefined}
    data-seat={side}
    data-peer={peer}
    data-note-id={answer?.noteId}
    style:background={inkOfCard({ owner: peer, ink: answer?.ink }, view.roster)}
    style:--tilt={answer?.noteId !== undefined ? `${tiltOf(answer.noteId)}deg` : '0deg'}
  >
    {#if answer !== undefined}
      <NoteText text={answer.text} expandKey={`pair:${peer}`} {expansion} />
      <footer class="note-foot">
        <span class="note-author" data-testid={side === 'me' ? 'partner-me' : 'partner-name'}>
          {name}
        </span>
        {#if answer.noteId !== undefined}
          <NoteReactions target={noteTarget(answer.noteId)} about={`${name}'s note`} />
        {/if}
      </footer>
    {:else}
      <p class="note-text pair-name" data-testid={side === 'me' ? 'partner-me' : 'partner-name'}>
        {name}
      </p>
      <footer class="note-foot"></footer>
    {/if}
  </article>
{/snippet}

<section
  class="surface partner-card"
  data-testid="partner-card"
  data-column={column ? '' : undefined}
  aria-labelledby="partner-heading"
>
  <h3 id="partner-heading" class="sr-only">With you now</h3>

  {#if finding}
    <p class="banner" role="status" data-testid="finding-partner">
      Round {view.round} — finding your next partner…
    </p>
  {/if}

  {#if trio}
    <p class="partner-trio" role="status" data-testid="partner-trio">You three meet this round.</p>
  {/if}

  {#snippet pair()}
    <div class="pair-stage" class:trio bind:this={stage}>
      {@render seat(ownPeerId, ownName, myAnswer, 'me')}
      <!-- The time is the room's top line; between each pair of seats only the conversation. -->
      {#each partners as partner, index (partner.peer)}
        <span class="pair-link" aria-hidden="true"></span>
        {@render seat(partner.peer, partner.name, partnerAnswers[index], 'them')}
      {:else}
        <p class="partner-none" data-testid="partner-none">You are on your own for now.</p>
      {/each}
    </div>
  {/snippet}

  <p class="sr-only" data-testid="partner-round">
    Round <span data-testid="partner-round-number">{view.round}</span> of
    <span data-testid="partner-round-count">{view.rounds}</span>
  </p>

  {#if view.trail.length > 0}
    <div class="trail-block">
      <p id="trail-label" class="trail-label label-caps" data-testid="trail-label">Already met</p>
      <ol
        class="trail"
        data-testid="connection-trail"
        aria-labelledby="trail-label"
        {@attach autoList}
      >
        {#each view.trail as entry (entry.partner)}
          <li
            class="trail-chip"
            data-testid="trail-entry"
            style:background={NOTE_COLORS[colorIndexOf(entry.partner, view.roster)]}
          >
            {entry.partnerName}
          </li>
        {/each}
      </ol>
    </div>
  {/if}

  {#if notesId}
    {@const audience = audienceCue(view, notesId)}
    <div class="prompt-stack">
      <ZonePrompt
        structureId={view.structureId}
        groupId={notesId}
        label={notesLabel}
        count={cards.length}
        noun="card"
      />
      {@render pair()}
      <NoteBoard
        {cards}
        {ownPeerId}
        roster={view.roster}
        stepId={view.stepId}
        stepKey={`${view.structureIndex}:${view.stepId}:${view.round}`}
        audience={audience.audience}
        audienceLabel={audience.label}
        testId="partner-board"
        composerArtifact={notesId}
        composerPlaceholder={notesPlaceholder}
        emptyText="Anything worth remembering from the conversation."
        onAdd={(text) => actions.saveNote(notesId, text)}
        onEdit={(card, text) =>
          actions.dispatch(build.editNote(card.artifactId, card.noteId, text))}
        onMove={(card, x, y) =>
          actions.dispatch(build.moveNote(card.artifactId, card.noteId, x, y))}
        onDelete={(card) => actions.dispatch(build.deleteNote(card.artifactId, card.noteId))}
      />
    </div>
  {:else}
    {@render pair()}
  {/if}
</section>

<style>
  .partner-trio {
    margin: 0;
    font-size: 1rem;
    font-weight: 600;
    text-align: center;
  }
  .trail-block {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }
  .trail-label {
    margin: 0;
    opacity: 0.75;
  }
  /* The pair's stickies are the board's own note size, joined by a short line; a trio shares
   * the row, and a narrow frame stacks them with the line turned upright. */
  .pair-stage {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-start;
    gap: 0.75rem;
    min-width: 0;
  }
  .pair-note {
    flex: none;
  }
  .pair-link {
    flex: none;
    width: clamp(1.5rem, 4cqi, 3rem);
    height: 0.125rem;
    border-radius: 999px;
    background: color-mix(in oklab, var(--color-base-content) 40%, transparent);
  }
  /* Somebody with no earlier answer: the same face, their name where the answer would be. */
  .pair-name {
    display: grid;
    flex: 1 1 auto;
    place-items: center;
    padding-right: 0;
    font-size: clamp(1.125rem, 2.4cqi, 1.5rem);
    font-weight: 700;
    text-align: center;
  }
  .pair-name-card {
    min-height: var(--note-min-h);
  }
  .partner-card[data-column] .pair-stage {
    flex-direction: column;
    align-items: stretch;
  }
  .partner-card[data-column] .pair-link {
    align-self: center;
    width: 0.125rem;
    height: 1rem;
  }
  @media (max-width: 47.99rem) {
    .partner-card:not([data-column]) .pair-link {
      width: 1rem;
    }
    /* On a phone the board and its composer come first and the pair follows, so the writing
       field stays above the fold however tall the stacked seats are. */
    .prompt-stack > .pair-stage {
      order: 1;
    }
  }
</style>
