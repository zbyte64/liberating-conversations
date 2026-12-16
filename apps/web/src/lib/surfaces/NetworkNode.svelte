<script lang="ts">
  // One person on the network map: a name chip, the full name on hover. Loaded with the canvas, so
  // the library's `Handle` is only imported in the browser. The chip's wrapper takes focus; the
  // arrow keys move it by a step, the same as a drag (a chip that is not mine does nothing).

  import { Handle, Position, type Node, type NodeProps } from '@xyflow/svelte';

  import type { MapNodeData } from './network';

  let { data }: NodeProps<Node<MapNodeData>> = $props();

  const STEP = 0.05;
  const STEPS: Record<string, readonly [number, number]> = {
    ArrowLeft: [-STEP, 0],
    ArrowRight: [STEP, 0],
    ArrowUp: [0, -STEP],
    ArrowDown: [0, STEP],
  };

  /** Keys on the chip's wrapper, the element that holds focus. */
  function arrowKeys(element: HTMLElement) {
    const wrapper = element.closest<HTMLElement>('.svelte-flow__node');
    if (wrapper === null) return;
    const onKey = (event: KeyboardEvent) => {
      const step = STEPS[event.key];
      if (step === undefined || !data.movable) return;
      event.preventDefault();
      data.nudge(step[0], step[1]);
    };
    wrapper.addEventListener('keydown', onKey);
    return () => wrapper.removeEventListener('keydown', onKey);
  }
</script>

<Handle type="target" position={Position.Left} />
<div
  class="nm-node"
  class:nm-own={data.own}
  style:background={data.colour}
  title={data.name}
  data-testid="network-node"
  data-name={data.name}
  data-ring={data.ring}
  {@attach arrowKeys}
>
  <span class="nm-name">{data.name}</span>
</div>
<Handle type="source" position={Position.Right} />
