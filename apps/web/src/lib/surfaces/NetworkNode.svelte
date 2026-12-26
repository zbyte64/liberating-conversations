<script lang="ts">
  // One person on the network map: a name chip, the whole name in its tip (hover, the chip's
  // focus, a long press). Loaded with the canvas, so the library's `Handle` is only imported in
  // the browser. The chip's wrapper takes focus; the arrow keys move it by a step, the same as a
  // drag (a chip that is not mine does nothing).

  import { Handle, Position, type Node, type NodeProps } from '@xyflow/svelte';

  import { longPressTip } from '#lib/ui/tip';
  import { arrowVector } from './interaction/keyboard';
  import type { MapNodeData } from './network';
  import { getNudgeContext } from './network-nudge';

  let { id, data }: NodeProps<Node<MapNodeData>> = $props();

  const nudge = getNudgeContext();

  const STEP = 0.05;

  /** Keys on the chip's wrapper, the element that holds focus. */
  function arrowKeys(element: HTMLElement) {
    const wrapper = element.closest<HTMLElement>('.svelte-flow__node');
    if (wrapper === null) return;
    const onKey = (event: KeyboardEvent) => {
      const step = arrowVector(event.key);
      if (step === undefined || nudge === undefined || !data.movable) return;
      event.preventDefault();
      nudge(id, step[0] * STEP, step[1] * STEP);
    };
    wrapper.addEventListener('keydown', onKey);
    return () => wrapper.removeEventListener('keydown', onKey);
  }
</script>

<Handle type="target" position={Position.Left} />
<div
  class="nm-node tip"
  class:nm-own={data.own}
  style:background={data.colour}
  data-tip={data.name}
  data-tip-side={data.tip.side}
  data-tip-align={data.tip.align}
  data-testid="network-node"
  data-name={data.name}
  data-ring={data.ring}
  {@attach arrowKeys}
  {@attach longPressTip}
>
  <span class="nm-name">{data.name}</span>
</div>
<Handle type="source" position={Position.Right} />
