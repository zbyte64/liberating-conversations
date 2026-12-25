<script lang="ts">
  // The partner card (Phase 7 reopen): sitting down with someone.
  //
  // The partner's presence front and center — two color tiles facing each other — the round
  // timer as a ring around the pair, and the connection trail as a thread of partner chips
  // that grows each round. Between rounds, a brief shuffle: the new partner's tile slides in
  // beside mine (Motion), and the trail eases its new chip in (auto-animate). Speech-first: a
  // composer only when the step collects notes.

  import type { SurfaceProps } from '#lib/surfaces/props';
  import NoteBoard from '#lib/surfaces/NoteBoard.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { audienceCue } from '#lib/surfaces/audience';
  import { colorIndexOf, NOTE_COLORS } from '#lib/surfaces/board';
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

  /** The step's participant notes, when it collects any (speech-first otherwise). */
  const notesId = $derived(
    view.artifacts.find((artifact) => artifact.kind === 'notes' && artifact.scope === 'participant')
      ?.artifactId,
  );
  const cards = $derived(
    view.myNotesBoard.filter((card) => notesId !== undefined && card.artifactId === notesId),
  );
  const column = $derived(viewPrefs.column);
  const notesLabel = $derived(
    view.artifacts.find((artifact) => artifact.artifactId === notesId)?.label ?? 'Notes',
  );
  /** Phones and the column view have no Enter habit; keep the hint to the artifact. */
  const notesPlaceholder = $derived(
    column ? 'What partners told me…' : 'What partners told me… Enter to post',
  );

  let mySeat = $state<HTMLDivElement | null>(null);
  let stage = $state<HTMLDivElement | null>(null);
  const partnersSeen = arrivals();

  // A new partner is the state change: their tile slides in and settles beside mine.
  $effect(() => {
    const fresh = new Set(partnersSeen(partners.map((partner) => partner.peer)));
    if (fresh.size === 0 || stage === null) return;
    shuffle(
      mySeat,
      [...stage.querySelectorAll<HTMLElement>('[data-peer]')].filter((seat) =>
        fresh.has(seat.dataset['peer'] ?? ''),
      ),
    );
  });
</script>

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

  <div class="pair-stage" class:trio bind:this={stage}>
    <div
      class="seat me"
      style:background={NOTE_COLORS[colorIndexOf(ownPeerId, view.roster)]}
      bind:this={mySeat}
    >
      <span data-testid="partner-me">{ownName}</span>
    </div>
    <!-- The time is the room's top line; between each pair of seats only the conversation. -->
    {#each partners as partner (partner.peer)}
      <span
        class="pair-link h-0.5 w-[clamp(1.5rem,6cqi,4rem)] rounded-full bg-base-content/40"
        aria-hidden="true"
      ></span>
      <div
        class="seat them"
        data-testid="partner-name"
        data-peer={partner.peer}
        style:background={NOTE_COLORS[colorIndexOf(partner.peer, view.roster)]}
      >
        <span>{partner.name}</span>
      </div>
    {:else}
      <p class="partner-none" data-testid="partner-none">You are on your own for now.</p>
    {/each}
  </div>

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
  /* The pair stage grows to fill the board but never shrinks below its seats, so wrapped seats
   * cannot spill over the note board's caption. */
  .pair-stage {
    flex: 1 0 auto;
    min-height: 0;
  }
  /* A trio shares one row on a board: every seat is joined to the next, and no connector is
     left dangling at the end of a wrapped row. */
  @media (min-width: 48rem) {
    .partner-card:not([data-column]) .pair-stage {
      flex-wrap: nowrap;
    }
    /* Three connected tiles share the row, so they keep a less towering height. */
    .partner-card:not([data-column]) .pair-stage.trio .seat {
      min-height: clamp(7rem, 24cqh, 13rem);
    }
  }
  .partner-card[data-column] .pair-stage {
    flex: none;
    flex-direction: column;
    align-items: stretch;
  }
  .partner-card[data-column] .pair-link {
    align-self: center;
    width: 0.125rem;
    height: 1.25rem;
  }
  .partner-card[data-column] .seat {
    flex: none;
    width: 100%;
    min-width: 0;
    min-height: 5.5rem;
    padding: 0.85rem;
    font-size: 1.5rem;
  }
  /* On a phone the seats stack inside the card at a sane height. */
  @media (max-width: 47.99rem) {
    .pair-stage {
      gap: 0.5rem;
    }
    .seat {
      flex: 1 1 100%;
      min-width: 0;
      min-height: 5.5rem;
      padding: 0.85rem;
      font-size: 1.5rem;
    }
    .partner-card:not([data-column]) .pair-link {
      width: 0.125rem;
      height: 1.25rem;
    }
    .partner-card :global(.board-frame) {
      min-height: 9rem;
    }
  }
</style>
