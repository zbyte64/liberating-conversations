<script lang="ts">
  // The client's chair and the three consultants' arc under it, with the client's challenge
  // note centred below. A round's stage draws this table once a client is chosen.
  import type { FlowView } from '@libcon/agent-peer';

  import NoteText from '#lib/artifact-panels/NoteText.svelte';
  import { NoteExpansion } from '#lib/artifact-panels/note-expansion';
  import Chair from './Chair.svelte';
  import { inkOfCard, tiltOf, type BoardCard } from './board';
  import { paper } from './motion';
  import { arcSeats } from './spotlight';

  interface Props {
    readonly view: FlowView;
    readonly client: string | undefined;
    readonly consultants: readonly string[];
    readonly clientChallenge: BoardCard | undefined;
    readonly clientTurned: boolean;
  }

  let { view, client, consultants, clientChallenge, clientTurned }: Props = $props();

  const seats = arcSeats(3);
  /** A long challenge shows its first lines on the table; "Read all of it" opens the rest. */
  const expansion = new NoteExpansion();
  /** The challenge card's height: the table grows so the card stays clear of the chairs. */
  let challengeHeight = $state(0);
  const nameOf = (peer: string): string =>
    view.roster.find((entry) => entry.peer === peer)?.name ?? '';
</script>

<div class="spot-table" data-testid="spotlight-table" style:--challenge-h="{challengeHeight}px">
  {#if client !== undefined}
    <Chair
      label={nameOf(client)}
      isClient
      turned={clientTurned}
      x={0.5}
      y={0.14}
      testId="spotlight-chair"
    />
  {/if}
  {#each seats as seat, index (index)}
    {@const peer = consultants[index]}
    {#if peer !== undefined}
      <Chair label={nameOf(peer)} isClient={false} x={seat.x} y={seat.y} testId="spotlight-chair" />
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
    <div
      class="spot-challenge note-face placed"
      data-testid="spotlight-challenge"
      data-note={clientChallenge.noteId}
      data-note-id={clientChallenge.noteId}
      style:background={inkOfCard(clientChallenge, view.roster)}
      style:--tilt="{tiltOf(clientChallenge.noteId)}deg"
      bind:offsetHeight={challengeHeight}
      {@attach paper(false)}
    >
      <NoteText text={clientChallenge.text} expandKey={clientChallenge.noteId} {expansion} />
      <footer class="note-foot">
        <span class="note-author">{clientChallenge.ownerName}</span>
      </footer>
    </div>
  {/if}
</div>

<style>
  .spot-table {
    position: relative;
    flex: 1 1 14rem;
    width: 100%;
    /* The card is centred at 46% and the client's chair at 14%: the 32% between them holds
       half the card plus the chair's half height (with its "listening" mark) and a gap, so a
       long challenge, or one read in full, grows the table instead of covering the chairs. */
    min-height: max(14rem, calc((var(--challenge-h, 0px) / 2 + 2.25rem) / 0.32));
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
</style>
