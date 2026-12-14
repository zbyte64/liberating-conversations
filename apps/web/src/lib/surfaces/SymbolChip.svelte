<script lang="ts">
  // One of the drawing page's five symbols in the palette (contract §6.3). A press arms the
  // symbol for the next tap on the page; dragging it drops a stamp where it lands. The chip
  // is a real button, so the keyboard and screen readers reach it the same way.
  import { createDraggable } from '@dnd-kit/svelte';
  import type { DrawingSymbol, Stamp } from '@libcon/engine';

  import DrawingArt from './DrawingArt.svelte';

  interface Props {
    readonly symbol: DrawingSymbol;
    readonly colour: number;
    readonly pressed: boolean;
    readonly onpick: () => void;
  }

  let { symbol, colour, pressed, onpick }: Props = $props();

  const draggable = createDraggable({
    get id() {
      return `symbol:${symbol}`;
    },
  });

  const preview = $derived<Stamp>({ kind: 'stamp', colour, symbol, x: 50, y: 50, size: 90 });
</script>

<button
  type="button"
  class="symbol-chip"
  class:dragging={draggable.isDragging}
  data-testid="symbol-{symbol}"
  aria-pressed={pressed}
  aria-label={symbol}
  onclick={onpick}
  {@attach draggable.attach}
>
  <DrawingArt view="0 0 100 100" label={symbol} marks={[preview]} />
</button>
