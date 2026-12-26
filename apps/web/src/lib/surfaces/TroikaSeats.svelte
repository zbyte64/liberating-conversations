<script lang="ts">
  // The Troika Consulting seat map (Phase 8; contract §3). The room sits round a table, one chair
  // per member, the client's marked. The client's challenge lies on the table; in consult the
  // client's chair turns its back (Motion, or an instant flash under reduced motion). The ideas
  // pad is the consultants' alone until the turn-back; each person's takeaways are private. The
  // phase logic lives in `troika.ts`; the pads are `NoteBoard`s.
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import NoteReactions from '#lib/notes/NoteReactions.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import NoteText from '#lib/artifact-panels/NoteText.svelte';
  import { NoteExpansion } from '#lib/artifact-panels/note-expansion';
  import { noteTarget } from '#lib/prompt-answers';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { audienceCue } from './audience';
  import { inkOfCard, tiltOf, type BoardCard } from './board';
  import Chair from './Chair.svelte';
  import NoteBoard from './NoteBoard.svelte';
  import { paper } from './motion';
  import { asCard, type SurfaceProps } from './props';
  import { inRound } from './spotlight';
  import { PHASE_LABEL, PHASES, phaseOf, roundOf, seatsOf, type Seat } from './troika';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  let { view, ownPeerId }: SurfaceProps = $props();

  const column = $derived(viewPrefs.column);
  /** A long challenge shows its first lines inside the ring; "Read all of it" opens the rest. */
  const expansion = new NoteExpansion();
  const phase = $derived(phaseOf(view.stepId));
  /** In a trio this round, with a phase to play. */
  const seated = $derived(view.role !== 'waiting' && view.role !== undefined && phase !== null);
  const labelFor = (artifactId: string): string =>
    view.artifacts.find((value) => value.artifactId === artifactId)?.label ?? artifactId;
  const nameOf = (peer: string): string =>
    view.roster.find((entry) => entry.peer === peer)?.name ?? '';
  const members = $derived(view.myGroup?.members ?? []);
  const seats = $derived(
    seatsOf(
      members.map((peer) => ({ peer, name: nameOf(peer) })),
      view.clientOf,
    ),
  );
  const facilitating = $derived(view.canFacilitate);
  const groups = $derived(
    view.groups.map((group) => ({
      id: group.id,
      seats: seatsOf(
        group.members.map((peer) => ({ peer, name: nameOf(peer) })),
        group.client,
      ),
    })),
  );

  const challenge = $derived(
    view.artifacts.find(
      (value) => value.artifactId === 'challenge' && value.owner === view.clientOf,
    ),
  );
  const round = $derived(roundOf(view.stepId) ?? 0);
  const allIdeas = $derived(
    view.artifacts.flatMap((value) => {
      const card = asCard(value);
      return value.artifactId === 'ideas' && card !== null && members.includes(card.owner)
        ? [card]
        : [];
    }),
  );
  const ideas = $derived(inRound(allIdeas, round));
  /** My ideas from earlier rounds, read-only: a carried pad never loses what I wrote. */
  const earlierIdeas = $derived(
    view.artifacts
      .flatMap((value) => {
        const card = asCard(value);
        return value.artifactId === 'ideas' && card !== null && card.owner === ownPeerId
          ? [card]
          : [];
      })
      .filter((card) => !ideas.some((shown) => shown.noteId === card.noteId)),
  );
  const allTakeaways = $derived(
    view.artifacts.flatMap((value) => {
      const card = asCard(value);
      return value.artifactId === 'takeaways' && card !== null && card.owner === ownPeerId
        ? [card]
        : [];
    }),
  );
  const takeaways = $derived(inRound(allTakeaways, round));
  /** My takeaways from earlier rounds stay mine, read-only on every later phase. */
  const earlierTakeaways = $derived(
    allTakeaways.filter((card) => !takeaways.some((shown) => shown.noteId === card.noteId)),
  );
  /** My own challenge, shown when it is not the one lying on the table for the room. */
  const ownChallenge = $derived(
    view.artifacts.find(
      (value) =>
        value.artifactId === 'challenge' && value.owner === ownPeerId && value.text.trim() !== '',
    ),
  );
</script>

{#snippet table(list: readonly Seat[], mini: boolean)}
  <div class="troika-ring" class:mini data-testid={mini ? 'troika-group' : 'troika-table'}>
    {#each list as seat (seat.peer)}
      <Chair
        label={seat.label}
        isClient={seat.isClient}
        turned={phase === 'consult'}
        {mini}
        x={seat.x}
        y={seat.y}
        testId="troika-chair"
      />
    {/each}
    {#if !mini && challenge !== undefined && challenge.text !== ''}
      <div
        class="troika-challenge note-face placed"
        data-testid="troika-challenge"
        data-note={challenge.noteId ?? challenge.owner}
        data-note-id={challenge.noteId ?? challenge.owner}
        style:background={inkOfCard(challenge, view.roster)}
        style:--tilt="{tiltOf(challenge.noteId ?? challenge.owner)}deg"
        {@attach paper(false)}
      >
        <NoteText
          text={challenge.text}
          expandKey={challenge.noteId ?? challenge.owner}
          {expansion}
        />
        <footer class="note-foot">
          <span class="note-author">{challenge.ownerName}</span>
          {#if challenge.noteId !== undefined}
            <NoteReactions
              target={noteTarget(challenge.noteId)}
              about={`${challenge.ownerName}'s challenge`}
            />
          {/if}
        </footer>
      </div>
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
  <section class="troika-pad" data-testid={testId}>
    <div class="prompt-stack">
      <ZonePrompt
        structureId={view.structureId}
        groupId={artifactId}
        label={labelFor(artifactId)}
        count={cards.length}
        noun="card"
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

<div class="troika" data-testid="troika-seats" data-column={column ? '' : undefined}>
  {#if phase !== null}
    <ol
      class="troika-phases"
      aria-label="Round phase"
      data-testid="troika-phase"
      data-phase={phase}
    >
      {#each PHASES as name (name)}
        <li aria-current={name === phase ? 'step' : undefined} class:current={name === phase}>
          {PHASE_LABEL[name]}
        </li>
      {/each}
    </ol>
  {/if}

  {#if facilitating && (view.myGroup === null || view.groups.length > 1)}
    <div class="troika-groups" data-testid="troika-grid">
      {#each groups as group, index (group.id)}
        <section class="troika-cell" data-testid="troika-group-card">
          <h2 class="label-caps">Group {index + 1}</h2>
          {@render table(group.seats, true)}
        </section>
      {/each}
    </div>
  {/if}
  <!-- The table and what it reads (scene-main), the pad this person writes on and their own
       cards (scene-side): side by side on a wide board (surfaces-core.css `.scene-split`). -->
  <div class="scene-split">
    <div class="scene-main">
      {#if view.role === 'waiting'}
        <p class="troika-line" data-testid="troika-waiting">Your group has finished its rounds.</p>
      {:else if !seated}
        <!-- Not in a trio this round: nothing to seat. -->
      {:else}
        {@render table(seats, false)}

        {#if view.role === 'client' && phase === 'consult'}
          <p class="troika-line" data-testid="troika-listening">
            Listening — turn your camera off and mute. The consultants are talking about your
            challenge.
          </p>
        {:else if view.role === 'client' && phase === 'takeaways'}
          <p class="troika-line">Turn back. Keep what matters.</p>
          {@render pad('ideas', ideas, 'troika-ideas', true, 'No ideas were written.')}
        {:else if view.role === 'client'}
          <p class="troika-line">
            {phase === 'questions'
              ? 'Answer what you can. Your consultants are asking to understand.'
              : 'Present your challenge. Your consultants are listening.'}
          </p>
        {:else if phase === 'consult'}
          <!-- The consultants' pad is the side's. -->
        {:else if phase === 'takeaways'}
          <p class="troika-line">Your client is sharing what they found most valuable.</p>
          {@render pad('ideas', ideas, 'troika-ideas', true, 'No ideas were written.')}
        {:else}
          <p class="troika-line">
            {phase === 'questions'
              ? 'Ask to understand. No advice yet.'
              : 'Listen. Questions come next.'}
          </p>
        {/if}
      {/if}
    </div>

    <div class="scene-side">
      {#if seated && view.role === 'client' && (phase === 'consult' || phase === 'takeaways')}
        {@render pad(
          'takeaways',
          takeaways,
          'troika-takeaways',
          false,
          'Your takeaways stay private.',
        )}
      {:else if seated && view.role !== 'client' && phase === 'consult'}
        {@render pad(
          'ideas',
          ideas,
          'troika-ideas',
          false,
          'No ideas yet. Write one for the client.',
        )}
      {/if}

      {#if ownChallenge !== undefined && !(challenge?.owner === ownPeerId && seated)}
        {@const ownChallengeSymbols = symbolsOf(ownChallenge.text)}
        <section class="troika-pad" data-testid="troika-your-challenge">
          <div class="prompt-stack">
            <ZonePrompt
              structureId={view.structureId}
              groupId="challenge:mine"
              label="Your challenge"
              count={1}
              noun="card"
            />
            <article
              class="note-face panel-note troika-mine"
              data-testid="troika-challenge-card"
              data-note={ownChallenge.noteId ?? ownChallenge.owner}
              data-note-id={ownChallenge.noteId ?? ownChallenge.owner}
              style:background={inkOfCard(ownChallenge, view.roster)}
              style:--tilt="{tiltOf(ownChallenge.noteId ?? ownChallenge.owner)}deg"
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
                {#if ownChallenge.noteId !== undefined}
                  <NoteReactions
                    target={noteTarget(ownChallenge.noteId)}
                    about={`${ownChallenge.ownerName}'s challenge`}
                  />
                {/if}
              </footer>
            </article>
          </div>
        </section>
      {/if}
      {#if earlierIdeas.length > 0}
        <section class="troika-pad" data-testid="troika-earlier-ideas">
          <div class="prompt-stack">
            <ZonePrompt
              structureId={view.structureId}
              groupId="ideas:mine"
              label="Your earlier ideas"
              count={earlierIdeas.length}
              noun="card"
            />
            <NoteBoard
              cards={earlierIdeas}
              {ownPeerId}
              roster={view.roster}
              stepId={view.stepId}
              readOnly
              testId="troika-earlier-ideas-board"
            />
          </div>
        </section>
      {/if}
      {#if earlierTakeaways.length > 0}
        <section class="troika-pad" data-testid="troika-earlier-takeaways">
          <div class="prompt-stack">
            <ZonePrompt
              structureId={view.structureId}
              groupId="takeaways:mine"
              label="Your earlier takeaways"
              count={earlierTakeaways.length}
              noun="card"
            />
            <NoteBoard
              cards={earlierTakeaways}
              {ownPeerId}
              roster={view.roster}
              stepId={view.stepId}
              readOnly
              testId="troika-earlier-takeaways-board"
            />
          </div>
        </section>
      {/if}
    </div>
  </div>
</div>

<style>
  .troika {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    /* Size to what the seat map and pads need: the stage scrolls rather than the pads
       spilling out of the frame over the disclosures below. */
    height: auto;
    min-height: 100%;
    width: 100%;
    min-width: 0;
    color: var(--color-base-content);
  }
  /* Above the pads, which come before the table on a narrow board (surfaces-core.css). */
  .troika-phases {
    order: -2;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.4rem 1.25rem;
    margin: 0;
    padding: 0;
    list-style: none;
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
    font-size: 0.875rem;
  }
  .troika-phases li {
    padding-bottom: 0.2rem;
    border-bottom: 2px solid transparent;
  }
  /* Amber marks "now": the phase the room is in. */
  .troika-phases li.current {
    color: var(--color-base-content);
    font-weight: 700;
    border-bottom-color: var(--color-accent);
  }
  /* The ring fills the height the pads leave; a mini ring is one group's table in the grid. */
  .troika-ring {
    position: relative;
    width: min(100%, 26rem, 58cqh);
    aspect-ratio: 1;
    margin: 0 auto;
    flex-shrink: 0;
    border-radius: 50%;
    border: 1.5px solid color-mix(in oklab, var(--color-base-content) 35%, transparent);
    background: var(--color-base-200);
  }
  .troika-ring.mini {
    width: 9rem;
  }
  .troika-challenge {
    position: absolute;
    left: 50%;
    top: 50%;
    translate: -50% -50%;
    width: 9rem;
  }
  /* The ring is a fixed circle: the card shows fewer lines so it stays inside the chairs,
     and "Read all of it" opens the rest (the type never shrinks). */
  .troika-challenge :global(.note-text.clamped) {
    -webkit-line-clamp: 4;
    line-clamp: 4;
  }
  .troika-groups {
    order: -2;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 1rem;
  }
  .troika-cell {
    display: grid;
    justify-items: center;
    gap: 0.4rem;
    min-width: 0;
  }
  .troika-cell h2 {
    margin: 0;
  }
  .troika-pad {
    display: flex;
    flex: none;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }
  /* A pad's board holds at least one note plus its composer; a pad never collapses or spills. */
  .troika-pad > .prompt-stack > :global(.board-frame) {
    flex: none;
    height: auto;
    min-height: var(--note-min-h);
  }
  .troika-pad > .prompt-stack > :global(.board-frame) :global(.board-wrap) {
    flex: none;
  }
  .troika-pad > .prompt-stack > :global(.board-frame) :global(.note-board) {
    flex: none;
    min-height: var(--note-min-h);
    overflow: visible;
  }
  .troika-pad > .prompt-stack {
    flex: none;
    min-height: 0;
  }
  .troika[data-column] {
    height: auto;
  }
  .troika[data-column] .troika-ring {
    width: min(100%, 22rem);
  }
  .troika[data-column] .troika-pad {
    flex: none;
    min-height: 0;
  }
  .troika-line {
    margin: 0;
    max-width: 40ch;
    margin-inline: auto;
    text-align: center;
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
</style>
