<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
  import ArtifactPanels from '#lib/ArtifactPanels.svelte';

  // The partner card (Phase 7): the rotating-pairs step of Impromptu Networking.
  //
  // The screen answers the two questions a person has in a rotation — "who am I with now?" and
  // "who have I already met?" — from data the engine already keeps: `myGroup.members` for the
  // current pair, `trail` for the partnerships the rotation has recorded, `round`/`rounds` for
  // where the step is. Nothing here names a structure: the card reads the view.
  //
  // Between rounds the card says so, briefly: the engine moves the room to a fresh pairing while
  // people are still talking, so a banner ("finding your next partner") explains the gap for
  // two and a half seconds. It is CSS-animated and the animation is dropped for a reader who
  // asks for reduced motion.

  interface Props {
    readonly view: FlowView;
    readonly timeLeft: string;
    readonly ownPeerId: string;
    readonly onSaveNote: (artifactId: string, text: string) => void;
    readonly onVote: (options: { artifactId: string; forOwner: string; forId: string }) => void;
  }

  let { view, timeLeft, ownPeerId, onSaveNote, onVote }: Props = $props();

  let draft = $state('');

  /** The people this person is with in this round, by name. */
  const partners = $derived(
    view.roster.filter(
      (member) =>
        member.peer !== ownPeerId && (view.myGroup?.members.includes(member.peer) ?? false),
    ),
  );

  /** The step's participant notes, which the card writes into. */
  const notesId = $derived(
    view.artifacts.find((artifact) => artifact.kind === 'notes' && artifact.scope === 'participant')
      ?.artifactId,
  );
  const rest = $derived(view.artifacts.filter((artifact) => artifact.artifactId !== notesId));

  // The round just changed: a short-lived banner, cleared by a timer the effect owns. The
  // previous round is a plain local (not `$state`): the effect is the only reader, and the
  // first run — entering the step at round 1 — is not a change worth announcing.
  let previousRound = 0;
  let finding = $state(false);
  $effect(() => {
    const round = view.round;
    if (round === previousRound) return;
    if (round <= previousRound) {
      // A new step: its count starts again at 1, which is not a round change.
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

  function save(event: SubmitEvent): void {
    event.preventDefault();
    const text = draft.trim();
    if (text === '' || notesId === undefined) return;
    onSaveNote(notesId, text);
    draft = '';
  }
</script>

<section class="surface partner-card" data-testid="partner-card" aria-labelledby="partner-heading">
  <h3 id="partner-heading" class="muted">With you now</h3>

  {#if finding}
    <p class="banner" role="status" data-testid="finding-partner">
      Round {view.round} — finding your next partner…
    </p>
  {/if}

  {#if partners.length > 0}
    <ul class="partners">
      {#each partners as partner (partner.peer)}
        <li class="note-card" data-testid="partner-name">{partner.name}</li>
      {/each}
    </ul>
  {:else}
    <p class="muted" data-testid="partner-none">You are on your own for now.</p>
  {/if}

  <p class="muted" data-testid="partner-round">
    Round <span data-testid="partner-round-number">{view.round}</span> of
    <span data-testid="partner-round-count">{view.rounds}</span> — {timeLeft} left
  </p>

  {#if view.trail.length > 0}
    <h4 class="muted">Already met</h4>
    <ol class="trail" data-testid="connection-trail">
      {#each view.trail as entry (entry.partner)}
        <li class="note-card" data-testid="trail-entry">{entry.partnerName}</li>
      {/each}
    </ol>
  {/if}

  {#if notesId}
    <form class="composer" onsubmit={save}>
      <label>
        <span class="muted">What partners told me</span>
        <textarea data-testid="note-input" bind:value={draft} maxlength="2000" rows="2"
        ></textarea>
      </label>
      <button type="submit" data-testid="save-note">Save note</button>
    </form>
  {/if}

  {#if rest.length > 0}
    <ArtifactPanels
      artifacts={rest}
      dots={view.dots}
      clusters={view.clusters}
      {onSaveNote}
      {onVote}
    />
  {/if}
</section>