<script lang="ts">
  // The side-boards surface (ADR 0053): a step whose work is on the room's Parking lot,
  // Agreements and Decisions boards. It reuses the room's SideBoards component and its
  // callbacks, so the step is the boards rather than a separate artifact.
  import type { SurfaceProps } from './props';
  import SideBoards from './SideBoards.svelte';

  let { view, ownPeerId }: SurfaceProps = $props();
</script>

<section class="side-boards-surface p-1 md:p-3" data-testid="side-boards-surface">
  <SideBoards
    boards={view.boards}
    {ownPeerId}
    structureId={view.structureId}
    roster={view.roster}
    canFacilitate={view.canFacilitate}
    participate
  />
</section>

<style>
  .side-boards-surface {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-height: 0;
    overflow-y: auto;
  }
</style>
