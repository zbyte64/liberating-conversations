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
  import { colorIndexOf, NOTE_COLORS } from '#lib/surfaces/board';
  import { autoList, shuffle } from '#lib/surfaces/motion';
  import { arrivals } from '#lib/surfaces/motion-kind';

  type Props = SurfaceProps;

  let { view, ownPeerId, onSaveNote, onEditNote, onMoveNote, onDeleteNote }: Props = $props();

  /** The people this person is with in this round. */
  const partners = $derived(
    view.roster.filter(
      (member) =>
        member.peer !== ownPeerId && (view.myGroup?.members.includes(member.peer) ?? false),
    ),
  );

  const ownName = $derived(view.roster.find((member) => member.peer === ownPeerId)?.name ?? 'You');

  /** The step's participant notes, when it collects any (speech-first otherwise). */
  const notesId = $derived(
    view.artifacts.find((artifact) => artifact.kind === 'notes' && artifact.scope === 'participant')
      ?.artifactId,
  );
  const cards = $derived(
    view.myNotesBoard.filter((card) => notesId !== undefined && card.artifactId === notesId),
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

  // The round just changed: a short-lived banner, cleared by a timer the effect owns.
  let previousRound = 0;
  let finding = $state(false);
  $effect(() => {
    const round = view.round;
    if (round === previousRound) return;
    if (round <= previousRound) {
      previousRound = round;
      return;
    }
    previousRound = round;
    if (view.rounds <= 1) return;
    finding = true;
    const timer = setTimeout(() => {
      finding = false;
    }, 2_500);
    return () => clearTimeout(timer);
  });
</script>

<section class="surface partner-card" data-testid="partner-card" aria-labelledby="partner-heading">
  <h3 id="partner-heading" class="sr-only">With you now</h3>

  {#if finding}
    <p class="banner" role="status" data-testid="finding-partner">
      Round {view.round} — finding your next partner…
    </p>
  {/if}

  <div class="pair-stage" bind:this={stage}>
    <div class="seat me" style:background={NOTE_COLORS[colorIndexOf(ownPeerId)]} bind:this={mySeat}>
      <span data-testid="partner-me">{ownName}</span>
    </div>
    <!-- The time is the room's top line; between the two seats only the conversation. -->
    <span
      class="h-0.5 w-[clamp(1.5rem,6cqi,4rem)] rounded-full bg-base-content/40"
      aria-hidden="true"
    ></span>
    {#if partners.length > 0}
      {#each partners as partner (partner.peer)}
        <div
          class="seat them"
          data-testid="partner-name"
          data-peer={partner.peer}
          style:background={NOTE_COLORS[colorIndexOf(partner.peer)]}
        >
          <span>{partner.name}</span>
        </div>
      {/each}
    {:else}
      <p class="partner-none" data-testid="partner-none">You are on your own for now.</p>
    {/if}
  </div>

  <p class="sr-only" data-testid="partner-round">
    Round <span data-testid="partner-round-number">{view.round}</span> of
    <span data-testid="partner-round-count">{view.rounds}</span>
  </p>

  {#if view.trail.length > 0}
    <ol class="trail" data-testid="connection-trail" aria-label="Already met" {@attach autoList}>
      {#each view.trail as entry (entry.partner)}
        <li
          class="trail-chip"
          data-testid="trail-entry"
          style:background={NOTE_COLORS[colorIndexOf(entry.partner)]}
        >
          {entry.partnerName}
        </li>
      {/each}
    </ol>
  {/if}

  {#if notesId}
    <NoteBoard
      {cards}
      {ownPeerId}
      stepId={view.stepId}
      testId="partner-board"
      composerPlaceholder="What partners told me… Enter to post"
      emptyText="Anything worth remembering from the conversation."
      onAdd={(text) => onSaveNote(notesId, text)}
      onEdit={(card, text) => onEditNote(card.artifactId, card.noteId, text)}
      onMove={(card, x, y) => onMoveNote(card.artifactId, card.noteId, x, y)}
      onDelete={(card) => onDeleteNote(card.artifactId, card.noteId)}
    />
  {/if}
</section>
