<script lang="ts">
  // One node on the network map: the rings backdrop, or a person (a card, or a dot in the narrow
  // form). Loaded with the canvas, so the library's `Handle` is only imported in the browser.

  import { Handle, Position, type Node, type NodeProps } from '@xyflow/svelte';

  import TemplateArt from './TemplateArt.svelte';
  import { RING_DRAWING, type MapNodeData } from './network';

  let { data }: NodeProps<Node<MapNodeData>> = $props();
</script>

{#if data.kind === 'rings'}
  <div class="nm-rings" aria-hidden="true">
    <TemplateArt drawing={RING_DRAWING} />
    <span class="nm-ring-label nm-label-core">Core</span>
    <span class="nm-ring-label nm-label-immediate">Immediate</span>
    <span class="nm-ring-label nm-label-periphery">Periphery</span>
  </div>
{:else}
  <Handle type="target" position={Position.Left} />
  <div
    class="nm-node"
    class:nm-dot={data.compact}
    class:nm-own={data.own}
    style:background={data.colour}
    data-testid="network-node"
    data-name={data.name}
    data-ring={data.ring}
  >
    {#if data.compact}
      <span class="sr-only">{data.name}</span>
    {:else}
      <span class="nm-name">{data.name}</span>
    {/if}
  </div>
  <Handle type="source" position={Position.Right} />
{/if}
