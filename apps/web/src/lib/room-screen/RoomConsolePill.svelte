<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';

  import Console from '#lib/room/Console.svelte';

  import type { SheetState } from './sheets.svelte';
  import type { StageModel } from './stage-model.js';

  /** The facilitator's floating console pill at the bottom of the stage. */
  interface Props {
    readonly view: FlowView;
    readonly stage: StageModel;
    readonly sheets: SheetState;
  }

  let { view, stage, sheets }: Props = $props();
</script>

<Console
  {view}
  timeUp={stage.timer.timeUp}
  expanded={sheets.open === 'console'}
  onToggle={() => sheets.toggle('console')}
/>
