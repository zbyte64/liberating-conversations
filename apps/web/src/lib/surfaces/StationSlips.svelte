<script lang="ts">
  // The feedback slips left on a station (Shift & Share): each in its author's ink, with the
  // author's own set-aside control. Used both under the station I am at this round and in the
  // plenary's folded station list.
  import type { FlowView } from '@libcon/agent-peer';

  import { X } from '@lucide/svelte';
  import { fly, scale } from 'svelte/transition';
  import RelayedBy from '#lib/RelayedBy.svelte';
  import NoteReactions from '#lib/notes/NoteReactions.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { noteTarget } from '#lib/prompt-answers';
  import { longPressTip } from '#lib/ui/tip';
  import { inkOfCard, tiltOf, type BoardCard } from './board';
  import { popIn, tearOut } from './motion';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly slips: readonly BoardCard[];
  }

  let { view, ownPeerId, slips }: Props = $props();

  const actions = useRoomActions();
  const FEEDBACK = 'feedback';
</script>

<ul class="station-slips" data-testid="station-slips">
  {#each slips as slip (slip.noteId)}
    {@const slipSymbols = symbolsOf(slip.text)}
    <li
      class="station-slip note-face"
      data-testid="feedback-slip"
      data-note={slip.noteId}
      data-note-id={slip.noteId}
      style:background={inkOfCard(slip, view.roster)}
      style:--tilt="{tiltOf(slip.noteId)}deg"
      in:scale={popIn()}
      out:fly={tearOut()}
    >
      <p class="station-slip-text note-text">
        {#if slipSymbols}
          <span class="note-symbol" aria-hidden="true">{slipSymbols.join(' ')}</span>
          <span class="sr-only">{slip.text}</span>
        {:else}
          {slip.text}
        {/if}
      </p>
      <footer class="note-foot">
        <span class="note-author">{slip.ownerName}</span>
        <RelayedBy name={slip.relayedBy} />
        <NoteReactions target={noteTarget(slip.noteId)} about={`${slip.ownerName}'s feedback`} />
      </footer>
      {#if slip.owner === ownPeerId}
        <button
          type="button"
          class="btn btn-ghost btn-circle btn-xs station-slip-tear tip"
          data-testid="feedback-tear"
          data-note-icon
          aria-label="Set this feedback aside"
          data-tip="Set this feedback aside"
          data-tip-side="left"
          {@attach longPressTip}
          onclick={() => actions.dispatch(build.deleteNote(FEEDBACK, slip.noteId))}
        >
          <X size={14} strokeWidth={1.5} class="icon-negate" />
        </button>
      {/if}
    </li>
  {/each}
</ul>

<style>
  .station-slips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .station-slip {
    max-width: 16rem;
  }
  .station-slip .note-text {
    padding-right: 2rem;
  }
  .station-slip-tear {
    position: absolute;
    top: 0.3rem;
    right: 0.3rem;
    width: 1.75rem;
    height: 1.75rem;
    min-width: 1.75rem;
    min-height: 1.75rem;
    padding: 0;
  }
</style>
