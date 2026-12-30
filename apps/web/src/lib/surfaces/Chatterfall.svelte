<script lang="ts">
  // Chatterfall (Phase 7 reopen): the harvest wall. Every person holds their ideas on their
  // own board — sealed to everyone else — until the facilitator releases the artifact; then
  // every held card flips face-up and cascades onto the wall at once (catalog §2.3). The
  // cascade is Motion's (`cascade` in surfaces/motion.ts), started by the wall's new cards.
  //
  // My board stays visible and editable beside the wall: the harvest never takes my notes
  // away from me. The release itself is the facilitator's (the console owns the button).

  import { Inbox, Send } from '@lucide/svelte';

  import type { SurfaceProps } from '#lib/surfaces/props';
  import RelayedBy from '#lib/RelayedBy.svelte';
  import CardSource from '#lib/notes/CardSource.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import NoteReactions from '#lib/notes/NoteReactions.svelte';
  import { noteTarget } from '#lib/prompt-answers';
  import { symbolsOf } from '#lib/notes/symbol';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { heldCue } from '#lib/surfaces/audience';
  import { asCard } from '#lib/surfaces/props';
  import type { BoardCard } from '#lib/surfaces/board';
  import NoteBoard from '#lib/surfaces/NoteBoard.svelte';
  import { inkOfCard, tiltOf } from '#lib/surfaces/board';
  import { rungMark } from '#lib/surfaces/ladder';
  import { cascade } from '#lib/surfaces/motion';
  import { arrivals } from '#lib/surfaces/motion-kind';
  import { longPressTip } from '#lib/ui/tip';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  type Props = SurfaceProps;

  let { view, ownPeerId }: Props = $props();

  /** The artifact the wall reads: the one the surface names, or the first held one. */
  const wallId = $derived(
    view.surface?.artifacts?.[0] ??
      view.artifacts.find((artifact) => artifact.held)?.artifactId ??
      view.artifacts.find((artifact) => artifact.kind === 'notes')?.artifactId,
  );

  /** True when the wall's artifact waits for a facilitator's release. */
  const wallHeld = $derived(wallId !== undefined && view.heldArtifacts.includes(wallId));

  /**
   * My held cards on the wall's artifact only: released cards already sit on the wall, and
   * carried notes from earlier steps belong in their own strip, not under "held for the wall".
   */
  const mine = $derived(
    wallId === undefined
      ? []
      : view.artifacts
          .filter(
            (artifact) =>
              artifact.artifactId === wallId &&
              artifact.kind === 'notes' &&
              artifact.owner === ownPeerId &&
              artifact.held === true &&
              artifact.text.trim() !== '',
          )
          .map(asCard)
          .filter((card): card is BoardCard => card !== null),
  );

  /** The wall: every released card of the wall's artifact, from everybody. */
  const wall = $derived(
    view.artifacts
      .filter(
        (artifact) =>
          artifact.artifactId === wallId && artifact.held !== true && artifact.text.trim() !== '',
      )
      .map(asCard)
      .filter((card): card is BoardCard => card !== null),
  );

  /**
   * My notes from earlier steps: still mine, and not yet copied onto the wall. A card whose
   * artifact is the wall's (an insight from an earlier round) stays here too, since this
   * step's wall only holds cards born in this step; the cards shown now are never repeated.
   */
  const earlier = $derived.by(() => {
    const onWall = new Set(wall.map((card) => `${card.owner}\u0000${card.text}`));
    const shown = new Set([...mine, ...wall].map((card) => card.noteId));
    return view.myNotesBoard.filter(
      (card) =>
        card.bornStepId !== view.stepId &&
        !shown.has(card.noteId) &&
        !onWall.has(`${card.owner}\u0000${card.text}`),
    );
  });

  const column = $derived(viewPrefs.column);
  const holdForWallLabel = $derived(
    wallHeld && wall.length === 0 ? 'Hold for the wall' : 'Add to the wall',
  );

  /** Copy a carried note into the wall's artifact, keeping where it was born. */
  function holdForWall(card: BoardCard): void {
    if (wallId === undefined) return;
    actions.saveNote(wallId, card.text, undefined, {
      noteId: card.noteId,
      owner: card.owner,
      stepId: card.bornStepId,
      artifactId: card.artifactId,
    });
  }

  let wallEl = $state<HTMLDivElement | null>(null);
  const released = arrivals();

  // A release is the state change: the cards new to the wall cascade, in wall order. The
  // wall a person arrives to is already in place.
  $effect(() => {
    const fresh = new Set(released(wall.map((card) => card.noteId)));
    if (fresh.size === 0 || wallEl === null) return;
    cascade(
      [...wallEl.querySelectorAll<HTMLElement>('[data-note]')].filter((element) =>
        fresh.has(element.dataset['note'] ?? ''),
      ),
    );
  });

  function rungLabel(stepId: string): string {
    return rungMark(view.structureSteps, stepId);
  }
</script>

{#snippet holdExtras(card: BoardCard)}
  <button
    type="button"
    class="btn btn-ghost btn-xs tip"
    data-testid="chatterfall-hold"
    aria-label={holdForWallLabel}
    data-tip={holdForWallLabel}
    {@attach longPressTip}
    onclick={(event) => {
      event.stopPropagation();
      holdForWall(card);
    }}
  >
    {#if wallHeld && wall.length === 0}
      <Inbox size={16} strokeWidth={1.5} aria-hidden="true" class="icon-action" />
    {:else}
      <Send size={16} strokeWidth={1.5} aria-hidden="true" class="icon-action" />
    {/if}
  </button>
{/snippet}

<section
  class="surface chatterfall"
  data-testid="chatterfall"
  data-column={column ? '' : undefined}
  aria-labelledby="chatterfall-heading"
>
  <h2 id="chatterfall-heading" class="sr-only">Chatterfall</h2>

  <!-- In action order: the notes I can hold, my held ideas with their composer, the wall. -->
  <div class="chatterfall-groups">
    {#if earlier.length > 0}
      <section class="prompt-stack chatterfall-earlier" data-testid="chatterfall-earlier">
        <ZonePrompt
          structureId={view.structureId}
          groupId={`${wallId ?? 'earlier'}:earlier`}
          label="My notes from earlier steps"
          prompt={`These notes stay yours. ${wallHeld ? 'Hold one for the wall' : 'Add one to the wall'} to put it with the ideas here.`}
          count={earlier.length}
          level={3}
        />
        <div class="split-board">
          <NoteBoard
            cards={earlier}
            {ownPeerId}
            roster={view.roster}
            stepId={view.stepId}
            {rungLabel}
            testId="chatterfall-earlier-board"
            readOnly
            cardStrip={holdExtras}
            emptyText="No earlier notes."
          />
        </div>
      </section>
    {/if}
    {#if wallId}
      {@const audience = heldCue(wallHeld, view)}
      <div class="prompt-stack chatterfall-mine">
        <ZonePrompt
          structureId={view.structureId}
          groupId={`${wallId}:mine`}
          label={wallHeld ? 'My held ideas' : 'My ideas'}
          count={mine.length}
          noun="idea"
          level={3}
        >
          <p class="text-sm text-base-content/70" data-testid="chatterfall-hint">
            {#if wallHeld}
              {#if mine.some((card) => card.held)}
                <span data-testid="chatterfall-held">
                  Your ideas are sealed until the facilitator releases the wall.
                </span>
              {:else if wall.some((card) => card.owner === ownPeerId)}
                <span data-testid="chatterfall-released">Your ideas are on the wall.</span>
              {:else}
                Write your ideas: they stay yours until the release.
              {/if}
            {:else if wall.some((card) => card.owner === ownPeerId)}
              <span data-testid="chatterfall-released">Your idea is on the wall.</span>
            {:else}
              <span data-testid="chatterfall-direct">
                Write your idea: it goes straight to the wall.
              </span>
            {/if}
          </p>
        </ZonePrompt>
        <div class="split-board">
          <NoteBoard
            cards={mine}
            {ownPeerId}
            roster={view.roster}
            stepId={view.stepId}
            {rungLabel}
            audience={audience.audience}
            audienceLabel={audience.label}
            testId="chatterfall-mine"
            composerArtifact={wallId}
            composerPlaceholder={wallHeld
              ? 'Hold an idea… Enter to seal it'
              : 'Add an insight… Enter to post'}
            emptyText={wallHeld
              ? 'Your held ideas appear here.'
              : 'Your ideas go straight to the wall.'}
            onAdd={(text) => actions.saveNote(wallId, text)}
            onEdit={(card, text) =>
              actions.dispatch(build.editNote(card.artifactId, card.noteId, text))}
            onMove={(card, x, y) =>
              actions.dispatch(build.moveNote(card.artifactId, card.noteId, x, y))}
            onDelete={(card) => actions.dispatch(build.deleteNote(card.artifactId, card.noteId))}
          />
        </div>
      </div>

      <div class="prompt-stack chatterfall-wall">
        <ZonePrompt
          structureId={view.structureId}
          groupId={`${wallId}:wall`}
          label="The wall"
          count={wall.length}
          noun="idea"
          level={3}
        />
        <div class="wall" data-testid="chatterfall-wall" bind:this={wallEl}>
          {#each wall as card (card.noteId)}
            {@const symbols = symbolsOf(card.text)}
            <article
              class="sticky-note wall-note"
              data-testid="chatterfall-entry"
              data-note={card.noteId}
              data-note-id={card.noteId}
              style:--tilt="{tiltOf(card.noteId)}deg"
              style:background={inkOfCard(card, view.roster)}
            >
              {#if symbols !== null}
                <p class="note-text symbol-text" data-testid="chatterfall-text">
                  <span class="symbol-glyphs" aria-hidden="true">
                    {#each symbols as symbol, symbolIndex (symbolIndex)}
                      <span>{symbol}</span>
                    {/each}
                  </span>
                  <span class="sr-only">{card.text}</span>
                </p>
              {:else}
                <p class="note-text" data-testid="chatterfall-text">{card.text}</p>
              {/if}
              {#if card.source !== undefined}
                <CardSource source={card.source} />
              {/if}
              <footer class="note-foot">
                <span class="note-author">{card.ownerName}</span>
                <RelayedBy name={card.relayedBy} />
                <NoteReactions target={noteTarget(card.noteId)} about={card.ownerName} />
              </footer>
            </article>
          {/each}
          {#if wall.length === 0}
            <p class="wall-empty" data-testid="chatterfall-empty">
              {wallHeld
                ? "The wall is empty: everybody's idea lands here when the facilitator releases it."
                : 'The wall is empty: ideas appear here as they are posted.'}
            </p>
          {/if}
        </div>
      </div>
    {/if}
  </div>

  {#each view.clusters as grouping (grouping.artifactId)}
    <section class="text-sm" data-testid="clusters" aria-label="Clusters of {grouping.artifactId}">
      {#each grouping.clusters as cluster (cluster.label)}
        <div class="flex flex-col gap-1">
          <strong class="label-caps opacity-80" data-testid="cluster-label">{cluster.label}</strong>
          {#if cluster.members.length > 0}
            <div class="flex flex-wrap items-start gap-2">
              {#each cluster.members as member, memberIndex (memberIndex)}
                {@const peer =
                  view.roster.find((candidate) => candidate.name === member.ownerName)?.peer ??
                  member.ownerName}
                {@const symbols = symbolsOf(member.text)}
                <article
                  class="note-face"
                  data-testid="cluster-member"
                  style:background={inkOfCard({ owner: peer }, view.roster)}
                  style:--tilt="{tiltOf(
                    `${grouping.artifactId}:${cluster.label}:${member.ownerName}:${member.text}`,
                  )}deg"
                >
                  {#if symbols !== null}
                    <p class="note-text symbol-text">
                      <span class="symbol-glyphs" aria-hidden="true">
                        {#each symbols as symbol, symbolIndex (symbolIndex)}
                          <span>{symbol}</span>
                        {/each}
                      </span>
                      <span class="sr-only">{member.text}</span>
                    </p>
                  {:else}
                    <p class="note-text">{member.text}</p>
                  {/if}
                  {#if member.source !== undefined}
                    <CardSource source={member.source} />
                  {/if}
                  <footer class="note-foot">
                    <span class="note-author">{member.ownerName}</span>
                  </footer>
                </article>
              {/each}
            </div>
          {/if}
        </div>
      {/each}
    </section>
  {/each}
</section>

<style>
  /* The zones read in action order: earlier notes (each with Hold), my held ideas with their
     composer, the wall. On a wide board the earlier notes take the left column and my ideas
     stand over the wall on the right, so the composer and the wall's head sit above the fold;
     a column never narrows below one note in its frame (`--zone-note-min`), so the face keeps
     its size. On a phone, and in the column view, they read top to bottom as before (my ideas
     and their composer first, then the wall, then the earlier notes) and the stage scrolls. */
  .chatterfall-groups {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: 1rem;
    min-height: 0;
  }
  .chatterfall-earlier,
  .chatterfall-mine,
  .chatterfall-wall {
    flex: none;
    min-height: 0;
  }
  .chatterfall-earlier {
    order: 1;
  }
  @container board (min-width: 50rem) {
    .chatterfall:not([data-column]) .chatterfall-groups {
      display: grid;
      grid-template-columns: repeat(2, minmax(var(--zone-note-min), 1fr));
      grid-template-rows: auto 1fr;
      grid-template-areas:
        'earlier mine'
        'earlier wall';
      align-items: start;
    }
    .chatterfall:not([data-column]) .chatterfall-groups:not(:has(> .chatterfall-earlier)) {
      grid-template-rows: auto;
      grid-template-areas: 'mine wall';
    }
    .chatterfall:not([data-column]) .chatterfall-earlier {
      grid-area: earlier;
    }
    .chatterfall:not([data-column]) .chatterfall-mine {
      grid-area: mine;
    }
    .chatterfall:not([data-column]) .chatterfall-wall {
      grid-area: wall;
    }
  }
  /* The column view on a wide board (DESIGN.md The Columns Rule): my held ideas and their
     composer keep the first row, the wall and the earlier notes stand side by side under it. */
  @container board (min-width: 50rem) {
    .chatterfall[data-column] .chatterfall-groups:has(> .chatterfall-earlier) {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      grid-template-areas:
        'mine mine'
        'wall earlier';
      align-items: start;
    }
    .chatterfall[data-column] .chatterfall-earlier {
      grid-area: earlier;
    }
    .chatterfall[data-column] .chatterfall-mine {
      grid-area: mine;
    }
    .chatterfall[data-column] .chatterfall-wall {
      grid-area: wall;
    }
  }
  /* An empty wall is one line in its frame, not a band. */
  .chatterfall-wall .wall-empty {
    font-size: 0.875rem;
    text-align: start;
  }
  .chatterfall-mine .split-board {
    flex: none;
    min-height: 0;
  }
  .chatterfall .split-board > :global(.board-frame) {
    flex: none;
    height: auto;
  }
  .chatterfall-wall .wall {
    flex: none;
    min-height: 0;
    overflow: visible;
  }
  /* The held-ideas composer stays in flow under its board: a sticky composer here would float
     over the wall and the earlier notes while they scroll past. On a phone, when the stage
     chooses it, it holds the board scroller's lower edge (`data-surface-dock`) with its band,
     as on every other step; otherwise it stays in flow and overprints nothing. */
  .surface.chatterfall
    :global(.chatterfall-mine .split-board .board-composer:not([data-surface-dock])) {
    position: static;
    border-image-source: none;
  }
  /* In the column view the whole surface reads top to bottom and the stage scrolls it. */
  .chatterfall[data-column] .chatterfall-groups,
  .chatterfall[data-column] .chatterfall-mine,
  .chatterfall[data-column] .chatterfall-wall,
  .chatterfall[data-column] .chatterfall-mine .split-board,
  .chatterfall[data-column] .chatterfall-wall .wall {
    flex: none;
    min-height: 0;
  }
</style>
