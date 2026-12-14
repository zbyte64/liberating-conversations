<script lang="ts">
  // The Troika Consulting seat map (Phase 8; contract §3). The room sits round a table, one chair
  // per member, the client's marked. The client's challenge lies on the table; in consult the
  // client's chair turns its back (Motion, or an instant flash under reduced motion). The ideas
  // pad is the consultants' alone until the turn-back; each person's takeaways are private. The
  // phase logic lives in `troika.ts`; the pads are `NoteBoard`s.
  import { colorIndexOf, NOTE_COLORS, tiltOf, type BoardCard } from './board';
  import Chair from './Chair.svelte';
  import NoteBoard from './NoteBoard.svelte';
  import { paper } from './motion';
  import { asCard, type SurfaceProps } from './props';
  import { PHASE_LABEL, PHASES, phaseOf, seatsOf, type Seat } from './troika';

  let { view, ownPeerId, onSaveNote, onEditNote, onMoveNote, onDeleteNote }: SurfaceProps =
    $props();

  const phase = $derived(phaseOf(view.stepId));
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
  const ideas = $derived(
    view.artifacts.flatMap((value) => {
      const card = asCard(value);
      return value.artifactId === 'ideas' && card !== null && members.includes(card.owner)
        ? [card]
        : [];
    }),
  );
  const takeaways = $derived(
    view.artifacts.flatMap((value) => {
      const card = asCard(value);
      return value.artifactId === 'takeaways' && card !== null && card.owner === ownPeerId
        ? [card]
        : [];
    }),
  );
</script>

{#snippet table(list: readonly Seat[], mini: boolean)}
  <div class="table" class:mini data-testid={mini ? 'troika-group' : 'troika-table'}>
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
        class="challenge"
        data-testid="troika-challenge"
        style:background={NOTE_COLORS[colorIndexOf(challenge.owner)]}
        style:--tilt="{tiltOf(challenge.owner)}deg"
        {@attach paper(false)}
      >
        {challenge.text}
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

<div class="troika" data-testid="troika-seats">
  {#if phase !== null}
    <ol class="phases" aria-label="Round phase" data-testid="troika-phase" data-phase={phase}>
      {#each PHASES as name (name)}
        <li aria-current={name === phase ? 'step' : undefined} class:current={name === phase}>
          {PHASE_LABEL[name]}
        </li>
      {/each}
    </ol>
  {/if}

  {#if facilitating && (view.myGroup === null || view.groups.length > 1)}
    <div class="grid" data-testid="troika-grid">
      {#each groups as group, index (group.id)}
        <section class="group" data-testid="troika-group-card">
          <h3>Group {index + 1}</h3>
          {@render table(group.seats, true)}
        </section>
      {/each}
    </div>
  {/if}
  {#if view.role === 'waiting'}
    <p class="calm" data-testid="troika-waiting">Your group has finished its rounds.</p>
  {:else if view.role === undefined || phase === null}
    <!-- Not in a trio this round: nothing to seat. -->
  {:else}
    {@render table(seats, false)}

    {#if view.role === 'client' && phase === 'consult'}
      <p class="calm" data-testid="troika-listening">
        Listening — turn your camera off and mute. The consultants are talking about your challenge.
      </p>
      {@render pad(
        'takeaways',
        takeaways,
        'troika-takeaways',
        false,
        'Your takeaways stay private.',
      )}
    {:else if view.role === 'client' && phase === 'takeaways'}
      <p class="line">Turn back. Keep what matters.</p>
      {@render pad('ideas', ideas, 'troika-ideas', true, 'No ideas were written.')}
      {@render pad(
        'takeaways',
        takeaways,
        'troika-takeaways',
        false,
        'Your takeaways stay private.',
      )}
    {:else if view.role === 'client'}
      <p class="line">
        {phase === 'questions'
          ? 'Answer what you can. Your consultants are asking to understand.'
          : 'Present your challenge. Your consultants are listening.'}
      </p>
    {:else if phase === 'consult'}
      {@render pad(
        'ideas',
        ideas,
        'troika-ideas',
        false,
        'No ideas yet. Write one for the client.',
      )}
    {:else if phase === 'takeaways'}
      <p class="line">Your client is sharing what they found most valuable.</p>
      {@render pad('ideas', ideas, 'troika-ideas', true, 'No ideas were written.')}
    {:else}
      <p class="line">
        {phase === 'questions'
          ? 'Ask to understand. No advice yet.'
          : 'Listen. Questions come next.'}
      </p>
    {/if}
  {/if}
</div>

<style>
  .troika {
    display: grid;
    gap: 1rem;
    min-width: 0;
  }
  .phases {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.5rem 1.25rem;
    margin: 0;
    padding: 0;
    list-style: none;
    color: var(--muted);
    font-size: 0.9rem;
  }
  .phases li {
    padding-bottom: 0.2rem;
    border-bottom: 2px solid transparent;
  }
  .phases li.current {
    color: inherit;
    border-bottom-color: var(--accent);
  }
  .table {
    position: relative;
    width: min(100%, 20rem);
    aspect-ratio: 1;
    margin: 0 auto;
    border-radius: 50%;
    background: color-mix(in srgb, var(--surface) 92%, var(--muted));
  }
  .table.mini {
    width: 9rem;
  }
  .challenge {
    position: absolute;
    left: 50%;
    top: 50%;
    translate: -50% -50%;
    rotate: var(--tilt, 0deg);
    width: 9rem;
    padding: 0.6rem 0.7rem;
    border-radius: 2px;
    color: #1d1b20;
    font-size: 0.95rem;
    overflow-wrap: anywhere;
  }
  .grid {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 1rem;
  }
  .group {
    display: grid;
    justify-items: center;
    gap: 0.4rem;
    min-width: 0;
  }
  .group h3 {
    margin: 0;
    font-size: 0.9rem;
  }
  .calm,
  .line {
    margin: 0;
    max-width: 40ch;
    margin-inline: auto;
    text-align: center;
    color: var(--muted);
  }
</style>
