<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';

  import { nodeCountsLabel, nodeStateLabel } from '#lib/room/cohort-state';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  /**
   * The facilitator's cohort overview: one row per node in the span (step, members, state and
   * counts, never content), a Close button on each open node, and one "Move everyone on" action
   * that closes every open node and ends the span. Shown in the compact console and in the
   * expanded controls sheet.
   */
  interface Props {
    readonly view: FlowView;
    /** Present in the compact console; omitted in the sheet, which has its own Finish button. */
    readonly onFinish?: () => void;
    readonly compact?: boolean;
    /** Test-id prefix, so the compact console and the expanded sheet never collide. */
    readonly prefix?: string;
  }

  let { view, onFinish, compact = false, prefix = '' }: Props = $props();

  const cohort = $derived(view.cohort);
  const lastStepId = $derived(view.structureSteps.at(-1)?.id);
  const atStructureEnd = $derived(
    cohort !== null && lastStepId !== undefined
      ? cohort.nodes.some((node) => node.stepId === lastStepId)
      : false,
  );
  const openCount = $derived(
    cohort === null ? 0 : cohort.nodes.filter((node) => node.state === 'open').length,
  );

  function closeNode(nodeId: string, event: MouseEvent): void {
    if (event.detail > 1) return;
    actions.dispatch(build.closeGate(nodeId));
  }

  function moveOn(event: MouseEvent): void {
    if (event.detail > 1) return;
    actions.dispatch(build.advance());
  }

  function finish(event: MouseEvent): void {
    if (event.detail > 1) return;
    onFinish?.();
  }
</script>

{#if cohort}
  <section
    class="flex min-w-0 flex-col gap-2 {compact ? 'basis-full' : ''}"
    aria-label="Cohort progress"
    data-testid={`${prefix}cohort-overview`}
  >
    <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
      <h3 class="label-caps opacity-75">Cohort</h3>
      <p class="text-xs opacity-75" data-testid={`${prefix}cohort-open-count`}>
        {openCount} of {cohort.nodes.length} open
      </p>
    </div>

    <ol
      class="flex flex-col divide-y divide-base-300 rounded-box bg-base-200 text-sm
        {compact ? 'max-h-56 overflow-y-auto' : ''}"
    >
      {#each cohort.nodes as node (node.id)}
        <li
          class="flex flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-1.5"
          data-testid={`${prefix}cohort-node`}
          data-node={node.id}
          data-state={node.state}
        >
          <span class="font-semibold">{node.stepTitle}</span>
          <span class="min-w-0 flex-1 truncate opacity-80" title={node.members.join(', ')}>
            {node.members.join(', ')}
          </span>
          <span
            class="badge badge-sm {node.state === 'open'
              ? 'badge-accent'
              : node.state === 'closed'
                ? 'badge-neutral'
                : 'badge-ghost'}"
            data-testid={`${prefix}cohort-node-state`}
          >
            {nodeStateLabel(node.state)}
          </span>
          <span class="tabular text-xs opacity-75" data-testid={`${prefix}cohort-node-counts`}>
            {nodeCountsLabel(node)}
          </span>
          {#if node.state === 'open'}
            <button
              type="button"
              class="btn btn-outline btn-xs"
              data-testid={`${prefix}cohort-close-${node.id}`}
              aria-label={`Close the group with ${node.members.join(', ')}`}
              onclick={(event) => closeNode(node.id, event)}
            >
              Close group
            </button>
          {/if}
        </li>
      {/each}
    </ol>

    {#if atStructureEnd}
      {#if onFinish !== undefined}
        <button
          type="button"
          class="btn btn-primary btn-sm self-start"
          data-testid={`${prefix}cohort-finish-structure`}
          onclick={finish}
        >
          Finish structure
        </button>
      {/if}
    {:else}
      <button
        type="button"
        class="btn btn-primary btn-sm self-start"
        data-testid={`${prefix}move-everyone-on`}
        onclick={moveOn}
      >
        Move everyone on
      </button>
    {/if}
  </section>
{/if}
