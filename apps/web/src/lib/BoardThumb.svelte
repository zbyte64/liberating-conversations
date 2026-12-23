<script lang="ts">
  import type { Board, Zone } from '@libcon/structures';

  import SvgBoard from './surfaces/SvgBoard.svelte';

  /** A read-only board thumbnail: the structure's own SVG board, drawn small with no cards. */
  interface Props {
    readonly board: Board;
    /** The step's declared zones, so `zone.*` labels resolve in the thumbnail. */
    readonly zones?: readonly Zone[];
  }

  let { board, zones = [] }: Props = $props();
</script>

<figure class="flex flex-col gap-1" data-testid="board-thumb">
  <div class="w-full max-w-[22rem] text-base-content">
    <SvgBoard {board} {zones} />
  </div>
  <figcaption class="text-xs opacity-75">{board.title}</figcaption>
</figure>
